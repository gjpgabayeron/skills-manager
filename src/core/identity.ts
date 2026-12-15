/**
 * Skill identity grouping (T010). Identity is the content hash; Name is a
 * mutable label. Same Name + different hash = distinct revisions (present
 * separately, never merged — FR-006). Same hash under several names or
 * paths = duplicate copies of one revision.
 */

export interface IdentifiedSkill {
  name: string;
  hash: string;
  path: string;
}

export interface RevisionGroup {
  hash: string;
  /** Distinct names this exact content appears under. */
  names: string[];
  entries: IdentifiedSkill[];
}

export interface NameGroup {
  name: string;
  /** Distinct content hashes found under this name. */
  revisions: RevisionGroup[];
  /** True when the name maps to more than one distinct revision. */
  diverged: boolean;
}

function compareString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function groupByHash(
  entries: readonly IdentifiedSkill[],
): RevisionGroup[] {
  const byHash = new Map<string, IdentifiedSkill[]>();
  for (const entry of entries) {
    const existing = byHash.get(entry.hash);
    if (existing === undefined) {
      byHash.set(entry.hash, [entry]);
    } else {
      existing.push(entry);
    }
  }
  const groups: RevisionGroup[] = [];
  for (const [hash, groupEntries] of byHash) {
    groups.push({
      hash,
      names: [...new Set(groupEntries.map((entry) => entry.name))].sort(
        compareString,
      ),
      entries: [...groupEntries].sort((a, b) => compareString(a.path, b.path)),
    });
  }
  groups.sort((a, b) => compareString(a.hash, b.hash));
  return groups;
}

export function groupByName(entries: readonly IdentifiedSkill[]): NameGroup[] {
  const byName = new Map<string, IdentifiedSkill[]>();
  for (const entry of entries) {
    const existing = byName.get(entry.name);
    if (existing === undefined) {
      byName.set(entry.name, [entry]);
    } else {
      existing.push(entry);
    }
  }
  const groups: NameGroup[] = [];
  for (const [name, nameEntries] of byName) {
    const revisions = groupByHash(nameEntries);
    groups.push({ name, revisions, diverged: revisions.length > 1 });
  }
  groups.sort((a, b) => compareString(a.name, b.name));
  return groups;
}

/** Names whose folders disagree on content — the FR-006 presentation set. */
export function findDivergedNames(
  entries: readonly IdentifiedSkill[],
): NameGroup[] {
  return groupByName(entries).filter((group) => group.diverged);
}
