/**
 * Doctor checks (T023/T025, FR-022): drifted linked placements, stale copy
 * placements, broken links, diverged duplicate copies, and budget overruns
 * in one report. External edits to linked placements are snapshotted as new
 * revisions on detection; nothing unmanaged is ever altered (FR-023).
 * Snapshot-store size is always reported — silent pruning never occurs.
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { getHostAdapter, hostRootDescriptors } from "../hosts/registry.js";
import type { HostId, HostRootScope } from "../hosts/types.js";
import {
  appendJournalEntry,
  readJournalEntries,
  type JournalEntry,
} from "../state/journal.js";
import {
  ensureDataLayout,
  snapshotDirForHash,
  type StatePaths,
} from "../state/paths.js";
import { copyPristine } from "../sources/install.js";
import {
  estimateProjectionCost,
  extractDescription,
  extractWhenToUse,
} from "./budget.js";
import type { BudgetEstimate, BudgetSkillInput } from "./budget.js";
import { scanHostPlacements, type DiscoveredSkill } from "./import-plan.js";
import { parseManifest, type PrismManifest } from "./manifest.js";
import {
  listReceiptIds,
  readReceipt,
  receiptFilePath,
  type ApplyReceiptEntry,
} from "./receipts.js";
import { scanLibrary } from "./scan.js";

export type DoctorFindingKind =
  "drifted-linked" | "stale-copy" | "diverged-copy" | "broken-link";

export interface DoctorFinding {
  kind: DoctorFindingKind;
  name: string;
  /** Placement path as observed in the host root. */
  path: string;
  hostId?: HostId;
  scope?: "global" | "project";
  /** Current content hash at the placement (null for broken links). */
  currentHash: string | null;
  /** Library hash for the same name, when present. */
  libraryHash?: string;
  /** Receipt-recorded revision for managed copies. */
  recordedHash?: string;
  /** Snapshot created for a drifted linked edit (FR-022). */
  snapshotDir?: string;
}

export interface SnapshotStoreReport {
  dir: string;
  /** Number of snapshot revision directories. */
  count: number;
  totalBytes: number;
}

export interface RunDoctorInput {
  homeDir: string;
  libraryDir: string;
  paths: StatePaths;
  projectDir?: string;
}

export interface DoctorReport {
  libraryPath: string;
  homeDir: string;
  projectDir?: string;
  findings: DoctorFinding[];
  /** One estimate per manifest projection evaluated (may be empty). */
  budget: BudgetEstimate[];
  snapshotStore: SnapshotStoreReport;
  summary: {
    driftedLinked: number;
    staleCopies: number;
    divergedCopies: number;
    brokenLinks: number;
    budgetOverruns: number;
    totalFindings: number;
  };
  healthy: boolean;
}

async function loadManifestIfPresent(
  path: string,
): Promise<PrismManifest | null> {
  try {
    return parseManifest(await readFile(path, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function latestReceiptEntries(
  paths: StatePaths,
  journal: JournalEntry[],
): Promise<Map<string, ApplyReceiptEntry>> {
  // SM-002: receipts are immutable, so a rolled-back receipt must stop
  // contributing "owned" entries via the journal. Newer rollback entries
  // name the exact removed targets; legacy entries (written before
  // removedTargets existed) exclude their whole receipt conservatively.
  const removedTargets = new Set<string>();
  const rolledBackReceipts = new Set<string>();
  for (const entry of journal) {
    if (entry["type"] !== "rollback") continue;
    const removedTargetsRaw = entry["removedTargets"];
    if (Array.isArray(removedTargetsRaw)) {
      for (const target of removedTargetsRaw) {
        if (typeof target === "string") removedTargets.add(target);
      }
    } else {
      const receiptId = entry["receiptId"];
      if (typeof receiptId === "string") rolledBackReceipts.add(receiptId);
    }
  }
  const byTarget = new Map<string, ApplyReceiptEntry>();
  for (const id of await listReceiptIds(paths)) {
    if (rolledBackReceipts.has(id)) continue;
    const receipt = await readReceipt(receiptFilePath(paths, id));
    for (const entry of receipt.entries) {
      if (entry.created && !removedTargets.has(entry.targetPath)) {
        byTarget.set(entry.targetPath, entry);
      }
    }
  }
  return byTarget;
}

async function snapshotStoreReport(
  paths: StatePaths,
): Promise<SnapshotStoreReport> {
  let count = 0;
  let totalBytes = 0;
  const walk = async (dir: string, top: boolean): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      const st = await stat(full).catch(() => null);
      if (!st) continue;
      if (st.isDirectory()) {
        if (top) count++;
        await walk(full, false);
      } else {
        totalBytes += st.size;
      }
    }
  };
  await walk(paths.snapshotsDir, true);
  return { dir: paths.snapshotsDir, count, totalBytes };
}

function dedupePlacements(
  placements: DiscoveredSkill[],
  libraryDir: string,
): DiscoveredSkill[] {
  const byPhysical = new Map<string, DiscoveredSkill>();
  for (const p of placements) {
    const physical = p.targetPath ?? p.path;
    // Placements resolving into the Library itself are healthy by
    // construction (the Library is the source of truth).
    if (
      physical === libraryDir ||
      physical.startsWith(libraryDir + "/") ||
      physical.startsWith(libraryDir + "\\")
    ) {
      continue;
    }
    if (
      p.path === libraryDir ||
      p.path.startsWith(libraryDir + "/") ||
      p.path.startsWith(libraryDir + "\\")
    ) {
      continue;
    }
    const existing = byPhysical.get(physical);
    if (
      !existing ||
      (existing.rootKind !== "write" && p.rootKind === "write")
    ) {
      byPhysical.set(physical, p);
    }
  }
  return [...byPhysical.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export async function runDoctor(input: RunDoctorInput): Promise<DoctorReport> {
  const { homeDir, libraryDir, paths, projectDir } = input;
  const libraryEntries = await scanLibrary(libraryDir);
  const libraryHashByName = new Map<string, string>();
  for (const e of libraryEntries) {
    if (!libraryHashByName.has(e.name)) libraryHashByName.set(e.name, e.hash);
  }

  const placements = dedupePlacements(
    await scanHostPlacements(
      hostRootDescriptors({
        homeDir,
        ...(projectDir !== undefined ? { projectDir } : {}),
      }),
    ),
    libraryDir,
  );
  const journal = await readJournalEntries(paths);
  const receiptByTarget = await latestReceiptEntries(paths, journal);
  // SM-005: drift already snapshotted+journaled in an earlier run must
  // not be snapshotted or journaled again on every doctor run.
  const seenDrift = new Set<string>();
  for (const entry of journal) {
    const entryName = entry["name"];
    const entryHash = entry["hash"];
    if (
      entry["type"] === "doctor-drift-snapshot" &&
      typeof entryName === "string" &&
      typeof entryHash === "string"
    ) {
      seenDrift.add(`${entryName}:${entryHash}`);
    }
  }

  const findings: DoctorFinding[] = [];
  for (const p of placements) {
    const base: Pick<DoctorFinding, "name" | "path" | "hostId" | "scope"> = {
      name: p.name,
      path: p.path,
      ...(p.hostId !== undefined ? { hostId: p.hostId } : {}),
      ...(p.scope !== undefined ? { scope: p.scope } : {}),
    };
    if (p.brokenLink || p.hash === null) {
      findings.push({ ...base, kind: "broken-link", currentHash: null });
      continue;
    }
    const libraryHash = libraryHashByName.get(p.name);
    if (p.hash === libraryHash) continue; // identical to Library: healthy
    if (p.kind === "linked") {
      // External edit through a linked placement: snapshot the drifted
      // content as a new revision (FR-022); never touch the placement.
      const driftHash = p.hash;
      const snapshotDir = snapshotDirForHash(paths, driftHash);
      const driftKey = `${p.name}:${driftHash}`;
      if (!seenDrift.has(driftKey)) {
        await ensureDataLayout(paths);
        const target = p.targetPath ?? p.path;
        await copyPristine(target, snapshotDir);
        await appendJournalEntry(paths, {
          type: "doctor-drift-snapshot",
          name: p.name,
          hash: driftHash,
          snapshotDir,
          placement: p.path,
        });
        seenDrift.add(driftKey);
      }
      findings.push({
        ...base,
        kind: "drifted-linked",
        currentHash: driftHash,
        ...(libraryHash !== undefined ? { libraryHash } : {}),
        snapshotDir,
      });
      continue;
    }
    // Real folder copy whose content differs from the Library revision.
    const receipt = receiptByTarget.get(p.path);
    if (receipt && receipt.mode === "copy") {
      findings.push({
        ...base,
        kind: "stale-copy",
        currentHash: p.hash,
        ...(libraryHash !== undefined ? { libraryHash } : {}),
        recordedHash: receipt.revisionHash,
      });
    } else {
      findings.push({
        ...base,
        kind: "diverged-copy",
        currentHash: p.hash,
        ...(libraryHash !== undefined ? { libraryHash } : {}),
      });
    }
  }
  findings.sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path),
  );

  // Budget estimates per manifest projection (FR-021, warn-only).
  const budget: BudgetEstimate[] = [];
  const projections: {
    scope: HostRootScope;
    manifestPath: string;
    manifest: PrismManifest;
  }[] = [];
  const globalManifestPath = join(paths.dataDir, "manifest.json");
  const globalManifest = await loadManifestIfPresent(globalManifestPath);
  if (globalManifest) {
    projections.push({
      scope: "global",
      manifestPath: globalManifestPath,
      manifest: globalManifest,
    });
  }
  if (projectDir !== undefined) {
    const projectManifestPath = join(projectDir, ".skill-manager.json");
    const projectManifest = await loadManifestIfPresent(projectManifestPath);
    if (projectManifest) {
      projections.push({
        scope: "project",
        manifestPath: projectManifestPath,
        manifest: projectManifest,
      });
    }
  }
  for (const { scope, manifestPath, manifest } of projections) {
    const byHost = new Map<HostId, string[]>();
    for (const entry of manifest.entries) {
      const list = byHost.get(entry.host) ?? [];
      list.push(entry.name);
      byHost.set(entry.host, list);
    }
    for (const hostId of [...byHost.keys()].sort()) {
      const adapter = getHostAdapter(hostId);
      const defaultFields = new Set(adapter.budget.listing.defaultFields);
      const hostRoot =
        scope === "global"
          ? adapter.globalWriteRoot(homeDir)
          : adapter.projectWriteRoot(projectDir ?? "");
      const names = [...new Set(byHost.get(hostId) ?? [])].sort();
      const skills = await Promise.all(
        names.map(async (name): Promise<BudgetSkillInput> => {
          const location = join(hostRoot, name);
          let text: string;
          try {
            text = await readFile(join(libraryDir, name, "SKILL.md"), "utf8");
          } catch {
            // Missing or unreadable SKILL.md is surfaced on the estimate
            // instead of silently collapsing to an empty description (SM-005).
            return {
              name,
              description: "",
              ...(defaultFields.has("location") ? { location } : {}),
              ...(defaultFields.has("skillId") ? { skillId: name } : {}),
              unreadable: true,
            };
          }
          return {
            name,
            description: extractDescription(text),
            ...(defaultFields.has("whenToUse")
              ? { whenToUse: extractWhenToUse(text) }
              : {}),
            ...(defaultFields.has("location") ? { location } : {}),
            ...(defaultFields.has("skillId") ? { skillId: name } : {}),
          };
        }),
      );
      budget.push(
        estimateProjectionCost(hostId, skills, { scope, manifestPath }),
      );
    }
  }
  budget.sort(
    (a, b) =>
      (a.scope ?? "").localeCompare(b.scope ?? "") ||
      a.hostId.localeCompare(b.hostId) ||
      (a.manifestPath ?? "").localeCompare(b.manifestPath ?? ""),
  );

  const summary: DoctorReport["summary"] = {
    driftedLinked: findings.filter((f) => f.kind === "drifted-linked").length,
    staleCopies: findings.filter((f) => f.kind === "stale-copy").length,
    divergedCopies: findings.filter((f) => f.kind === "diverged-copy").length,
    brokenLinks: findings.filter((f) => f.kind === "broken-link").length,
    budgetOverruns: budget.filter((b) => b.overBudget).length,
    totalFindings: 0,
  };
  summary.totalFindings =
    summary.driftedLinked +
    summary.staleCopies +
    summary.divergedCopies +
    summary.brokenLinks +
    summary.budgetOverruns;

  return {
    libraryPath: libraryDir,
    homeDir,
    ...(projectDir !== undefined ? { projectDir } : {}),
    findings,
    budget,
    snapshotStore: await snapshotStoreReport(paths),
    summary,
    healthy: summary.totalFindings === 0,
  };
}
