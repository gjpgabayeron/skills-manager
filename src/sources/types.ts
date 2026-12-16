import type { DiscoveredSkill } from "../core/import-plan.js";
import type { SkillInventoryEntry } from "../core/scan.js";

/** Search/install source vocabulary shared by the Phase 4 source clients. */

export type SkillSourceKind = "skills-sh" | "github" | "local" | "git";

export interface SearchResult {
  source: SkillSourceKind;
  id: string;
  name: string;
  description?: string;
  href?: string;
  owner?: string;
  repo?: string;
  folderPath?: string;
}

/** Provenance fields available for a Library entry (from install/update history). */
export interface LibraryProvenance {
  name: string;
  source?: string;
  sourceUrl?: string;
  localPath?: string;
  placedPath?: string;
  folderPath?: string;
  owner?: string;
  repo?: string;
  /**
   * Installed/updated content hash recorded in the journal. Identity matching
   * only trusts provenance bound to the matched Library entry's current hash
   * (R-002).
   */
  hash?: string;
  /** Library entry path recorded by installs; filters out other Library dirs. */
  libraryPath?: string;
}

export type LibraryMatch = "none" | "name-only" | "identity";

interface LibraryAnnotationBase {
  /**
   * Distinct labels for known placements of this name:
   * `<kind>:<hostId|unhosted>:<scope|global>[:broken]`.
   * Placements are name-derived; when the name matches a Library entry,
   * placements whose content hash is unknown or differs from that entry are
   * excluded so another revision's locations are not implied (R-004).
   */
  placements: string[];
  /** `null` when update staleness was not evaluated (search does not run update checks). */
  updateAvailable: boolean | null;
}

/**
 * Discriminated union over `match` so illegal combinations such as
 * `{ match: "identity", ambiguous: true }` or `{ match: "none", installed: true }`
 * are unrepresentable (R-001). `ambiguous` and `installed` remain in the JSON
 * contract for consumers, with literal values per variant.
 */
export type LibraryAnnotation =
  | (LibraryAnnotationBase & {
      installed: false;
      revisionHash?: undefined;
      match: "none";
      ambiguous: false;
    })
  | (LibraryAnnotationBase & {
      installed: true;
      revisionHash?: undefined;
      match: "name-only";
      ambiguous: true;
    })
  | (LibraryAnnotationBase & {
      installed: true;
      revisionHash: string;
      match: "identity";
      ambiguous: false;
    });

export type AnnotatedSearchResult = SearchResult & {
  library: LibraryAnnotation;
};

function normalizeRepoIdentity(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  return normalized === "" ? undefined : normalized;
}

function normalizeFolderIdentity(
  value: string | undefined,
): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");
  return normalized === "" ? undefined : normalized;
}

function normalizePathIdentity(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized === "" ? undefined : normalized;
}

function normalizeHash(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  return normalized === "" ? undefined : normalized;
}

function joinRepoIdentity(
  owner: string | undefined,
  repo: string | undefined,
): string | undefined {
  if (owner === undefined || repo === undefined) return undefined;
  const ownerTrimmed = owner.trim();
  const repoTrimmed = repo.trim();
  if (ownerTrimmed === "" || repoTrimmed === "") return undefined;
  return normalizeRepoIdentity(`${ownerTrimmed}/${repoTrimmed}`);
}

/**
 * Treat a provenance value as a repo identifier when it is a plain
 * `owner/repo` spec or a GitHub repository URL. Local installs record a
 * filesystem path and delegated imports an arbitrary source string there
 * (R-003).
 */
function repoSpecIdentity(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  const githubMatch =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      trimmed,
    );
  if (githubMatch !== null) {
    return joinRepoIdentity(githubMatch[1], githubMatch[2]);
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) return undefined;
  return normalizeRepoIdentity(trimmed);
}

function provenanceRepoIdentity(
  provenance: LibraryProvenance,
): string | undefined {
  return (
    joinRepoIdentity(provenance.owner, provenance.repo) ??
    repoSpecIdentity(provenance.sourceUrl) ??
    repoSpecIdentity(provenance.source)
  );
}

function provenanceMatches(
  result: SearchResult,
  provenance: LibraryProvenance,
): boolean {
  let compared = false;

  const resultRepo = joinRepoIdentity(result.owner, result.repo);
  const provenanceRepo = provenanceRepoIdentity(provenance);
  if (resultRepo !== undefined && provenanceRepo !== undefined) {
    if (resultRepo !== provenanceRepo) return false;
    compared = true;
  }

  const resultFolder = normalizeFolderIdentity(result.folderPath);
  const provenanceFolder = normalizeFolderIdentity(provenance.folderPath);
  if (resultFolder !== undefined && provenanceFolder !== undefined) {
    if (resultFolder !== provenanceFolder) return false;
    compared = true;
  }

  const resultHref = normalizeRepoIdentity(result.href);
  const provenanceUrl = normalizeRepoIdentity(
    provenance.sourceUrl ?? provenance.source,
  );
  if (resultHref !== undefined && provenanceUrl !== undefined) {
    if (resultHref === provenanceUrl) compared = true;
  }

  return compared;
}

function provenanceBoundToEntry(
  provenance: LibraryProvenance,
  entry: SkillInventoryEntry,
): boolean {
  const recordHash = normalizeHash(provenance.hash);
  const entryHash = normalizeHash(entry.hash);
  if (recordHash === undefined || entryHash === undefined) return false;
  if (recordHash !== entryHash) return false;
  if (provenance.libraryPath !== undefined) {
    const recordPath = normalizePathIdentity(provenance.libraryPath);
    const entryPath = normalizePathIdentity(entry.path);
    if (recordPath === undefined || entryPath === undefined) return false;
    if (recordPath !== entryPath) return false;
  }
  return true;
}

/**
 * Annotate search results with Library state (FR-024): installed revision
 * and known placements where the skill is already known locally.
 * Name-only matches are reported as ambiguous without a revision hash unless
 * a current provenance record bound to the matched Library entry's hash ties
 * the result to that entry (SM-001, R-002).
 * `updateAvailable` is `null` (not evaluated) in search — staleness is
 * proven by a guarded update check, not guessed here (SM-002).
 */
export function annotateSearchResults(
  results: readonly SearchResult[],
  input: {
    libraryEntries: readonly SkillInventoryEntry[];
    placements?: readonly DiscoveredSkill[];
    libraryProvenance?: readonly LibraryProvenance[];
  },
): AnnotatedSearchResult[] {
  const placementsByName = new Map<
    string,
    { label: string; hash: string | null }[]
  >();
  for (const placement of input.placements ?? []) {
    const label =
      `${placement.kind}:${placement.hostId ?? "unhosted"}:${placement.scope ?? "global"}` +
      `${placement.brokenLink === true ? ":broken" : ""}`;
    const entries = placementsByName.get(placement.name) ?? [];
    entries.push({ label, hash: placement.hash });
    placementsByName.set(placement.name, entries);
  }

  const provenanceByName = new Map<string, LibraryProvenance[]>();
  for (const record of input.libraryProvenance ?? []) {
    const records = provenanceByName.get(record.name) ?? [];
    records.push(record);
    provenanceByName.set(record.name, records);
  }

  return results.map((result) => {
    const entry = input.libraryEntries.find((e) => e.name === result.name);
    const indexedPlacements = placementsByName.get(result.name) ?? [];
    const entryHash =
      entry === undefined ? undefined : normalizeHash(entry.hash);
    const scopedPlacements =
      entry === undefined
        ? indexedPlacements
        : indexedPlacements.filter((placement) => {
            if (placement.hash === null || entryHash === undefined)
              return false;
            return normalizeHash(placement.hash) === entryHash;
          });
    const placements = [
      ...new Set(scopedPlacements.map((placement) => placement.label)),
    ].sort();
    if (entry === undefined) {
      return {
        ...result,
        library: {
          installed: false,
          placements,
          updateAvailable: null,
          match: "none",
          ambiguous: false,
        },
      };
    }
    const boundRecords = (provenanceByName.get(result.name) ?? []).filter(
      (record) => provenanceBoundToEntry(record, entry),
    );
    // Journal history is append-only: only the latest record bound to this
    // Library entry/location is current provenance (R-002).
    const currentProvenance = boundRecords[boundRecords.length - 1];
    const identity =
      currentProvenance !== undefined &&
      provenanceMatches(result, currentProvenance);
    if (identity) {
      return {
        ...result,
        library: {
          installed: true,
          revisionHash: entry.hash,
          placements,
          updateAvailable: null,
          match: "identity",
          ambiguous: false,
        },
      };
    }
    return {
      ...result,
      library: {
        installed: true,
        placements,
        updateAvailable: null,
        match: "name-only",
        ambiguous: true,
      },
    };
  });
}
