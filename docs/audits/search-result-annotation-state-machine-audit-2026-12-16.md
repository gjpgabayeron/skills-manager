---
status: completed
date: 2026-12-16
---

# Search result annotation state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 1 medium · 3 low · 1 info

## Audit scope and method

- Machine(s) audited: search-result annotation (`src/sources/types.ts:37-64`) — per-invocation derived-flag pipeline that maps each `SearchResult` to an `AnnotatedSearchResult` carrying a `LibraryAnnotation` (`installed`, optional `revisionHash`, `placements`, `updateAvailable`). Form: derived lookup/flag machine (no explicit FSM, no persistence written). Annotation is derived from two read-only inputs: Library inventory (`SkillInventoryEntry[]`) and placements (`DiscoveredSkill[]`).
- Audit unit: search result annotation standalone (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/sources/types.ts:8-64` (`SearchResult:8-17`, `LibraryAnnotation:19-25`, `AnnotatedSearchResult:27-29`, `annotateSearchResults:37-64`), CLI caller `src/cli/commands/search.ts:54-119` (source fetching and annotation call `:92-95`, human output `:111-116`), spec FR-024 `docs/specs/skills-manager-v1.md:220-221`, spec identity rules FR-005/FR-006 `:163-171`.
- Boundary — excluded: search clients (`src/sources/skills-sh.ts`, `github.ts` HTTP parsing), Library scan (`src/core/scan.ts`), placement discovery (`src/core/import-plan.ts` `scanHostPlacements`), import classification, guarded update check, lock parsing, budget. Referenced only as cross-machine links.
- External dependencies: search result lists from skills.sh/GitHub clients; Library entries and placements from filesystem scanners; no timers/callbacks.
- Source-of-truth hierarchy used: spec FR-024 (`docs/specs/skills-manager-v1.md:220-221`), identity FR-005/FR-006 (`:163-171`) > tests (`test/sources/search.test.ts:81-114`) > code comments (`types.ts:31-36`, _inferred_ where not specified).
- Evidence commands run: `npm test` → exit 0, **156 tests, 156 pass, 0 fail**, duration_ms 6142.0447. `npm run typecheck` and `npm run lint` were not re-run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Passes credited: pure function, no writes/mutation of inputs (returns shallow result copy and fresh annotation object with fresh sorted placements array); deterministic placement labels (sorted via `[...set].sort()`); installed matched jobs still expose the matched Library hash; missing Library entry yields `installed: false`, no `revisionHash`; JSON output reflects the annotation; human output shows installed revision prefix + placement labels when installed; `updateAvailable` false is documented as deliberate Phase 4 limitation.

## Reconstructed state machine

### Search result annotation

```mermaid
stateDiagram-v2
    [*] --> ResultsReceived: annotateSearchResults(results, input)
    ResultsReceived --> PlacementsIndexed: placements input / group by name label host:scope
    PlacementsIndexed --> ResultLookup: for each result
    ResultLookup --> Installed: libraryEntries.find(name === result.name) found
    ResultLookup --> NotInstalled: no matching Library entry
    Installed --> PlacementLabels: placementsByName lookup by same name
    NotInstalled --> PlacementLabels: placementsByName lookup by same name (possible labels)
    PlacementLabels --> UpdateFlagSet: updateAvailable := false (constant)
    UpdateFlagSet --> Annotated: {...result, library}
    Annotated --> [*]: all results mapped
```

| #   | State                      | Event                                   | Guard                                                    | Action / side effects                                                                   | Next state (or rejection) | Evidence                             | Certainty          |
| --- | -------------------------- | --------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------ | ------------------ |
| 1   | `[*]`                      | `annotateSearchResults(results, input)` | —                                                        | start placement index; no writes                                                        | `ResultsReceived`         | `src/sources/types.ts:37-43`         | confirmed          |
| 2   | `ResultsReceived`          | index placements                        | each placement                                           | label `${hostId ?? "library"}:${scope ?? "global"}`; add to Set keyed by placement.name | `PlacementsIndexed`       | `:44-50`                             | confirmed          |
| 3   | `PlacementsIndexed`        | per result                              | `libraryEntries.find(e => e.name === result.name)` found | installed=true; revisionHash=entry.hash; placements=…                                   | `Installed`               | `:52-61`                             | confirmed (SM-001) |
| 4   | `PlacementsIndexed`        | per result                              | no Library entry with same name                          | installed=false; revisionHash omitted                                                   | `NotInstalled`            | `:53-55`                             | confirmed          |
| 5   | `Installed`/`NotInstalled` | placements lookup                       | map has entry.name                                       | placements = sorted labels; else `[]`                                                   | `PlacementLabels`         | `:56`                                | confirmed          |
| 6   | `PlacementLabels`          | set update flag                         | —                                                        | `updateAvailable: false` always (deliberate comment)                                    | `UpdateFlagSet`           | `:57`, `:34-35`                      | confirmed (SM-002) |
| 7   | `UpdateFlagSet`            | emit annotated                          | —                                                        | `{ ...result, library }`                                                                | `Annotated`               | `:59-63`                             | confirmed          |
| 8   | `Annotated`                | all results done                        | —                                                        | return array                                                                            | `[*]`                     | `:52`                                | confirmed          |
| 9   | CLI consumer               | human format                            | installed true                                           | show `installed <hash12>` + placements                                                  | output                    | `src/cli/commands/search.ts:111-113` | confirmed (SM-003) |
| 10  | CLI consumer               | human format                            | installed false                                          | show only `not installed`; placements hidden                                            | output                    | `search.ts:111-113`                  | confirmed (SM-003) |

State×event completeness: every result lands in `Installed` or `NotInstalled`; placements and update flags always set; no rejection path (function cannot throw except pathological input). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                             |
| ----------------- | -------- | --------------------------------- |
| Structural        | **PASS** | SM-005 info only                  |
| Semantic / safety | **FAIL** | SM-001 medium; SM-002, SM-003 low |
| Verification      | **PASS** | SM-004 low only                   |

## Findings

### Structural findings

#### SM-005: Placement labels conflate missing `hostId` with a literal “library” host and discard placement kind/broken state

- Severity: info
- Confidence: confirmed
- Evidence: `src/sources/types.ts:46` builds `${placement.hostId ?? "library"}:${placement.scope ?? "global"}`; `DiscoveredSkill` has `kind` (`library | linked | folder`), optional `hostId`, optional `scope`, and `brokenLink` (`src/core/import-plan.ts:14-30`), none of which are projected except hostId/scope. Used in test fixture where `hostId: "claude", scope: "global"` (`test/sources/search.test.ts:98-106`).
- Affected: rows 2, 5 (`PlacementsIndexed` labels).
- Impact: labels for library facets or placements without a host show `library:<scope>` indistinguishable from a hypothetical host named “library”; broken-link placements are labelled normally; consumers cannot distinguish host placement vs library facet. No behavioural mutation.
- Recommendation: encode the placement facet/kind and broken-link state in the label or extend `LibraryAnnotation.placements` to structured entries; document the fallback.

### Semantic / safety findings

#### SM-001: Search results are matched to Library state by Name only, conflating distinct sources/revisions

- Severity: medium
- Confidence: confirmed
- Evidence: `src/sources/types.ts:53` matches `input.libraryEntries.find((e) => e.name === result.name)`; `:47-49` aggregates placements by `placement.name`; `SearchResult` carries `source`, `id`, `owner`, `repo`, `folderPath` (`:8-17`) none of which are consulted. Spec FR-005 (`docs/specs/skills-manager-v1.md:163-168`) says Name is a mutable label and never establishes identity; FR-006 (`:169-171`) requires same-Name differing-content folders be distinct revisions. FR-024 (`:220-221`) requires showing Library state “where the skill is already known”.
- Affected: rows 3, 4, 5 (`ResultLookup → Installed/NotInstalled`); `library.installed`, `revisionHash`, `placements`.
- Impact: a remote search result whose display name equals an installed Library folder from a different repo/source is shown `installed` with the local revision hash, and same-name placements from unrelated sources are listed; conversely a genuinely related result under a renamed label is shown not installed. Users may skip installing a different same-name skill or trust wrong provenance; annotation cannot represent collisions since there is no hash/provenance on search results.
- Recommendation: match on stronger identity where available (e.g., provenance/sourceUrl/owner/repo/folderPath from Library provenance/journal/locks, normalized repo+path), and for ambiguous name-only matches expose an explicit `ambiguous`/`nameMatchOnly` state rather than asserting `installed: true` with a hash.

#### SM-002: `updateAvailable` is hard-coded false despite FR-024 requiring it

- Severity: low
- Confidence: confirmed
- Evidence: `src/sources/types.ts:57` always sets `updateAvailable: false`; comment `:34-35` states staleness is proven by a guarded update check, not guessed in Phase 4 search. Spec FR-024 (`docs/specs/skills-manager-v1.md:220-221`) says search results MUST show Library state for each result including update available where the skill is already known.
- Affected: row 6 (`UpdateFlagSet`).
- Impact: the annotation can never report an available update; consumers/JSON always see false even for stale installed revisions. Deliberate and documented tradeoff, no incorrect true positives.
- Recommendation: wire a guarded-update staleness check (or link to the check command) for installed results, or explicitly record the spec deviation and remove/mark the field as not-yet-computed.

#### SM-003: Human search output suppresses placements for uninstalled skills

- Severity: low
- Confidence: confirmed
- Evidence: `src/cli/commands/search.ts:111-113`: when `item.library.installed` is false the state is `"not installed"`; the placements suffix is only rendered in the installed branch. Yet `annotateSearchResults` can populate `placements` when the same name exists in host roots but not in the Library (`src/sources/types.ts:55-56`, placement map independent of library entry).
- Affected: rows 9–10 (CLI human format); annotation semantics for `installed: false` with non-empty placements.
- Impact: operators using non-JSON output cannot see that unmanaged/foreign placements of that name exist; JSON output shows them. Low because Library remains authoritative for install action.
- Recommendation: render placement labels regardless of installed state (e.g., `not installed — placements: claude:global`), or document that placements are only meaningful for installed skills.

### Verification findings

#### SM-004: Annotation edge cases and same-name collision behavior are untested

- Severity: low
- Confidence: confirmed (test inventory)
- Evidence: `test/sources/search.test.ts:81-114` has one annotation test: one installed result with one placement and one uninstalled result. No tests cover: multiple placements dedupe/sorted labels, placement with missing hostId/scope fallback, uninstalled result with placements present, multiple Library entries with same name, same-name result from different source/owner/repo (SM-001), `updateAvailable` always-false, input non-mutation/returned array shape, CLI human formatting of placements/installed states. Suite green: `npm test` 156/156 pass.
- Affected: verification of rows 2–10; findings SM-001/SM-002/SM-003.
- Impact: regressions in grouping/sorting or CLI output stay invisible; the only covered path is the simple happy case.
- Recommendation: add tests for multiple placements/labels, missing host/scope, uninstalled-with-placements, same-name different-source ambiguity, and CLI human output branches.

## Cross-machine interactions

- Library scan input: `input.libraryEntries` comes from `scanLibrary` (`src/core/scan.ts`) via `src/cli/commands/search.ts:55`; entries carry only name/path/hash/warnings — no provenance/source, which is why name-only matching is the only available key (SM-001).
- Placement discovery input: `input.placements` comes from `scanHostPlacements(hostRootDescriptors({ homeDir: home }))` (`search.ts:56-58`); `DiscoveredSkill` fields kind/hostId/scope/brokenLink are reduced to host:scope labels (SM-005); search CLI passes no project descriptors (`homeDir` only).
- CLI output contract: JSON emits the full `AnnotatedSearchResult` (including placements/updateAvailable), human output (`search.ts:111-116`) renders a subset, hiding placements for uninstalled entries (SM-003).
- Upstream update check coupling: `updateAvailable` is left to guarded update (`src/core/update.ts`) not called from search (SM-002); FR-024 expects the annotation field to represent it.
- Identity coupling: FR-005/FR-006 content-hash identity model (`src/core/hash.ts`, import classification) vs name-only annotation lookup is the core seam behind SM-001.

## Coverage and limitations

- Not verifiable: behavior of real search API payloads (skills.sh response variations) with annotation; annotation is pure and tested synthetically.
- Inferred intent: whether `installed` should mean “same Name exists” vs “same revision/source known” is inferred from FR-005/FR-006/FR-024; code comment documents `updateAvailable: false` as deliberate Phase 4 stance (which conflicts with FR-024 wording).
- Commands not run: `npm run typecheck`, `npm run lint`, format checks — not re-run for this audit (`npm test` ran and is cited).
- Audit date: 2026-12-16 (tree clean at `9d5463a`).
