---
status: completed
date: 2026-12-16
---

# Identity grouping state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 1 medium · 2 low · 1 info

## Audit scope and method

- Machine(s) audited: identity grouping / divergence classifier (`src/core/identity.ts`) — **not a state machine**: a stateless, synchronous derived classifier with no imports, no mutable or persisted state, no events, and no writers (`src/core/identity.ts:1-83`). Its classification outputs (`RevisionGroup`, `NameGroup.diverged`) are recomputed per call (`:33-57`, `:59-76`, `:79-83`); in particular `diverged` is a derived boolean set once at construction (`:72`). The reconstruction below therefore models the per-call decision graph over derived labels, not a runtime lifecycle.
- Audit unit: identity grouping / divergence classifier standalone (user-selected candidate).
- Boundary — included: `src/core/identity.ts` (`IdentifiedSkill:8-12`, `RevisionGroup:14-19`, `NameGroup:21-27`, `compareString:29-31`, `groupByHash:33-57`, `groupByName:59-76`, `findDivergedNames:79-83`) and its unit tests `test/core/identity.test.ts:1-54`.
- Boundary — excluded: import preview classification (`src/core/import-plan.ts`), CLI formatters (`src/cli/format.ts`), doctor placement classification (`src/core/doctor.ts`), canonical tree hashing (`src/core/hash.ts`), and all persistence/placement/lock/update machines — referenced only as dependency surfaces and cross-machine links.
- External dependencies: none at runtime. Inputs are `readonly IdentifiedSkill[]` arrays supplied by callers; hash strings originate upstream from canonical tree hashing (`src/core/hash.ts`) but are treated as opaque strings by this module.
- Source-of-truth hierarchy used: spec `docs/specs/skills-manager-v1.md` — FR-006 (`:169-171`), FR-005 (`:163-168`), duplicate-copy edge case (`:226-228`) > tests (`test/core/identity.test.ts`) > code patterns (`_inferred_` where intent rests on comments/naming only).
- Evidence commands run: orchestrator-run `npm test` at this exact tree (clean `feat/cli`, commit `97ae8e7`) immediately before this audit → exit 0, **162 tests, 162 pass, 0 fail**, duration_ms 6314.3956. This audit ran no tests, typecheck, lint, build, or formatter (read-only; concurrent runs collide on `dist-test`).
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`; `git status --short` (clean), `git log -1` (`97ae8e7`), `git branch` (`feat/cli`).
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals, `.git/` internals, external consumers outside this repository.

Verified passes credited: `groupByHash` buckets by `entry.hash`, sorts names and entries deterministically, and sorts groups by hash (`src/core/identity.ts:36-56`); `groupByName` buckets by `entry.name` and sorts names (`:60-75`); divergence guard `revisions.length > 1` matches FR-006's same-Name/different-hash rule (`:72`, spec `:169-171`); same-hash copies under one name collapse into one revision (`:71-72`, test `:40-45`); `findDivergedNames` keeps only `diverged` groups (`:82`, test `:48-54`); inputs are not mutated (new arrays/groups and copied arrays, `:45-56`, `:69-75`); empty input naturally yields `[]`; no I/O, throws, timers, or side effects exist in the module.

## Reconstructed state machine

### Identity grouping / divergence classifier (stateless derived classification)

Machine record summary — states are per-call derived labels, not stored states: `EmptyOutput`, `HashClassified`, `NameClassified` (transient), `SingleRevisionName`, `DivergedName`, `DivergedFiltered`, `FilteredOut`. Initial state is the supplied `entries` array at any of the three exported functions. Terminal states are all returned outputs (`HashClassified`, `SingleRevisionName`/`DivergedName` inside `NameGroup[]`, `DivergedFiltered`, `EmptyOutput`). Events are function invocations and filter/classification guards, not runtime events. There is no rejection behaviour: all three functions are total over typed inputs, and no persistence or rehydration exists. Certainty log: every row is `confirmed` from code/spec evidence; no inferred or uncertain transition is present.

```mermaid
stateDiagram-v2
    [*] --> EmptyOutput: entries empty / return []
    [*] --> HashClassified: groupByHash(entries) non-empty / bucket by entry.hash
    [*] --> NameClassified: groupByName(entries) non-empty / bucket by entry.name
    NameClassified --> SingleRevisionName: revisions.length == 1 / diverged=false
    NameClassified --> DivergedName: revisions.length > 1 / diverged=true
    DivergedName --> DivergedFiltered: findDivergedNames / keep group
    SingleRevisionName --> FilteredOut: findDivergedNames / exclude group
    HashClassified --> [*]: return sorted RevisionGroup[]
    SingleRevisionName --> [*]: return in NameGroup[]
    DivergedName --> [*]: return in NameGroup[]
    DivergedFiltered --> [*]: return sorted NameGroup[]
    FilteredOut --> [*]: omitted
```

Decision-graph note: edges are pure call/guard outcomes over derived output labels; no runtime state is retained between calls and no inferred/uncertain markings are needed.

| #   | State                   | Event                                                                                             | Guard                                                                        | Action / side effects                                                                                                                                         | Next state (or rejection)                     | Evidence                                                                                                                                                | Certainty                                       |
| --- | ----------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | `[*]`                   | `groupByHash(entries)`, `groupByName(entries)`, or `findDivergedNames(entries)` with `entries=[]` | `entries.length === 0`                                                       | No buckets created; return new empty array                                                                                                                    | `EmptyOutput` → `[*]`                         | `src/core/identity.ts:33-57`, `:59-76`, `:79-83`                                                                                                        | confirmed                                       |
| 2   | `[*]`                   | `groupByHash(entries)` with non-empty entries                                                     | —                                                                            | Append each entry to `Map<hash, IdentifiedSkill[]>`; per hash build `{hash, names: distinct sorted, entries: array copy sorted by path}`; sort groups by hash | `HashClassified` → terminal `RevisionGroup[]` | `src/core/identity.ts:33-57` (`:37-43`, `:49`, `:52`, `:55`)                                                                                            | confirmed (duplicate records retained — SM-003) |
| 3   | `[*]`                   | `groupByName(entries)` with non-empty entries                                                     | —                                                                            | Bucket entries by `entry.name`; per name call `groupByHash(nameEntries)` and build `{name, revisions, diverged: revisions.length > 1}`; sort groups by name   | `NameClassified`                              | `src/core/identity.ts:59-76` (`:60-68`, `:71-72`, `:74`)                                                                                                | confirmed (nested `names` singleton — SM-002)   |
| 4   | `NameClassified`        | classify a name group                                                                             | `revisions.length === 1` (exactly one distinct content hash under the name)  | Set `diverged=false`; same-name same-hash copies remain one `RevisionGroup` listing all paths                                                                 | `SingleRevisionName`                          | `src/core/identity.ts:71-72`; spec `docs/specs/skills-manager-v1.md:226-228`                                                                            | confirmed                                       |
| 5   | `NameClassified`        | classify a name group                                                                             | `revisions.length > 1` (at least two distinct content hashes under the name) | Set `diverged=true`; each hash remains a distinct `RevisionGroup`, never merged by name                                                                       | `DivergedName`                                | `src/core/identity.ts:71-72`; FR-006 `docs/specs/skills-manager-v1.md:169-171`                                                                          | confirmed                                       |
| 6   | `DivergedName`          | `findDivergedNames(entries)`                                                                      | `group.diverged === true`                                                    | Filter keeps the `NameGroup`; result inherits `groupByName` sort                                                                                              | `DivergedFiltered` → terminal `NameGroup[]`   | `src/core/identity.ts:79-83` (`:82`)                                                                                                                    | confirmed                                       |
| 7   | `SingleRevisionName`    | `findDivergedNames(entries)`                                                                      | `group.diverged === false`                                                   | Deliberate filter exclusion; no error or log                                                                                                                  | `FilteredOut` (omitted from result)           | `src/core/identity.ts:79-83` (`:82`)                                                                                                                    | confirmed                                       |
| 8   | Any output state        | Return to caller                                                                                  | —                                                                            | Newly allocated arrays/groups; input array not mutated; entry object references are shared                                                                    | `[*]`                                         | `src/core/identity.ts:45-56`, `:69-75`, `:82`                                                                                                           | confirmed                                       |
| 9   | Production entry points | `prismctl` scan/import/doctor/search paths                                                        | No `src/` importer exists                                                    | No runtime transition into this classifier; FR-006 divergence classification is reimplemented separately in `src/core/import-plan.ts:242-318`                 | Unreachable from production                   | grep `src/` for `identity.js` → 0 matches; only importer `test/core/identity.test.ts:8`; progress doc `docs/specs/skills-manager-v1-plan.md:83`, `:277` | confirmed (SM-001)                              |

State×event completeness: the classifier is total — every typed input yields a grouping/filter output, with empty input and non-diverged filter results as explicit no-op/empty cases; there are no invalid-event rejection semantics. Timer/callback check: N/A — no timers, callbacks, async paths, or persistence.

## Layer verdicts

| Layer             | Verdict  | Basis                                                                                                                          |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Structural        | **FAIL** | SM-001 (medium): classifier entry points unreachable from production; all isolated rows reachable via exported functions/tests |
| Semantic / safety | **PASS** | SM-002 (low), SM-003 (info) only; guards match FR-006 and functions are pure/total                                             |
| Verification      | **PASS** | SM-004 (low) only; orchestrator test run 162/162 pass cited                                                                    |

## Findings

### Structural findings

#### SM-001: Identity classifier has no production entry point

- Severity: medium
- Confidence: confirmed
- Evidence: `src/core/identity.ts:33-83` exports only `groupByHash`, `groupByName`, and `findDivergedNames`; grep for `identity.js` across `src/` returns 0 matches, and the only importer in the repository is `test/core/identity.test.ts:3-8` (calls at `:19`, `:31`, `:49`). FR-006 requires the system to present same-name/different-hash folders as distinct revisions or Forks (`docs/specs/skills-manager-v1.md:169-171`); the production import path implements parallel by-name grouping and distinct-hash classification at `src/core/import-plan.ts:244-253`, `:290-296`, `:306-318`, formatted at `src/cli/format.ts:40-97` without importing identity. Progress notes state `src/core/identity.ts` presents diverged same-name folders (`docs/specs/skills-manager-v1-plan.md:83`, `:277`).
- Affected: rows 1-8 (all classification paths) and row 9 (production entry); all three exported functions
- Impact: no runtime caller consumes the audited classifier, so its outputs never reach users and fixes in this module have no product effect. FR-006 behavior is governed by a second implementation in `import-plan.ts` whose conflict rule also incorporates broken-link/null-hash conditions (`import-plan.ts:297-318`); the two sources of truth can drift. This is an unreachable duplicate classifier, not total absence of conflict presentation.
- Recommendation: Choose one owner for identity/divergence grouping — wire `groupByName`/`findDivergedNames` (or shared revision-grouping helpers) into the import/search/doctor presentation paths, or deprecate/remove the module and point tests at the canonical classifier; update the plan notes to match.

### Semantic / safety findings

#### SM-002: Nested `RevisionGroup.names` omits aliases promised by the interface

- Severity: low
- Confidence: confirmed (code); impact basis inferred from the interface comment and `groupByHash` behavior
- Evidence: `src/core/identity.ts:14-19` declares `RevisionGroup.names` as "Distinct names this exact content appears under" (`:16`). `groupByName` buckets entries by a single `entry.name` (`:60-68`) and then calls `groupByHash(nameEntries)` on that single-name subset (`:71`), so `groupByHash`'s distinct-names computation (`:49`) always yields `[name]` for nested revisions. Standalone `groupByHash(entries)` returns `["alpha","beta"]` for hash `h1` in the fixture (`test/core/identity.test.ts:10-12`, `:24-27`), while `groupByName(entries)` cannot report the `beta` alias on the nested alpha revision.
- Affected: rows 3-5; nested `NameGroup.revisions[].names`
- Impact: a consumer reading `NameGroup.revisions[].names` to discover other labels for the same revision gets only the owning name and misses cross-name duplicate copies that `groupByHash` reports; the field's meaning differs depending on which function produced the `RevisionGroup`.
- Recommendation: Either document that nested `names` is the owning name only (or omit/rename the field on nested revisions), or populate nested revisions with global name aliases from a full `groupByHash` pass.

#### SM-003: Identical input records are retained without deduplication in revision groups

- Severity: info
- Confidence: confirmed code behavior; impact inferred (no production caller and no duplicate-record test; edge-case intent at `docs/specs/skills-manager-v1.md:226-228` says copies deduplicate by hash)
- Evidence: `src/core/identity.ts:37-43` appends every `entry` to its `byHash` bucket, including repeated `(name, hash, path)` records; `:49` deduplicates only names via `Set`; `:52` copies and sorts `groupEntries` without filtering duplicate paths; `:11` makes `path` the only location key. The fixture uses unique paths only (`test/core/identity.test.ts:10-16`).
- Affected: row 2 and nested revisions in row 3; `RevisionGroup.entries`
- Impact: if a caller supplies the same folder observation twice (for example overlapping host facets), `entries.length` overstates distinct copies and downstream listings duplicate the path. No runtime caller exists today (SM-001), so no current defect is evidenced.
- Recommendation: Deduplicate entries by `(name, hash, path)` inside `groupByHash`, or explicitly document that callers must pass deduplicated observations; add a duplicate-record test.

### Verification findings

#### SM-004: Tests cover only one five-entry fixture and omit edge branches

- Severity: low
- Confidence: confirmed
- Evidence: `test/core/identity.test.ts:18-54` has three tests over one fixture (`:10-16`): hash grouping across names/paths (`:18-28`, asserts hash order, `h1` names, and entry count), divergence flag true for alpha and false for gamma (`:30-46`, asserts alpha revision hashes and gamma entry count), and diverged filter returns `["alpha"]` (`:48-54`). Untested: empty input returning `[]` for all three functions; `findDivergedNames` returning `[]` when nothing diverges; path ordering of `RevisionGroup.entries` (only counts asserted at `:27`, `:45`); duplicate identical entries (SM-003); nested `NameGroup.revisions[].names` singleton behavior (SM-002); beta's revision contents; ordering of `names`. No test binds identity outputs to a production FR-006 presentation path (SM-001). Orchestrator-run evidence at clean commit `97ae8e7`: `npm test` → exit 0, **162 tests, 162 pass, 0 fail**, duration_ms 6314.3956.
- Affected: verification of rows 1-9 and all classification branches
- Impact: regressions in the untested branches would not be caught; the green suite does not show the module is consumed in production. Low because the core classification branches are covered and no correctness defect is evidenced in them.
- Recommendation: Add unit tests for empty input, non-diverged filter result `[]`, explicit path sort order, duplicate records, and nested revision names; add an integration test proving the chosen production path (SM-001) uses the canonical classifier.

## Cross-machine interactions

- **Import classification (`src/core/import-plan.ts`)**: implements FR-006 grouping/divergence inline (`:244-253` by-name map, `:290-296` distinct sorted hashes, `:306-318` conflict selection) and never calls `src/core/identity.ts`; CLI output consumes only `ImportPlan` (`src/cli/format.ts:40-97`). Its conflict rule also triggers on broken links and null hashes (`import-plan.ts:297-302`, `:306-318`), so semantics differ from `diverged = revisions.length > 1`; this is the principal drift risk (SM-001).
- **Canonical tree hashing (`src/core/hash.ts`)**: upstream producer of hash strings; identity treats hashes as opaque strings with no validation or normalization (out of scope; no shared state or events).
- **Doctor placement classification (`src/core/doctor.ts:287`, `:341`)**: separate `diverged-copy` finding kind over managed placements; no shared fields, events, or persistence with identity grouping.
- **Documentation surface**: progress notes claim identity grouping presents diverged same-name folders (`docs/specs/skills-manager-v1-plan.md:83`, `:277`) while no production path calls it (SM-001).
- No emitted/consumed events, timers, queues, webhooks, or operators exist; no persistence is shared.

## Coverage and limitations

- Not verifiable: production integration behavior of this classifier cannot be observed because no production entry point imports it (row 9, SM-001); this is evidenced by grep and confirmed as a finding rather than an access gap. Persistence/rehydration, concurrency/atomicity, timers/callbacks, partial failure/compensation, invalid-event rejection, and transition observability checks are N/A: `src/core/identity.ts:1-83` has zero imports, zero I/O, no persisted state, and no runtime transitions to log.
- Inferred intent: FR-006 (`docs/specs/skills-manager-v1.md:169-171`) and FR-005 (`:163-168`) as spec-level intent, plus the duplicate-copy edge case (`:226-228`) as basis for copy deduplication expectations; SM-002 and SM-003 impact reasoning relies on interface comment (`src/core/identity.ts:16`) and edge-case prose, not a caller contract. All reconstructed transition rows are `confirmed`; no inferred/uncertain labels appear in the diagram.
- Commands not run: `npm test` was not re-run by this audit (orchestrator result cited verbatim from the same clean tree); `npm run typecheck`, `npm run lint`, `npm run build`, and formatting checks were not run due to the read-only instruction and concurrent `dist-test` collision constraint.
- Audit date: 2026-12-16
