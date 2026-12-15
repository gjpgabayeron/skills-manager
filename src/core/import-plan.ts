import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { HostId, HostRootDescriptor } from "../hosts/types.js";
import { hashTree } from "./hash.js";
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
  /** Physical folder this location resolves to (links only). */
  targetPath?: string;
  /** Relative path of the observed root, for display. */
  root: string;
  brokenLink?: boolean;
}

export type ImportActionKind = "adopt" | "already-managed" | "conflict";

export interface ImportProvenance {
  source?: string;
  sourceType?: string;
  commit?: string;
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

async function pathExistsAsDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function discoverInRoot(
  descriptor: HostRootDescriptor,
): Promise<DiscoveredSkill[]> {
  if (!(await pathExistsAsDirectory(descriptor.root))) return [];
  const discovered: DiscoveredSkill[] = [];
  const dirents = await readdir(descriptor.root, { withFileTypes: true });
  for (const dirent of dirents) {
    const childPath = join(descriptor.root, dirent.name);
    const childStat = await lstat(childPath).catch(() => undefined);
    if (childStat === undefined) continue;

    if (childStat.isSymbolicLink()) {
      let targetStat;
      try {
        targetStat = await stat(childPath);
      } catch {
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
        targetPath: await realpath(childPath).catch(() => childPath),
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
): Promise<DiscoveredSkill[]> {
  const all: DiscoveredSkill[] = [];
  for (const descriptor of descriptors) {
    all.push(...(await discoverInRoot(descriptor)));
  }
  return all;
}

function provenanceFor(
  name: string,
  lockEntries: readonly UpstreamLockEntry[] | undefined,
): ImportProvenance {
  const lock = lockEntries?.find((entry) => entry.name === name);
  if (lock === undefined) return { manual: true };
  const provenance: ImportProvenance = { manual: false };
  if (lock.source !== undefined) provenance.source = lock.source;
  if (lock.sourceType !== undefined) provenance.sourceType = lock.sourceType;
  if (lock.commit !== undefined) provenance.commit = lock.commit;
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
  const byName = new Map<string, DiscoveredSkill[]>();

  const add = (skill: DiscoveredSkill): void => {
    const existing = byName.get(skill.name);
    if (existing === undefined) {
      byName.set(skill.name, [skill]);
    } else {
      existing.push(skill);
    }
  };

  for (const entry of input.libraryEntries) {
    add({
      name: entry.name,
      path: entry.path,
      hash: entry.hash,
      kind: "library",
      root: entry.path,
    });
  }
  for (const placement of input.placements ?? []) {
    add(placement);
  }

  const items: ImportPlanItem[] = [];
  for (const [name, locations] of byName) {
    // Dedupe identical physical paths (Library folder also seen as a
    // host placement): keep the Library facet, it carries no host noise.
    const deduped = new Map<string, DiscoveredSkill>();
    for (const location of locations) {
      const key = location.path;
      const existing = deduped.get(key);
      if (
        existing === undefined ||
        (existing.kind !== "library" && location.kind === "library")
      ) {
        deduped.set(key, location);
      }
    }
    const uniqueLocations = [...deduped.values()].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    const hashes = [
      ...new Set(
        uniqueLocations
          .map((location) => location.hash)
          .filter((hash): hash is string => hash !== null),
      ),
    ].sort();
    const hasBroken = uniqueLocations.some(
      (location) => location.brokenLink === true,
    );
    const provenance = provenanceFor(name, input.lockEntries);

    let action: ImportActionKind;
    let reason: string;
    if (hashes.length > 1 || hasBroken) {
      action = "conflict";
      reason = hasBroken
        ? "broken link placement needs attention"
        : "same name, diverged content — distinct revisions, never merged";
    } else if (hashes.length === 1 && managed.has(hashes[0] ?? "")) {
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

    items.push({
      name,
      action,
      hash: hashes.length === 1 ? (hashes[0] ?? null) : null,
      hashes,
      locations: uniqueLocations,
      provenance,
      reason,
    });
  }

  items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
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
