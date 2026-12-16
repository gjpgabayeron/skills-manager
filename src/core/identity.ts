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

export interface RevisionGroup<T extends IdentifiedSkill = IdentifiedSkill> {
  hash: string;
  /** Distinct names this exact content appears under in the input. */
  names: string[];
  entries: T[];
}

export interface NameGroup<T extends IdentifiedSkill = IdentifiedSkill> {
  name: string;
  /** Distinct content hashes found under this name. */
  revisions: RevisionGroup<T>[];
  /** True when the name maps to more than one distinct revision. */
  diverged: boolean;
}

/** Minimal shape for Name-based grouping, even without a content hash. */
export interface NamedObservation {
  name: string;
  path: string;
}

export interface NameBucket<T extends NamedObservation> {
  name: string;
  entries: T[];
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Groups observations by Name, sorting groups by Name. Entries keep their
 * input order within a group so callers can apply their own precedence.
 */
export function groupEntriesByName<T extends NamedObservation>(
  entries: readonly T[],
): NameBucket<T>[] {
  const byName = new Map<string, T[]>();
  for (const entry of entries) {
    const existing = byName.get(entry.name);
    if (existing === undefined) {
      byName.set(entry.name, [entry]);
    } else {
      existing.push(entry);
    }
  }
  const groups: NameBucket<T>[] = [];
  for (const [name, bucketEntries] of byName) {
    groups.push({ name, entries: bucketEntries });
  }
  groups.sort((a, b) => compareStrings(a.name, b.name));
  return groups;
}

export function groupByHash<T extends IdentifiedSkill>(
  entries: readonly T[],
): RevisionGroup<T>[] {
  const byHash = new Map<string, T[]>();
  for (const entry of entries) {
    const existing = byHash.get(entry.hash);
    if (existing === undefined) {
      byHash.set(entry.hash, [entry]);
    } else {
      existing.push(entry);
    }
  }
  const groups: RevisionGroup<T>[] = [];
  for (const [hash, groupEntries] of byHash) {
    const seen = new Set<string>();
    const uniqueEntries: T[] = [];
    for (const entry of groupEntries) {
      const key = `${entry.name}\u0000${entry.hash}\u0000${entry.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueEntries.push(entry);
    }
    groups.push({
      hash,
      names: [...new Set(uniqueEntries.map((entry) => entry.name))].sort(
        compareStrings,
      ),
      entries: [...uniqueEntries].sort((a, b) =>
        compareStrings(a.path, b.path),
      ),
    });
  }
  groups.sort((a, b) => compareStrings(a.hash, b.hash));
  return groups;
}

export function groupByName<T extends IdentifiedSkill>(
  entries: readonly T[],
): NameGroup<T>[] {
  const namesByHash = new Map<string, Set<string>>();
  for (const entry of entries) {
    const names = namesByHash.get(entry.hash);
    if (names === undefined) {
      namesByHash.set(entry.hash, new Set([entry.name]));
    } else {
      names.add(entry.name);
    }
  }
  const groups: NameGroup<T>[] = [];
  for (const { name, entries: nameEntries } of groupEntriesByName(entries)) {
    const revisions = groupByHash(nameEntries).map((revision) => ({
      ...revision,
      names: [...new Set(namesByHash.get(revision.hash) ?? [name])].sort(
        compareStrings,
      ),
    }));
    groups.push({ name, revisions, diverged: revisions.length > 1 });
  }
  return groups;
}

/** Names whose folders disagree on content — the FR-006 presentation set. */
export function findDivergedNames<T extends IdentifiedSkill>(
  entries: readonly T[],
): NameGroup<T>[] {
  return groupByName(entries).filter((group) => group.diverged);
}
