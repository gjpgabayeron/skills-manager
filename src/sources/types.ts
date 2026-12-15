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

export interface LibraryAnnotation {
  installed: boolean;
  revisionHash?: string;
  /** Distinct `host:scope` labels for known placements of this skill. */
  placements: string[];
  updateAvailable: boolean;
}

export type AnnotatedSearchResult = SearchResult & {
  library: LibraryAnnotation;
};

/**
 * Annotate search results with Library state (FR-024): installed revision
 * and known placements where the skill is already known locally.
 * `updateAvailable` stays false in Phase 4 search — staleness is proven by
 * a guarded update check, not guessed here.
 */
export function annotateSearchResults(
  results: readonly SearchResult[],
  input: {
    libraryEntries: readonly SkillInventoryEntry[];
    placements?: readonly DiscoveredSkill[];
  },
): AnnotatedSearchResult[] {
  const placementsByName = new Map<string, Set<string>>();
  for (const placement of input.placements ?? []) {
    const label = `${placement.hostId ?? "library"}:${placement.scope ?? "global"}`;
    const labels = placementsByName.get(placement.name) ?? new Set<string>();
    labels.add(label);
    placementsByName.set(placement.name, labels);
  }

  return results.map((result) => {
    const entry = input.libraryEntries.find((e) => e.name === result.name);
    const library: LibraryAnnotation = {
      installed: entry !== undefined,
      placements: [...(placementsByName.get(result.name) ?? [])].sort(),
      updateAvailable: false,
    };
    if (entry !== undefined) {
      library.revisionHash = entry.hash;
    }
    return { ...result, library };
  });
}
