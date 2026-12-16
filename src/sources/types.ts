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
}

export type LibraryMatch = "none" | "name-only" | "identity";

export interface LibraryAnnotation {
  installed: boolean;
  revisionHash?: string;
  /**
   * Distinct labels for known placements of this name:
   * `<kind>:<hostId|unhosted>:<scope|global>[:broken]`.
   */
  placements: string[];
  /** `null` when update staleness was not evaluated (search does not run update checks). */
  updateAvailable: boolean | null;
  /**
   * `"identity"` when a provenance record ties the result to the Library
   * entry; `"name-only"` when only the display name matched (ambiguous);
   * `"none"` when no Library entry shares the name (SM-001).
   */
  match: LibraryMatch;
  /** True when a name-only match may refer to a different source or revision. */
  ambiguous: boolean;
}

export type AnnotatedSearchResult = SearchResult & {
  library: LibraryAnnotation;
};

function normalizeIdentity(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  return normalized === "" ? undefined : normalized;
}

function provenanceMatches(
  result: SearchResult,
  provenance: LibraryProvenance,
): boolean {
  let compared = false;

  const resultRepo =
    result.owner !== undefined && result.repo !== undefined
      ? normalizeIdentity(`${result.owner}/${result.repo}`)
      : undefined;
  const provenanceRepo =
    provenance.owner !== undefined && provenance.repo !== undefined
      ? normalizeIdentity(`${provenance.owner}/${provenance.repo}`)
      : normalizeIdentity(provenance.source);
  if (resultRepo !== undefined && provenanceRepo !== undefined) {
    if (resultRepo !== provenanceRepo) return false;
    compared = true;
  }

  const resultFolder = normalizeIdentity(result.folderPath);
  const provenanceFolder = normalizeIdentity(provenance.folderPath);
  if (resultFolder !== undefined && provenanceFolder !== undefined) {
    if (resultFolder !== provenanceFolder) return false;
    compared = true;
  }

  const resultHref = normalizeIdentity(result.href);
  const provenanceUrl = normalizeIdentity(
    provenance.sourceUrl ?? provenance.source,
  );
  if (resultHref !== undefined && provenanceUrl !== undefined) {
    if (resultHref === provenanceUrl) compared = true;
  }

  return compared;
}

/**
 * Annotate search results with Library state (FR-024): installed revision
 * and known placements where the skill is already known locally.
 * Name-only matches are reported as ambiguous without a revision hash unless
 * a provenance record ties the result to the Library entry (SM-001).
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
  const placementsByName = new Map<string, Set<string>>();
  for (const placement of input.placements ?? []) {
    const label =
      `${placement.kind}:${placement.hostId ?? "unhosted"}:${placement.scope ?? "global"}` +
      `${placement.brokenLink === true ? ":broken" : ""}`;
    const labels = placementsByName.get(placement.name) ?? new Set<string>();
    labels.add(label);
    placementsByName.set(placement.name, labels);
  }

  const provenanceByName = new Map<string, LibraryProvenance[]>();
  for (const record of input.libraryProvenance ?? []) {
    const records = provenanceByName.get(record.name) ?? [];
    records.push(record);
    provenanceByName.set(record.name, records);
  }

  return results.map((result) => {
    const entry = input.libraryEntries.find((e) => e.name === result.name);
    const placements = [...(placementsByName.get(result.name) ?? [])].sort();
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
    const identity = (provenanceByName.get(result.name) ?? []).some((record) =>
      provenanceMatches(result, record),
    );
    const library: LibraryAnnotation = {
      installed: true,
      placements,
      updateAvailable: null,
      match: identity ? "identity" : "name-only",
      ambiguous: !identity,
    };
    if (identity) {
      library.revisionHash = entry.hash;
    }
    return { ...result, library };
  });
}
