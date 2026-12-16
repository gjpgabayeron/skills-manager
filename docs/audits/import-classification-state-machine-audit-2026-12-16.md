---
status: completed
date: 2026-12-16
---

# Import classification state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 5 medium · 4 low · 1 info

## Audit scope and method

- Machine(s) audited: first-run import classification (`src/core/import-plan.ts`) — enum/status-driven classifier over read-only host-root discovery producing one `ImportActionKind` per name (`adopt | already-managed | conflict`).
- Audit unit: import classification only (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/core/import-plan.ts` (`scanHostPlacements`, `buildImportPlan`, `provenanceFor`), CLI caller `src/cli/commands/import.ts`, human formatter `src/cli/format.ts:40-74`, lock readers consumed for provenance (`src/core/locks.ts:164-178`), Library scan input `src/core/scan.ts`.
- Boundary — excluded: guarded update, install/delegated import, placement plan/apply/rollback, doctor classification, lock-file parser internals as a standalone machine, and search/doctor uses of `scanHostPlacements` (cross-machine links only).
- External dependencies: host skill roots (read-only), Library directory scan, upstream lock files; no timers or callbacks.
- Source-of-truth hierarchy used: spec `docs/specs/skills-manager-v1.md` — preview-first import scenario (`:88-95`), FR-003 (`:157-159`), FR-005 (`:163-168`), FR-006 (`:169-171`), FR-017 (`:199-201`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **119 tests / 119 pass / 0 fail**, duration_ms 6837.3098. Lint/typecheck not run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`; git state was clean at `90cbbec`.
- Not searched: `node_modules/`, `dist*`, third-party internals.

Verified passes credited: preview read-only zero-write proofs (`test/core/import-plan.test.ts:105-112`, `test/cli/import.test.ts:61-70`); duplicate same-hash copies collapse to one item (`:75-133`); diverged same-name content → conflict and never merged (`:80-84`, `:122-124`); broken-link placement → conflict (`:162-186`); deterministic sorting (`import-plan.ts:221-230`, `:267`); `--apply` refused until Phase 3 (`import.ts:39-43`).

## Reconstructed state machine

### Import classification

```mermaid
stateDiagram-v2
    [*] --> Discovered: scanHostPlacements / libraryEntries
    Discovered --> BrokenLink: symlink target stat fails / brokenLink=true, hash=null
    Discovered --> Linked: symlink to directory / hashTree + targetPath
    Discovered --> Folder: real directory / hashTree
    Discovered --> Skipped: non-directory or symlink to non-directory
    BrokenLink --> Grouped
    Linked --> Grouped
    Folder --> Grouped
    Grouped --> Conflict: distinct hashes > 1 OR brokenLink present
    Grouped --> AlreadyManaged: single hash ∈ managedHashes
    Grouped --> Adopt: otherwise
    Conflict --> [*]: read-only preview output
    AlreadyManaged --> [*]: read-only preview output
    Adopt --> [*]: read-only preview output
```

| #   | State        | Event                                 | Guard                                                 | Action / side effects                                                            | Next state (or rejection)            | Evidence                                     | Certainty                                    |
| --- | ------------ | ------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------- | -------------------------------------------- |
| 1   | `[*]`        | `scanHostPlacements(descriptors)`     | root exists/readable dir                              | readdir root; lstat children; hashTree per skill dir                             | `Discovered` (or empty)              | `import-plan.ts:81-155`                      | confirmed                                    |
| 2   | `Discovered` | symlink target stat fails             | any stat error                                        | emit `{kind:"linked", hash:null, brokenLink:true}`                               | `BrokenLink`                         | `import-plan.ts:92-109`                      | confirmed                                    |
| 3   | `Discovered` | symlink target non-directory          | target not dir                                        | skip entry                                                                       | `Skipped`                            | `import-plan.ts:110`                         | confirmed                                    |
| 4   | `Discovered` | symlink to directory                  | target is dir                                         | `hashTree(childPath)`, `targetPath=realpath`                                     | `Linked`                             | `import-plan.ts:110-123`                     | confirmed                                    |
| 5   | `Discovered` | real non-directory                    | not dir                                               | skip entry                                                                       | `Skipped`                            | `import-plan.ts:126`                         | confirmed                                    |
| 6   | `Discovered` | real directory                        | is directory                                          | `hashTree(childPath)`                                                            | `Folder`                             | `import-plan.ts:126-137`                     | confirmed                                    |
| 7   | `Grouped`    | library entries                       | —                                                     | add kind `library` locations                                                     | grouped by name                      | `import-plan.ts:193-201`                     | confirmed                                    |
| 8   | `Grouped`    | placement facets                      | —                                                     | add placement locations                                                          | grouped by name                      | `import-plan.ts:202-204`                     | confirmed                                    |
| 9   | `Grouped`    | dedupe locations                      | same path string; prefer library facet                | keep one location per path, sort                                                 | unique locations                     | `import-plan.ts:210-223`                     | confirmed                                    |
| 10  | `Grouped`    | classify                              | `hashes.length>1` or `hasBroken`                      | `action="conflict"`; reason broken-link if `hasBroken` else diverged             | `Conflict`                           | `import-plan.ts:238-242`                     | confirmed                                    |
| 11  | `Grouped`    | classify                              | `hashes.length===1 && managed.has(hash)`              | `action="already-managed"`                                                       | `AlreadyManaged`                     | `import-plan.ts:243-245`                     | confirmed code; unreachable via CLI — SM-001 |
| 12  | `Grouped`    | classify                              | otherwise                                             | `action="adopt"`; reason library vs host-only                                    | `Adopt`                              | `import-plan.ts:246-254`                     | confirmed                                    |
| 13  | `Grouped`    | null-hash location without brokenLink | hashes 0, `hasBroken=false`                           | falls through to adopt with `hash=null`                                          | `Adopt` inconsistent                 | `import-plan.ts:228-253`                     | confirmed code; inferred reach — SM-002      |
| 14  | any item     | provenance lookup                     | `lockEntries.find(entry.name === name)`               | copy source/sourceType/commit/folderHash/kind; `manual=false` else `manual=true` | item provenance                      | `import-plan.ts:157-172`, `:234`             | confirmed                                    |
| 15  | all items    | output                                | —                                                     | sort items by name; compute summary counts                                       | terminal preview                     | `import-plan.ts:267-277`                     | confirmed                                    |
| 16  | CLI path     | `prismctl import`                     | `managedHashes` omitted from input                    | AlreadyManaged guard always false                                                | `Adopt` instead                      | `import.ts:59-63`; grep `src`                | confirmed — SM-001                           |
| 17  | CLI path     | `--project` given                     | project lock never read; only global lock path passed | project provenance lost                                                          | `manual=true` for project-only locks | `import.ts:48-50`; `locks.ts:168-172` unused | confirmed — SM-004                           |

State×event completeness: the decision tree covers scan-produced pairs; the gaps are a missing production input (`managedHashes`), a missing lock source (project lock), and a null-hash/brokenLink invariant hole.

## Layer verdicts

| Layer             | Verdict | Basis                                        |
| ----------------- | ------- | -------------------------------------------- |
| Structural        | FAIL    | SM-001 (medium), SM-002 (low), SM-003 (info) |
| Semantic / safety | FAIL    | SM-004–SM-009; SM-004/005/006 medium         |
| Verification      | FAIL    | SM-010 (medium)                              |

Timer/callback check: N/A — no timers or callbacks exist in this machine.

## Findings

### Structural findings

#### SM-001: `already-managed` classification is unreachable from the CLI

- Severity: medium
- Confidence: confirmed
- Evidence: `src/cli/commands/import.ts:59-63` calls `buildImportPlan({libraryEntries, placements, lockEntries})` and never passes `managedHashes`; grep over `src` finds `managedHashes` only at its definition `import-plan.ts:69` and default `:181`; the production caller is only `import.ts`; tests supply `managedHashes` only at `test/core/import-plan.test.ts:153`.
- Affected: row 11 `Grouped → AlreadyManaged`; CLI row 16
- Impact: Through `prismctl import`, `managed` is always the empty set, so `already-managed` is never produced; every recorded hash previews as `adopt`, inviting duplicate adoption. `StatePaths.statePath` (`state/paths.ts:49,58`) also has no reader, so there is no state source.
- Recommendation: Wire manager-recorded hashes (journal/state) into the CLI `buildImportPlan` call, or remove the unreachable state until it is wired.

#### SM-002: Null-hash placements without `brokenLink` are classified `adopt` with a null hash

- Severity: low
- Confidence: confirmed code; reachability inferred (`scanHostPlacements` sets `brokenLink` with every null hash)
- Evidence: `import-plan.ts:224-230` filters nulls; `:231-233` checks only `brokenLink===true`; `:238-247` classifies `hashes.length===0 && !hasBroken` as `adopt`; `:259` emits `hash: null`; the type comment `:19` says null only for broken links but `brokenLink` is optional at `:29`.
- Affected: rows 10–13; `ImportPlanItem.action=adopt` with `hash=null`
- Impact: Public API callers passing a malformed or absent-hash `DiscoveredSkill` get `adopt` with no hash, displayed as diverged (`format.ts:54`), confusing the preview.
- Recommendation: Treat any null-hash location as conflict/broken (or validate the invariant) rather than accept it as adopt.

#### SM-003: Location dedupe is by path string, not physical target

- Severity: info
- Confidence: confirmed
- Evidence: `import-plan.ts:210-220` dedupes `location.path` strings; linked placements carry `targetPath` (`:25-26`, `:120`) while the Library folder seen via a host link has a different path string; the test fixture is exactly this (`test/core/import-plan.test.ts:70-74`), so the same physical folder appears twice (kind `library` + `linked`).
- Affected: row 9
- Impact: Location lists overstate distinct physical copies; the comment at `:208-209` claims Library-also-seen-as-placement is collapsed, but only literal equality is applied.
- Recommendation: Dedupe by `targetPath ?? path` for links while keeping the Library facet, or document that per-path facets are intentional.

### Semantic / safety findings

#### SM-004: Project lock is never read by import even with `--project`

- Severity: medium
- Confidence: confirmed
- Evidence: `import.ts:48-50` reads only `join(homeDir, ".agents", ".skill-lock.json")` and passes `lock?.entries ?? []` (`:59-63`); `readProjectSkillsLock` (`locks.ts:168-172`) has no caller in `src` (grep); `--project` only affects host root descriptors (`:51-58`); FR-017 (`spec:199-201`) requires reusing both project `skills-lock.json` and the global lock as the pin/provenance layer.
- Affected: rows 14, 17
- Impact: Project-scoped placements with a project lock preview as `manual=true`, losing source/commit/folderHash provenance.
- Recommendation: With `--project`, also read the project's `skills-lock.json` via `readProjectSkillsLock` and merge entries with a defined precedence.

#### SM-005: Provenance is joined by Name only, not revision/hash identity

- Severity: medium
- Confidence: confirmed code; intent inference from FR-005/FR-006
- Evidence: `import-plan.ts:157-172` `provenanceFor` finds the first `lockEntries` entry with `entry.name === name` and never compares `folderHash` with the item hash; it is called at `:234` for every item, including conflict items with multiple hashes; it returns `manual:false` and copies source/commit/folderHash regardless; FR-005 (`spec:163-168`) says Name is a label only, FR-006 (`:169-171`) makes differing hashes distinct revisions.
- Affected: row 14 provenance for conflict/diverged items
- Impact: A same-name diverged copy, or the whole conflict item, is labelled locked with the lock source/commit even when the content hash is not the locked revision; the preview misattributes origin.
- Recommendation: Join lock provenance per revision hash where comparable (`computed-hash`), and leave conflict items/provenance explicitly ambiguous per location rather than using a name-only match.

#### SM-006: Human preview does not present distinct revisions or per-location hashes

- Severity: medium
- Confidence: confirmed; intent from the preview scenario (`spec:88-95`) and FR-006
- Evidence: `format.ts:51-57` emits one row per item with `item.hash===null ? "diverged" : item.hash.slice(0,12)` and `locations=${item.locations.length}`; it never shows `item.hashes` or location path/hash; `buildImportPlan` populates `hashes` and `locations` (`:221-230`, `:256-264`) but only JSON exposes them; the default CLI uses `formatImportHuman` (`import.ts:71-73`); the scenario requires the plan to show duplicate same/different revisions (`spec:88-95`), and FR-006 requires distinct revisions/Forks never merged by Name.
- Affected: output presentation for conflict/multi-location items
- Impact: The default human preview shows `diverged` plus a count; it cannot tell which host path holds which revision/hash, and distinct revisions visually merge into one row.
- Recommendation: Show per-location hashes (or one row per revision) and location paths in the human preview for conflict/multi-location items.

#### SM-007: Broken-link reason masks diverged-content reason when both are present

- Severity: low
- Confidence: confirmed
- Evidence: `import-plan.ts:238-242` chooses the reason solely by `hasBroken`; when `hashes.length>1` and a broken link coexists, only the broken-link reason is reported and the diverged detail is omitted.
- Affected: row 10 conflict reason
- Impact: Under-reports why the conflict exists; classification remains conflict, informational.
- Recommendation: Combine reasons instead of using ternary precedence.

#### SM-008: Any symlink stat failure is classified as a broken link

- Severity: low
- Confidence: confirmed; misclassification of non-ENOENT failures inferred
- Evidence: `import-plan.ts:94-97` catches every error from `stat(childPath)` and emits `brokenLink:true, hash:null`, with no ENOENT/ENOTDIR vs EACCES/IO check.
- Affected: row 2
- Impact: Permission or transient IO failures are reported as broken links instead of an error, and force conflict at `:238`.
- Recommendation: Classify only ENOENT/ENOTDIR as broken; propagate or report others.

#### SM-009: Provenance projection drops lock fields such as `ref`/`sourceUrl`

- Severity: low
- Confidence: confirmed code; spec intent FR-009/FR-017
- Evidence: `ImportProvenance` (`import-plan.ts:34-41`) contains only `source?`, `sourceType?`, `commit?`, `folderHash?`, `folderHashKind?`, `manual`; `provenanceFor` (`:164-170`) copies only those; `UpstreamLockEntry` (`locks.ts:17-37`) also has `sourceUrl`, `ref`, `skillPath`, `via`, `version`, which are discarded; FR-009 (`spec:177-179`) lists source/ref/resolved commit/folder path/content hash, and FR-017 (`spec:199-201`) is the lock provenance layer.
- Affected: row 14
- Impact: The preview omits pinned ref/source URL/skillPath even when the lock records them.
- Recommendation: Extend `ImportProvenance` and `provenanceFor` with `ref`/`sourceUrl`/`skillPath` etc.

### Verification findings

#### SM-010: Tests omit the unreachable state, the project-lock path, and formatter detail

- Severity: medium
- Confidence: confirmed
- Evidence: `test/core/import-plan.test.ts` has 3 tests — mixed preview conflict/locked/manual (`:61-140`), `managedHashes` direct `buildImportPlan` (`:142-160`), broken link alone (`:162-190`); `test/cli/import.test.ts` has 2 tests — JSON preview conflict (`:49-79`) and `--apply` refusal (`:81-110`). None test the CLI passing `managedHashes`/`already-managed` (SM-001), project lock `--project` (SM-004), name-only provenance on conflict (SM-005), human formatter conflict revision detail (SM-006), or null-hash/no-brokenLink input (SM-002). Suite result: `npm test` → 119 pass, 0 fail.
- Affected: verification of rows 10–17
- Impact: The green suite does not exercise the paths where the structural/semantic findings live; regressions stay invisible.
- Recommendation: Add CLI tests for already-managed wiring, project-lock provenance, conflict provenance, and human formatter output; add a unit test for the null-hash non-broken case.

## Cross-machine interactions

- **Lock parser boundary:** import consumes only `readGlobalSkillLock`; `readProjectSkillsLock`/`findLockEntry` (`locks.ts:168-178`) are unused in `src` (SM-004; `provenanceFor` reimplements `findLockEntry` at `import-plan.ts:161`).
- **Library scan boundary:** `scanLibrary` (`scan.ts:39-73`) feeds `libraryEntries`; install-created Library folders appear as kind `library`.
- **Discovery reuse:** `scanHostPlacements` is also consumed by doctor (`core/doctor.ts:206-214`, with its own `dedupePlacements`) and search (`cli/commands/search.ts:55-58`).
- **Placement lifecycle boundary:** import `--apply` explicitly defers to the Phase 3 manifest/plan flow (`import.ts:39-43`), so classification preview-only `adopt` does not execute here.
- **Managed state boundary:** `managedHashes` is the only channel from manager state to import classification; no production code reads state/journals/state.json to supply it (SM-001).

## Coverage and limitations

- Not verifiable: SM-005's intended lock-vs-content matching is inferred from FR-005/FR-006/FR-017 (folderHash kinds include `github-tree-sha`, explicitly not comparable to content hash per `locks.ts:10-12`); no user-supplied spec defines provenance precedence. SM-002 reachability is inferred (public API could violate the null-hash invariant); SM-004 precedence for merging project/global lock is unspecified.
- Inferred intent: provenance precedence and lock-vs-content matching (see above), both code-pattern rung inferences.
- Commands not run: typecheck, lint, format (`npm test` was run and cited).
- Limitations: static inspection only; no live fixture for project lock or managed state was executed because the CLI path never passes them.
- Audit date: 2026-12-16
