import { randomUUID } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appendJournalEntry, type JournalEntry } from "../state/journal.js";
import { ensureDataLayout, type StatePaths } from "../state/paths.js";
import {
  createPlacement,
  removePlacement,
  type LinkKind,
} from "./placements.js";
import {
  inspectPlacementTarget,
  type ExistingKind,
  type PlacementPlan,
  type PlacementPlanItem,
} from "./plan.js";

/**
 * Apply receipts and rollback (T015, FR-015). A receipt is machine-local
 * (never committed): it records every placement an apply created, with
 * before/after state, so rollback can remove exactly what the manager owns
 * and nothing else. Blocked plans write nothing at all (SC-002).
 */

export interface ReceiptEntryState {
  kind: ExistingKind | "link" | "copy";
  hash?: string;
  resolvedTarget?: string;
  linkKind?: LinkKind;
}

export interface ApplyReceiptEntry {
  name: string;
  host: PlacementPlanItem["host"];
  scope: PlacementPlanItem["scope"];
  mode: PlacementPlanItem["mode"];
  action: PlacementPlanItem["action"];
  targetPath: string;
  sourcePath: string | null;
  revisionHash: string;
  before: ReceiptEntryState;
  after: ReceiptEntryState;
  /** True only when this apply physically created the placement. */
  created: boolean;
}

export interface ApplyReceipt {
  version: 1;
  id: string;
  ts: string;
  scope: PlacementPlanItem["scope"];
  projectDir?: string;
  status: "complete" | "partial";
  warnings: string[];
  entries: ApplyReceiptEntry[];
}

export type RollbackOutcomeKind =
  "removed" | "skipped-not-created" | "skipped-missing" | "skipped-drifted";

export interface RollbackOutcome {
  name: string;
  host: PlacementPlanItem["host"];
  targetPath: string;
  outcome: RollbackOutcomeKind;
  reason: string;
}

export interface RollbackResult {
  receiptId: string;
  outcomes: RollbackOutcome[];
  summary: Record<RollbackOutcomeKind, number>;
}

export function receiptFilePath(paths: StatePaths, receiptId: string): string {
  return join(paths.receiptsDir, `${receiptId}.json`);
}

function stateFromExisting(
  kind: ExistingKind,
  hash: string | undefined,
  linkKind?: LinkKind,
): ReceiptEntryState {
  const stateKind: ReceiptEntryState["kind"] = kind === "link" ? "link" : kind;
  return {
    kind: stateKind,
    ...(hash !== undefined ? { hash } : {}),
    ...(linkKind !== undefined ? { linkKind } : {}),
  };
}

async function stateAfterCreate(
  targetPath: string,
  linkKind: LinkKind,
): Promise<ReceiptEntryState> {
  const existing = await inspectPlacementTarget(targetPath);
  return {
    kind: linkKind === "copy" || linkKind === "copy-fallback" ? "copy" : "link",
    ...(existing.hash !== undefined ? { hash: existing.hash } : {}),
    ...(existing.resolvedTarget !== undefined
      ? { resolvedTarget: existing.resolvedTarget }
      : {}),
    linkKind,
  };
}

async function writeReceipt(
  paths: StatePaths,
  receipt: ApplyReceipt,
): Promise<void> {
  const text = `${JSON.stringify(receipt, null, 2)}\n`;
  await writeFile(receiptFilePath(paths, receipt.id), text);
}

/**
 * Execute a placement plan. Refuses blocked plans before any write —
 * including before creating the data layout. Mid-apply failures produce a
 * partial receipt (so rollback can clean up what did land) and rethrow.
 */
export async function applyPlacementPlan(
  plan: PlacementPlan,
  paths: StatePaths,
): Promise<ApplyReceipt> {
  if (plan.blocked) {
    throw new Error(
      "placement plan is blocked by conflicts; nothing was applied",
    );
  }
  await ensureDataLayout(paths);
  const ts = new Date().toISOString();
  const receipt: ApplyReceipt = {
    version: 1,
    id: `${ts.replace(/[:.]/g, "-")}-${randomUUID()}`,
    ts,
    scope: plan.scope,
    ...(plan.projectDir !== undefined ? { projectDir: plan.projectDir } : {}),
    status: "partial",
    warnings: [],
    entries: [],
  };
  // SM-004: persist the receipt up front and journal the apply start, so
  // even a crash before the first placement leaves a rollback-able trace.
  await writeReceipt(paths, receipt);
  await appendJournalEntry(paths, {
    type: "apply-started",
    receiptId: receipt.id,
    scope: receipt.scope,
    entries: plan.items.length,
  });

  try {
    for (const item of plan.items) {
      const before = stateFromExisting(item.existing, item.existingHash);
      if (item.action === "no-op") {
        receipt.entries.push({
          name: item.name,
          host: item.host,
          scope: item.scope,
          mode: item.mode,
          action: item.action,
          targetPath: item.targetPath,
          sourcePath: item.sourcePath,
          revisionHash: item.revisionHash,
          before,
          after: before,
          created: false,
        });
        continue;
      }
      let createAttempted = false;
      try {
        // SM-003: re-inspect immediately before creating; content that
        // arrived after planning aborts the apply instead of being
        // silently overwritten (spec concurrent-edits rule, FR-023).
        const current = await inspectPlacementTarget(item.targetPath);
        if (
          current.kind !== item.existing ||
          current.hash !== item.existingHash
        ) {
          throw new Error(
            `target for "${item.name}" changed since planning ` +
              `(was ${item.existing}, now ${current.kind}); ` +
              `aborting apply instead of overwriting`,
          );
        }
        createAttempted = true;
        const created = await createPlacement(item);
        const after = await stateAfterCreate(item.targetPath, created.linkKind);
        receipt.entries.push({
          name: item.name,
          host: item.host,
          scope: item.scope,
          mode: item.mode,
          action: item.action,
          targetPath: item.targetPath,
          sourcePath: item.sourcePath,
          revisionHash: item.revisionHash,
          before,
          after,
          created: true,
        });
      } catch (error) {
        // SM-001: record the failed placement in the partial receipt.
        // If our create landed the intended revision before failing,
        // mark it created with its actual after-state so rollback can
        // remove it; otherwise it is not ours to touch.
        const now = await inspectPlacementTarget(item.targetPath).catch(() => ({
          kind: "absent" as const,
        }));
        const landedHere =
          createAttempted &&
          now.kind !== "absent" &&
          now.hash !== undefined &&
          now.hash === item.revisionHash;
        const failedAfter: ReceiptEntryState =
          now.kind === "absent"
            ? before
            : {
                kind:
                  now.kind === "link"
                    ? "link"
                    : now.kind === "dir"
                      ? "copy"
                      : now.kind,
                ...(now.hash !== undefined ? { hash: now.hash } : {}),
                ...(now.resolvedTarget !== undefined
                  ? { resolvedTarget: now.resolvedTarget }
                  : {}),
              };
        receipt.entries.push({
          name: item.name,
          host: item.host,
          scope: item.scope,
          mode: item.mode,
          action: item.action,
          targetPath: item.targetPath,
          sourcePath: item.sourcePath,
          revisionHash: item.revisionHash,
          before,
          after: failedAfter,
          created: landedHere,
        });
        throw error;
      }
      // SM-004: flush the receipt after every placement so a crash
      // mid-apply cannot orphan placements already created.
      await writeReceipt(paths, receipt);
    }
  } catch (error) {
    receipt.status = "partial";
    receipt.warnings.push(
      `apply stopped partway: ${error instanceof Error ? error.message : String(error)}`,
    );
    await writeReceipt(paths, receipt);
    const journalEntry: JournalEntry = {
      type: "apply",
      receiptId: receipt.id,
      status: receipt.status,
      scope: receipt.scope,
      entries: receipt.entries.length,
    };
    await appendJournalEntry(paths, journalEntry);
    throw new Error(
      `apply failed partway; partial receipt ${receipt.id} written`,
      { cause: error },
    );
  }

  receipt.status = "complete";
  await writeReceipt(paths, receipt);
  const journalEntry: JournalEntry = {
    type: "apply",
    receiptId: receipt.id,
    status: receipt.status,
    scope: receipt.scope,
    entries: receipt.entries.length,
  };
  await appendJournalEntry(paths, journalEntry);
  return receipt;
}

export async function readReceipt(receiptPath: string): Promise<ApplyReceipt> {
  const text = await readFile(receiptPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`receipt is not valid JSON: ${receiptPath}`, {
      cause: error,
    });
  }
  const receipt = parsed as ApplyReceipt;
  if (
    typeof receipt !== "object" ||
    receipt === null ||
    receipt.version !== 1 ||
    !Array.isArray(receipt.entries)
  ) {
    throw new Error(`receipt has unexpected shape: ${receiptPath}`);
  }
  // SM-007: validate every entry's load-bearing fields, not just the
  // envelope — rollback trusts name/targetPath/created blindly.
  for (const [index, entry] of receipt.entries.entries()) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.name !== "string" ||
      typeof entry.targetPath !== "string" ||
      typeof entry.created !== "boolean"
    ) {
      throw new Error(
        `receipt entry ${index} has unexpected shape: ${receiptPath}`,
      );
    }
  }
  return receipt;
}

export async function listReceiptIds(paths: StatePaths): Promise<string[]> {
  try {
    const files = await readdir(paths.receiptsDir);
    return files
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length))
      .sort();
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function findLatestReceipt(
  paths: StatePaths,
): Promise<ApplyReceipt | null> {
  const ids = await listReceiptIds(paths);
  const [latest] = ids.slice(-1);
  if (latest === undefined) {
    return null;
  }
  return readReceipt(receiptFilePath(paths, latest));
}

function currentMatchesAfter(
  current: ReceiptEntryState,
  after: ReceiptEntryState,
): boolean {
  if (after.kind === "link") {
    return (
      current.kind === "link" &&
      current.hash !== undefined &&
      current.hash === after.hash &&
      current.resolvedTarget !== undefined &&
      current.resolvedTarget === after.resolvedTarget
    );
  }
  if (after.kind === "copy") {
    return (
      current.kind === "copy" &&
      current.hash !== undefined &&
      current.hash === after.hash
    );
  }
  return false;
}

/**
 * Roll back one receipt: remove only placements this manager created whose
 * current state still matches the recorded after-state. Drifted placements
 * are left untouched and reported; the rest still roll back.
 */
export async function rollbackReceipt(
  receipt: ApplyReceipt,
  paths: StatePaths,
): Promise<RollbackResult> {
  const outcomes: RollbackOutcome[] = [];
  for (const entry of receipt.entries) {
    const base = {
      name: entry.name,
      host: entry.host,
      targetPath: entry.targetPath,
    };
    if (!entry.created) {
      outcomes.push({
        ...base,
        outcome: "skipped-not-created",
        reason: "placement predates this apply; not owned by the receipt",
      });
      continue;
    }
    const current = await inspectPlacementTarget(entry.targetPath);
    if (current.kind === "absent") {
      outcomes.push({
        ...base,
        outcome: "skipped-missing",
        reason: "placement already absent",
      });
      continue;
    }
    const currentState: ReceiptEntryState = {
      kind:
        current.kind === "link"
          ? "link"
          : current.kind === "dir"
            ? "copy"
            : current.kind,
      ...(current.hash !== undefined ? { hash: current.hash } : {}),
      ...(current.resolvedTarget !== undefined
        ? { resolvedTarget: current.resolvedTarget }
        : {}),
    };
    if (!currentMatchesAfter(currentState, entry.after)) {
      outcomes.push({
        ...base,
        outcome: "skipped-drifted",
        reason:
          "current content differs from the recorded after-state; " +
          "left untouched for manual review",
      });
      continue;
    }
    await removePlacement(entry.targetPath);
    outcomes.push({
      ...base,
      outcome: "removed",
      reason: "placement matched the receipt after-state and was removed",
    });
  }

  const summary: Record<RollbackOutcomeKind, number> = {
    removed: 0,
    "skipped-not-created": 0,
    "skipped-missing": 0,
    "skipped-drifted": 0,
  };
  for (const outcome of outcomes) {
    summary[outcome.outcome] += 1;
  }
  const journalEntry: JournalEntry = {
    type: "rollback",
    receiptId: receipt.id,
    removed: summary.removed,
    drifted: summary["skipped-drifted"],
    // SM-002: record exactly which targets were removed so doctor's
    // receipt fold can stop treating them as owned (receipts stay
    // immutable; the journal is the rollback state).
    removedTargets: outcomes
      .filter((outcome) => outcome.outcome === "removed")
      .map((outcome) => outcome.targetPath),
  };
  await appendJournalEntry(paths, journalEntry);
  return { receiptId: receipt.id, outcomes, summary };
}
