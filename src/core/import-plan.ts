import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { HostId, HostRootDescriptor } from "../hosts/types.js";
import { hashTree } from "./hash.js";
import { compareStrings, groupByHash, groupEntriesByName } from "./identity.js";
import type { UpstreamLockEntry } from "./locks.js";
import type { SkillInventoryEntry } from "./scan.js";

/**
 * Preview-first import planning (T011, FR-003/FR-006). Everything here is
 * read-only: scanning host roots and building the plan never writes,
 * moves, links, or deletes. Execution arrives with Phase 3 placements.
 */

export type DiscoveredKind = "library" | "linked" | "folder";

export interface DiscoveredSkill {
  name: string;
  path: string;
  /** Content hash; null only for broken links. */
  hash: string | null;
  kind: DiscoveredKind;
  hostId?: HostId;
  scope?: "global" | "project";
  rootKind?: "write" | "observation";
  /** Physical folder this location resolves to (canonical dedupe key). */
  targetPath?: string;
  /** Relative path of the observed root, for display. */
  root: string;
  brokenLink?: boolean;
}

export type ImportActionKind = "adopt" | "already-managed" | "conflict";

export interface ImportProvenance {
  source?: string;
  sourceType?: string;
  sourceUrl?: string;
  ref?: string;
  commit?: string;
  skillPath?: string;
  via?: string;
  version?: string;
  folderHash?: string;
  folderHashKind?: string;
  manual: boolean;
}

export interface ImportPlanItem {
  name: string;
  action: ImportActionKind;
  /** The single agreed hash, when not in conflict. */
  hash: string | null;
  /** Distinct hashes seen under this name (conflicts list them all). */
  hashes: string[];
  locations: DiscoveredSkill[];
  provenance: ImportProvenance;
  reason: string;
}

export interface ImportPlan {
  items: ImportPlanItem[];
  summary: {
    adopt: number;
    alreadyManaged: number;
    conflict: number;
    total: number;
  };
}

export interface ImportPlanInput {
  libraryEntries: readonly SkillInventoryEntry[];
  placements?: readonly DiscoveredSkill[];
  /** Hashes the manager already records (state); empty on first run. */
  managedHashes?: ReadonlySet<string>;
  lockEntries?: readonly UpstreamLockEntry[];
}

function pathErrorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
}

/** Filesystem seam for deterministic discovery error-propagation tests. */
export interface DiscoveryFs {
  stat: (path: string) => Promise<{ isDirectory(): boolean }>;
  lstat: (path: string) => Promise<{
    isSymbolicLink(): boolean;
    isDirectory(): boolean;
  }>;
  readdir: (path: string) => Promise<readonly { name: string }[]>;
  realpath: (path: string) => Promise<string>;
}

const nodeDiscoveryFs: DiscoveryFs = {
  stat: async (path) => stat(path),
  lstat: async (path) => lstat(path),
  readdir: async (path) => readdir(path, { withFileTypes: true }),
  realpath: async (path) => realpath(path),
};

async function pathExistsAsDirectory(
  path: string,
  fs: DiscoveryFs,
): Promise<boolean> {
  try {
    return (await fs.stat(path)).isDirectory();
  } catch (error) {
    const code = pathErrorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw new Error(`failed to inspect ${path}`, { cause: error });
  }
}

async function discoverInRoot(
  descriptor: HostRootDescriptor,
  fs: DiscoveryFs,
): Promise<DiscoveredSkill[]> {
  if (!(await pathExistsAsDirectory(descriptor.root, fs))) return [];
  const discovered: DiscoveredSkill[] = [];
  const dirents = await fs.readdir(descriptor.root);
  for (const dirent of dirents) {
    const childPath = join(descriptor.root, dirent.name);
    let childStat;
    try {
      childStat = await fs.lstat(childPath);
    } catch (error) {
      const code = pathErrorCode(error);
      if (code === "ENOENT" || code === "ENOTDIR") continue;
      throw new Error(`failed to inspect ${childPath}`, { cause: error });
    }

    if (childStat.isSymbolicLink()) {
      let targetStat;
      try {
        targetStat = await fs.stat(childPath);
      } catch (error) {
        const code = pathErrorCode(error);
        if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "ELOOP") {
          throw new Error(`failed to inspect link ${childPath}`, {
            cause: error,
          });
        }
        discovered.push({
          name: dirent.name,
          path: childPath,
          hash: null,
          kind: "linked",
          hostId: descriptor.hostId,
          scope: descriptor.scope,
          rootKind: descriptor.kind,
          root: descriptor.root,
          brokenLink: true,
        });
        continue;
      }
      if (!targetStat.isDirectory()) continue;
      const hashed = await hashTree(childPath);
      discovered.push({
        name: dirent.name,
        path: childPath,
        hash: hashed.hash,
        kind: "linked",
        hostId: descriptor.hostId,
        scope: descriptor.scope,
        rootKind: descriptor.kind,
        targetPath: await fs.realpath(childPath).catch(() => childPath),
        root: descriptor.root,
      });
      continue;
    }

    if (!childStat.isDirectory()) continue;
    const hashed = await hashTree(childPath);
    discovered.push({
      name: dirent.name,
      path: childPath,
      hash: hashed.hash,
      kind: "folder",
      hostId: descriptor.hostId,
      scope: descriptor.scope,
      rootKind: descriptor.kind,
      targetPath: await fs.realpath(childPath).catch(() => childPath),
      root: descriptor.root,
    });
  }
  return discovered;
}

/**
 * Read-only discovery of skill folders across host roots. The same
 * physical root observed through several hosts yields one facet per host;
 * identical folder paths are returned once per facet.
 */
export async function scanHostPlacements(
  descriptors: readonly HostRootDescriptor[],
  fs: DiscoveryFs = nodeDiscoveryFs,
): Promise<DiscoveredSkill[]> {
  const all: DiscoveredSkill[] = [];
  for (const descriptor of descriptors) {
    all.push(...(await discoverInRoot(descriptor, fs)));
  }
  return all;
}

/**
 * Finds the lock entry that can be attributed to one agreed revision.
 * A conflict (multiple distinct hashes) has no single revision, so it
 * never borrows a name-only lock attribution. `computed-hash` entries are
 * comparable to our content hash and must match it exactly; a
 * `github-tree-sha` entry uses a different algorithm and is only matched
 * by name (recorded as pin provenance, never as identity proof).
 */
function lockForRevision(
  name: string,
  hash: string,
  lockEntries: readonly UpstreamLockEntry[] | undefined,
): UpstreamLockEntry | undefined {
  const candidates = (lockEntries ?? []).filter((entry) => entry.name === name);
  const exact = candidates.find(
    (entry) =>
      entry.folderHashKind === "computed-hash" && entry.folderHash === hash,
  );
  if (exact !== undefined) return exact;
  const hasComparable = candidates.some(
    (entry) => entry.folderHashKind === "computed-hash",
  );
  if (hasComparable) return undefined;
  return candidates.find(
    (entry) =>
      entry.folderHashKind === "github-tree-sha" ||
      entry.folderHashKind === undefined,
  );
}

function provenanceFor(
  name: string,
  hashes: readonly string[],
  lockEntries: readonly UpstreamLockEntry[] | undefined,
): ImportProvenance {
  if (hashes.length !== 1) return { manual: true };
  const lock = lockForRevision(name, hashes[0] as string, lockEntries);
  if (lock === undefined) return { manual: true };
  const provenance: ImportProvenance = { manual: false };
  if (lock.source !== undefined) provenance.source = lock.source;
  if (lock.sourceType !== undefined) provenance.sourceType = lock.sourceType;
  if (lock.sourceUrl !== undefined) provenance.sourceUrl = lock.sourceUrl;
  if (lock.ref !== undefined) provenance.ref = lock.ref;
  if (lock.commit !== undefined) provenance.commit = lock.commit;
  if (lock.skillPath !== undefined) provenance.skillPath = lock.skillPath;
  if (lock.via !== undefined) provenance.via = lock.via;
  if (lock.version !== undefined) provenance.version = lock.version;
  if (lock.folderHash !== undefined) provenance.folderHash = lock.folderHash;
  if (lock.folderHashKind !== undefined) {
    provenance.folderHashKind = lock.folderHashKind;
  }
  return provenance;
}

/**
 * Build the first-run import preview: group every discovered folder by
 * Name, then classify. Diverged same-name content is a conflict (distinct
 * revisions, never merged); a single agreed hash already recorded by the
 * manager is already-managed; anything else is proposed for adoption.
 */
export function buildImportPlan(input: ImportPlanInput): ImportPlan {
  const managed = input.managedHashes ?? new Set<string>();
  const locations: DiscoveredSkill[] = [];

  for (const entry of input.libraryEntries) {
    locations.push({
      name: entry.name,
      path: entry.path,
      hash: entry.hash,
      kind: "library",
      ...(entry.targetPath !== undefined
        ? { targetPath: entry.targetPath }
        : {}),
      root: entry.path,
    });
  }
  for (const placement of input.placements ?? []) {
    locations.push(placement);
  }

  const items: ImportPlanItem[] = [];
  for (const { name, entries } of groupEntriesByName(locations)) {
    // Dedupe identical physical paths (Library folder also seen as a
    // host placement, including through a link resolving to it): keep the
    // Library facet, it carries no host noise.
    const deduped = new Map<string, DiscoveredSkill>();
    for (const location of entries) {
      const key = location.targetPath ?? location.path;
      const existing = deduped.get(key);
      if (
        existing === undefined ||
        (existing.kind !== "library" && location.kind === "library")
      ) {
        deduped.set(key, location);
      }
    }
    const uniqueLocations = [...deduped.values()].sort((a, b) =>
      compareStrings(a.path, b.path),
    );
    const hashedLocations = uniqueLocations.filter(
      (location): location is DiscoveredSkill & { hash: string } =>
        location.hash !== null,
    );
    const revisions = groupByHash(hashedLocations);
    const hashes = revisions.map((revision) => revision.hash);
    const hasBroken = uniqueLocations.some(
      (location) => location.brokenLink === true,
    );
    const hasNullHash = uniqueLocations.some(
      (location) => location.hash === null,
    );

    let action: ImportActionKind;
    let reason: string;
    if (revisions.length > 1 || hasBroken || hasNullHash) {
      action = "conflict";
      const reasons: string[] = [];
      if (revisions.length > 1) {
        reasons.push(
          "same name, diverged content — distinct revisions, never merged",
        );
      }
      if (hasBroken) reasons.push("broken link placement needs attention");
      if (hasNullHash && !hasBroken) {
        reasons.push("placement has no computed content hash");
      }
      reason = reasons.join("; ");
    } else if (hashes.length === 1 && managed.has(hashes[0] as string)) {
      action = "already-managed";
      reason = "revision already recorded by the manager";
    } else {
      action = "adopt";
      const inLibrary = uniqueLocations.some(
        (location) => location.kind === "library",
      );
      reason = inLibrary
        ? "Library folder proposed for adoption into managed inventory"
        : "host-only folder proposed for adoption into the Library";
    }

    const provenance =
      action === "conflict"
        ? { manual: true }
        : provenanceFor(name, hashes, input.lockEntries);
    items.push({
      name,
      action,
      hash:
        action !== "conflict" && hashes.length === 1
          ? (hashes[0] ?? null)
          : null,
      hashes,
      locations: uniqueLocations,
      provenance,
      reason,
    });
  }

  return {
    items,
    summary: {
      adopt: items.filter((item) => item.action === "adopt").length,
      alreadyManaged: items.filter((item) => item.action === "already-managed")
        .length,
      conflict: items.filter((item) => item.action === "conflict").length,
      total: items.length,
    },
  };
}
