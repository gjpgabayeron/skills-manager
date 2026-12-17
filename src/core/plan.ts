import { lstat, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { getHostAdapter, resolveHostRoots } from "../hosts/registry.js";
import type { HostId, HostRootScope } from "../hosts/types.js";
import type { StatePaths } from "../state/paths.js";
import { snapshotDirForHash } from "../state/paths.js";
import { hashTree } from "./hash.js";
import type { ManifestEntry, PrismManifest } from "./manifest.js";
import type { SkillInventoryEntry } from "./scan.js";

/**
 * Plan-before-apply generation (T013, FR-012/FR-013): every desired
 * placement is classified create/link/copy/no-op/conflict *before* anything
 * is written. A blocked plan applies nothing (SC-002).
 */

export type PlacementScope = HostRootScope;
export type PlacementAction = "link" | "copy" | "no-op" | "conflict";
export type ExistingKind =
  "absent" | "dir" | "link" | "file" | "broken-link" | "other";

export interface ExistingTarget {
  kind: ExistingKind;
  /** Content hash of the existing target, when it is a readable directory. */
  hash?: string;
  /** Resolved absolute target for links. */
  resolvedTarget?: string;
}

export interface PlacementPlanItem {
  name: string;
  host: HostId;
  scope: PlacementScope;
  mode: "link" | "copy";
  action: PlacementAction;
  /** Library or snapshot directory holding the desired revision, if found. */
  sourcePath: string | null;
  targetPath: string;
  /** The host root the target lives under. */
  root: string;
  revisionHash: string;
  existing: ExistingKind;
  existingHash?: string;
  reason: string;
  forkOf?: string;
  manual?: boolean;
  /** True when the host root is shared across hosts (all-or-nothing). */
  sharedRoot: boolean;
  /**
   * True when the host root aliases the configured Library itself: the
   * assignment is Library membership, never a creatable placement target.
   */
  libraryMembership: boolean;
}

export interface PlacementPlanSummary {
  link: number;
  copy: number;
  noop: number;
  conflict: number;
  total: number;
}

export interface PlacementPlan {
  scope: PlacementScope;
  projectDir?: string;
  items: PlacementPlanItem[];
  summary: PlacementPlanSummary;
  /** True when any item is a conflict; such a plan must not be applied. */
  blocked: boolean;
}

export interface BuildPlacementPlanInput {
  manifest: PrismManifest;
  libraryEntries: SkillInventoryEntry[];
  /**
   * Library directory searched for revisions and resolved against global host
   * write roots for membership classification (also named in conflict reasons).
   */
  libraryDir?: string;
  homeDir: string;
  projectDir?: string;
  scope: PlacementScope;
  /** When given, missing revisions fall back to the snapshot store. */
  paths?: StatePaths;
}

/** Inspect what currently occupies a placement target path (read-only). */
export async function inspectPlacementTarget(
  targetPath: string,
): Promise<ExistingTarget> {
  let linkStat;
  try {
    linkStat = await lstat(targetPath);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") {
      return { kind: "absent" };
    }
    throw error;
  }
  if (linkStat.isSymbolicLink()) {
    let targetStat;
    try {
      targetStat = await stat(targetPath);
    } catch {
      return { kind: "broken-link" };
    }
    const resolvedTarget = await realpath(targetPath);
    if (targetStat.isDirectory()) {
      const { hash } = await hashTree(targetPath);
      return { kind: "link", hash, resolvedTarget };
    }
    return { kind: "link", resolvedTarget };
  }
  if (linkStat.isDirectory()) {
    const { hash } = await hashTree(targetPath);
    return { kind: "dir", hash };
  }
  if (linkStat.isFile()) {
    return { kind: "file" };
  }
  return { kind: "other" };
}

async function resolveSourcePath(
  entry: ManifestEntry,
  libraryEntries: SkillInventoryEntry[],
  paths: StatePaths | undefined,
): Promise<string | null> {
  const candidates = libraryEntries
    .filter((candidate) => candidate.hash === entry.revisionHash)
    .map((candidate) => candidate.path)
    .sort();
  const [first] = candidates;
  if (first !== undefined) {
    return first;
  }
  if (paths !== undefined) {
    const snapshotDir = snapshotDirForHash(paths, entry.revisionHash);
    try {
      if ((await stat(snapshotDir)).isDirectory()) {
        return snapshotDir;
      }
    } catch {
      // No snapshot either — the caller reports the revision as not found.
    }
  }
  return null;
}

function classifyCreate(
  entry: ManifestEntry,
): Pick<PlacementPlanItem, "action" | "reason"> {
  return entry.mode === "link"
    ? {
        action: "link",
        reason: "target absent; create linked placement",
      }
    : {
        action: "copy",
        reason: "target absent; create copy placement (deliberate vendoring)",
      };
}

export async function buildPlacementPlan(
  input: BuildPlacementPlanInput,
): Promise<PlacementPlan> {
  if (input.scope === "project" && input.projectDir === undefined) {
    throw new Error("project-scope plan requires a projectDir");
  }
  const items: PlacementPlanItem[] = [];
  for (const entry of input.manifest.entries) {
    const adapter = getHostAdapter(entry.host);
    const resolved = resolveHostRoots(adapter, {
      homeDir: input.homeDir,
      ...(input.projectDir !== undefined
        ? { projectDir: input.projectDir }
        : {}),
      ...(input.libraryDir !== undefined
        ? { libraryDir: input.libraryDir }
        : {}),
    });
    const root =
      input.scope === "global"
        ? resolved.globalWriteRoot
        : resolved.projectWriteRoot;
    if (root === null) {
      throw new Error("project-scope plan requires a projectDir");
    }
    const sharedRoot =
      input.scope === "global"
        ? adapter.globalRootShared
        : adapter.projectRootShared;
    const libraryMembership =
      input.scope === "global" && resolved.globalWriteRootIsLibrary;
    const targetPath = join(root, entry.name);
    const sourcePath = await resolveSourcePath(
      entry,
      input.libraryEntries,
      input.paths,
    );
    const existing = await inspectPlacementTarget(targetPath);

    const base: Omit<
      PlacementPlanItem,
      "action" | "reason" | "existing" | "existingHash"
    > = {
      name: entry.name,
      host: entry.host,
      scope: input.scope,
      mode: entry.mode,
      sourcePath,
      targetPath,
      root,
      revisionHash: entry.revisionHash,
      sharedRoot,
      libraryMembership,
      ...(entry.forkOf !== undefined ? { forkOf: entry.forkOf } : {}),
      ...(entry.manual !== undefined ? { manual: entry.manual } : {}),
    };

    if (sourcePath === null) {
      items.push({
        ...base,
        action: "conflict",
        existing: existing.kind,
        reason:
          `revision ${entry.revisionHash.slice(0, 12)}… not found in ` +
          `the Library${input.libraryDir !== undefined ? ` (${input.libraryDir})` : ""} or the snapshot store`,
      });
      continue;
    }
    if (libraryMembership && existing.kind === "absent") {
      items.push({
        ...base,
        action: "no-op",
        existing: "absent",
        reason:
          "global root aliases the Library; assignment is Library membership only (no placement target created)",
      });
      continue;
    }
    if (existing.kind === "absent") {
      items.push({ ...base, ...classifyCreate(entry), existing: "absent" });
      continue;
    }
    if (existing.hash !== undefined && existing.hash === entry.revisionHash) {
      items.push({
        ...base,
        action: "no-op",
        existing: existing.kind,
        existingHash: existing.hash,
        reason: "identical revision already present at target",
      });
      continue;
    }
    items.push({
      ...base,
      action: "conflict",
      existing: existing.kind,
      ...(existing.hash !== undefined ? { existingHash: existing.hash } : {}),
      reason:
        existing.kind === "broken-link"
          ? "target is a broken link; resolve it or adopt as Fork"
          : "target occupied by different content (Unmanaged); " +
            "resolve it or adopt as Fork before applying",
    });
  }

  const summary: PlacementPlanSummary = {
    link: items.filter((item) => item.action === "link").length,
    copy: items.filter((item) => item.action === "copy").length,
    noop: items.filter((item) => item.action === "no-op").length,
    conflict: items.filter((item) => item.action === "conflict").length,
    total: items.length,
  };
  return {
    scope: input.scope,
    ...(input.projectDir !== undefined ? { projectDir: input.projectDir } : {}),
    items,
    summary,
    blocked: summary.conflict > 0,
  };
}
