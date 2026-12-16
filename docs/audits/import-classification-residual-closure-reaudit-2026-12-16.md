---
status: completed
date: 2026-12-16
---

# Import classification residual closure re-audit

> **Overall result: SOUND within audited scope and evidence**
> Residual closure: 5 closed · 0 partially closed · 0 open (R-001–R-005) · Original findings: 10 closed (SM-001–SM-010)
> New residuals: 0 critical · 0 high · 0 medium · 3 low · 1 info (R-006–R-009)

Prior audits: [import-classification-state-machine-audit-2026-12-16.md](./import-classification-state-machine-audit-2026-12-16.md) (SM-001–SM-010) and [import-classification-verification-reaudit-2026-12-16.md](./import-classification-verification-reaudit-2026-12-16.md) (R-001–R-005).

## Scope and method

- Machine(s) audited: first-run import classification (`src/core/import-plan.ts`) — enum/status-driven read-only classifier producing one `ImportActionKind` per name (`adopt | already-managed | conflict`). Same unit and boundary as both prior audits.
- Audit unit: residual closure of R-001–R-005 after remediation commit `c6b0d77` (`fix(import): canonicalize dedupe, fold receipts, harden discovery`), plus regression confirmation of SM-001–SM-010 and reconstruction of the post-fix machine.
- Baseline commit: `97ae8e7` on branch `feat/cli`, clean tree (`git status --short` empty; `git rev-parse HEAD` = `97ae8e78e2afdf49131b10e3dbe1f897c7d33400`).
- Boundary — included: `src/core/import-plan.ts`, CLI caller `src/cli/commands/import.ts`, human formatter `src/cli/format.ts`, Library scan input `src/core/scan.ts`, lock readers `src/core/locks.ts`, journal `src/state/journal.ts`, receipt readers `src/core/receipts.ts`, state paths `src/state/paths.ts`.
- Boundary — excluded: guarded update, install/delegated import, placement plan/apply/rollback as a standalone machine, doctor classification, lock parser internals — cross-machine references only.
- External dependencies: read-only host roots, Library directory, global/project lock files, journal, immutable placement receipts.
- Source-of-truth hierarchy used: spec `docs/specs/skills-manager-v1.md` (preview-first scenario `:88-95`, FR-003 `:157-159`, FR-005 `:163-168`, FR-006 `:169-171`, FR-009 `:177-179`, FR-017 `:199-201`) > tests > code patterns (_inferred_).
- Evidence commands: orchestrator ran `npm test` at this exact tree immediately before spawning this audit → exit 0, **162 tests, 162 pass, 0 fail**, duration_ms 6314.3956 (cited, not re-run). Read-only inspection for this audit: `git status --short`, `git rev-parse HEAD`, `git log`, `git show c6b0d77`, `git diff c6b0d77..97ae8e7`. Per constraints, `npm test`, typecheck, lint, and build were not run concurrently.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`. Not searched: `node_modules/`, `dist*`, third-party internals.
- Target path verified absent before creation: `Test-Path docs/audits/import-classification-residual-closure-reaudit-2026-12-16.md` → `False`.

## Closure verdicts

### Residuals R-001–R-005

| ID    | Prior severity | Status     | Closure evidence and tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----- | -------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-001 | info           | **Closed** | `scanLibrary` now attaches `targetPath` from `realpath(childPath)` for every Library entry (`src/core/scan.ts:101-117`); `buildImportPlan` copies `entry.targetPath` onto the library location (`src/core/import-plan.ts:255-266`) and dedupes by `location.targetPath ?? location.path` (`:276-289`). Tests: `test/core/import-plan.test.ts:343-370` (Library `targetPath` folds with linked placement), `test/core/scan.test.ts:98-119` (symlinked Library root exposes resolved `targetPath`), `:78-96` (symlinked Library child). Edge residual R-009 (info).                                         |
| R-002 | low            | **Closed** | CLI folds placement receipts into `managedHashes` (`src/cli/commands/import.ts:100-108`) in addition to journal types `install                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | delegated-import | update | fork-adopt` (`:86-99`); empty `revisionHash` skipped (`:104`). `StatePaths.statePath` (`src/state/paths.ts:58`) still has no writer/reader in `src/`(grep: definition only), so journal + receipts are the only existing managed-state sources. Test:`test/cli/import.test.ts:150-198`(complete receipt →`already-managed`), journal test `:124-148`. New residuals R-006, R-007. |
| R-003 | low            | **Closed** | Action is decided before provenance; any `conflict` item is forced to `{ manual: true }` (`src/core/import-plan.ts:332-335`), and `provenanceFor` still requires exactly one hash (`:212-234`). Test: `test/core/import-plan.test.ts:307-341` (single valid hash + broken location → conflict and `manual: true`, no `source`); existing conflict provenance test `:245-305`.                                                                                                                                                                                                                             |
| R-004 | low            | **Closed** | Root `stat` now throws non-`ENOENT`/`ENOTDIR` errors with cause (`src/core/import-plan.ts:84-92`); child `lstat` throws non-benign errors (`:102-109`); symlink target `stat` throws non-`ENOENT`/`ENOTDIR`/`ELOOP` errors (`:111-121`); `readdir`/`hashTree` errors propagate. `scanLibrary` similarly rejects root `ENOENT` as not-found vs other root errors (`src/core/scan.ts:75-88`), throws on entry `stat`/`SKILL.md` access errors (`:51-69`), and surfaces `realpath` failure as a warning with `targetPath` omitted (`:101-108`). Code-inspected; error branches have no runtime test (R-008). |
| R-005 | low            | **Closed** | Both pre-existing CLI import tests now call the env-isolated `runCli` helper (`test/cli/import.test.ts:27-34`) with a temporary `PRISMCTL_HOME` data directory: `:66-95` (preview/zero-write, `runCli` at `:80-83`) and `:97-122` (`--apply` refusal, `runCli` at `:102-104`); cleanup removes both `home` and `dataDir`. All five tests in the file use `runCli`; grep confirms no bare `execFileAsync` call remains.                                                                                                                                                                                    |

5 closed · 0 partially closed · 0 open.

### Original findings SM-001–SM-010 remain closed

| ID     | Original severity | Status     | Evidence and tests                                                                                                                                                                                                                                                      |
| ------ | ----------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | medium            | **Closed** | CLI passes journal-derived `managedHashes` (`src/cli/commands/import.ts:85-99`, plus receipts `:100-108`); `already-managed` guard `src/core/import-plan.ts:319-321`; CLI tests `test/cli/import.test.ts:124-148`, `:150-198`.                                          |
| SM-002 | low               | **Closed** | Null-hash location forces conflict (`src/core/import-plan.ts:300-302`, `:306-307`, `:315-317`); conflict item emits `hash: null` (`:339-342`); test `test/core/import-plan.test.ts:192-209`.                                                                            |
| SM-003 | info              | **Closed** | Physical dedupe key `targetPath ?? path` (`src/core/import-plan.ts:276-289`) with Library facet preference (`:280-285`); `targetPath` carried from Library entries (`:261-263`; `src/core/scan.ts:101-113`); tests `test/core/import-plan.test.ts:343-370`, `:372-398`. |
| SM-004 | medium            | **Closed** | `--project` reads project lock and merges project entries ahead of global (`src/cli/commands/import.ts:65-76`); test `test/cli/import.test.ts:200-256` (asserts project source/ref/sourceUrl/skillPath/folderHash).                                                     |
| SM-005 | medium            | **Closed** | Revision-aware `lockForRevision` / `provenanceFor` (`src/core/import-plan.ts:190-234`); conflict forced manual (`:332-335`); tests `test/core/import-plan.test.ts:245-305`, `:307-341`.                                                                                 |
| SM-006 | medium            | **Closed** | Human preview prints per-location path, facet, and hash for conflict/multi-location items (`src/cli/format.ts:51-61`, `:76-94`); test `test/cli/import.test.ts:258-279`.                                                                                                |
| SM-007 | low               | **Closed** | Conflict reasons combined with `; ` (`src/core/import-plan.ts:308-318`); test `test/core/import-plan.test.ts:211-243`.                                                                                                                                                  |
| SM-008 | low               | **Closed** | Only `ENOENT`/`ENOTDIR`/`ELOOP` symlink-target failures become `brokenLink`; others throw with cause (`src/core/import-plan.ts:111-134`); broken-link test `test/core/import-plan.test.ts:162-190`.                                                                     |
| SM-009 | low               | **Closed** | Provenance carries `sourceUrl`, `ref`, `skillPath`, `via`, `version` (`src/core/import-plan.ts:34-46`, `:220-233`); tests `test/core/import-plan.test.ts:267-275`, `test/cli/import.test.ts:246-252`.                                                                   |
| SM-010 | medium            | **Closed** | Suite at this tree: `npm test` → 162 pass, 0 fail (orchestrator run, duration_ms 6314.3956); all original findings have direct tests as listed above; residual coverage gap R-008 only.                                                                                 |

10 closed · 0 partially closed · 0 open.

## Reconstructed post-fix state machine

### Import classification

```mermaid
stateDiagram-v2
    [*] --> Discovered: scanHostPlacements / libraryEntries
    Discovered --> BrokenLink: symlink target ENOENT/ENOTDIR/ELOOP
    Discovered --> Linked: symlink dir / hashTree + realpath targetPath
    Discovered --> Folder: real dir / hashTree
    Discovered --> Skipped: non-directory entry
    Discovered --> Rejected: non-benign root/entry/link stat error throws
    BrokenLink --> Grouped
    Linked --> Grouped
    Folder --> Grouped
    Grouped --> Deduped: key targetPath ?? path / prefer Library facet
    Deduped --> Conflict: >1 hash / brokenLink / null hash / reasons combined
    Deduped --> AlreadyManaged: single hash in managedHashes (journal + receipts)
    Deduped --> Adopt: otherwise
    Conflict --> [*]: manual provenance, hash null, per-location detail
    AlreadyManaged --> [*]: revision-aware provenance
    Adopt --> [*]: revision-aware provenance
```

| #   | State        | Event                               | Guard                                                                                             | Action / side effects                                                                                    | Next state (or rejection)            | Evidence                                                 | Certainty |
| --- | ------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------- | --------- |
| 1   | `[*]`        | `scanHostPlacements(descriptors)`   | root `stat`: `ENOENT`/`ENOTDIR` → absent; other `stat` errors throw                               | `readdir` root, `lstat` children, `hashTree` per directory, `realpath` for links                         | `Discovered` (or empty) / `Rejected` | `import-plan.ts:84-99`, `:172-180`                       | confirmed |
| 2   | `Discovered` | symlink target `stat` fails         | code `ENOENT`/`ENOTDIR`/`ELOOP`                                                                   | emit `{kind:"linked", hash:null, brokenLink:true}`                                                       | `BrokenLink`                         | `import-plan.ts:111-134`                                 | confirmed |
| 3   | `Discovered` | symlink target `stat` fails         | any other error (e.g. `EACCES`/IO)                                                                | throw `failed to inspect link <path>` with cause                                                         | `Rejected`                           | `import-plan.ts:116-121`                                 | confirmed |
| 4   | `Discovered` | symlink target is not a directory   | `!targetStat.isDirectory()`                                                                       | skip entry                                                                                               | `Skipped`                            | `import-plan.ts:135`                                     | confirmed |
| 5   | `Discovered` | symlink to directory                | target is directory                                                                               | `hashTree(childPath)`; `targetPath = realpath(childPath) ?? childPath`                                   | `Linked`                             | `import-plan.ts:136-147`                                 | confirmed |
| 6   | `Discovered` | child `lstat` fails (raced removal) | `ENOENT`/`ENOTDIR`                                                                                | skip entry                                                                                               | `Skipped`                            | `import-plan.ts:103-107`                                 | confirmed |
| 7   | `Discovered` | child `lstat` fails                 | any other error                                                                                   | throw `failed to inspect <path>` with cause                                                              | `Rejected`                           | `import-plan.ts:106-109`                                 | confirmed |
| 8   | `Discovered` | real non-directory child            | `!isDirectory()`                                                                                  | skip entry                                                                                               | `Skipped`                            | `import-plan.ts:151`                                     | confirmed |
| 9   | `Discovered` | real directory child                | `isDirectory()`                                                                                   | `hashTree(childPath)`; `kind:"folder"`, no `targetPath`                                                  | `Folder`                             | `import-plan.ts:152-162`                                 | confirmed |
| 10  | `Grouped`    | Library entries (`scanLibrary`)     | staging dir skipped; missing `SKILL.md` / unresolved realpath become warnings                     | add `kind:"library"` location with `targetPath` from `realpath` when resolved; `root = entry.path`       | grouped by name                      | `import-plan.ts:255-266`; `scan.ts:92-118`               | confirmed |
| 11  | `Grouped`    | host placement facets               | —                                                                                                 | add placement locations                                                                                  | grouped by name                      | `import-plan.ts:267-269`                                 | confirmed |
| 12  | `Grouped`    | dedupe locations                    | key `location.targetPath ?? location.path`; on collision prefer `kind:"library"`                  | keep one location per physical key, sort by `path`                                                       | `Deduped` (unique locations)         | `import-plan.ts:276-289`                                 | confirmed |
| 13  | `Deduped`    | classify                            | `hashes.length > 1` OR `brokenLink` OR null hash                                                  | `action="conflict"`; combined reasons for divergence / broken link / null hash; `hash=null`              | `Conflict`                           | `import-plan.ts:290-318`, `:339-342`                     | confirmed |
| 14  | `Deduped`    | classify                            | `hashes.length === 1 && managed.has(hashes[0])`                                                   | `action="already-managed"`                                                                               | `AlreadyManaged`                     | `import-plan.ts:319-321`, `:243`                         | confirmed |
| 15  | `Deduped`    | classify                            | otherwise                                                                                         | `action="adopt"`; reason Library vs host-only                                                            | `Adopt`                              | `import-plan.ts:322-330`                                 | confirmed |
| 16  | CLI path     | managed-hash input                  | journal types `install`/`delegated-import`/`update`/`fork-adopt` with string `hash`; all receipts | add journal hash and every non-empty receipt `entry.revisionHash` to `managedHashes`                     | feeds row 14                         | `import.ts:85-108`; `receipts.ts:319-332`                | confirmed |
| 17  | any item     | provenance lookup                   | `action === "conflict"` → forced manual; else single hash + revision-aware lock match             | conflict `{manual:true}`; else copy lock fields or `{manual:true}`                                       | item provenance                      | `import-plan.ts:190-234`, `:332-335`                     | confirmed |
| 18  | all items    | output                              | —                                                                                                 | sort by name, compute summary counts; human formatter adds per-location rows for conflict/multi-location | terminal preview                     | `import-plan.ts:350-360`; `format.ts:40-97`              | confirmed |
| 19  | CLI path     | `import --apply`                    | flag present                                                                                      | throw `UsageError` (exit 2) deferring to Phase 3                                                         | `Rejected`                           | `import.ts:53-57`; test `test/cli/import.test.ts:97-122` | confirmed |

State×event completeness: every discovery, grouping, dedupe, classification, provenance, and output pair is accounted for. Residual R-007 is an input-preparation failure before the plan exists (malformed receipt throws, no preview state emitted); rows 10/12 encode the R-001 canonicalization with R-009 edge noted below.

## Layer verdicts

| Layer             | Verdict  | Basis                                                             |
| ----------------- | -------- | ----------------------------------------------------------------- |
| Structural        | **PASS** | R-009 is info only; dedupe and reachability checks pass           |
| Semantic / safety | **PASS** | R-006 and R-007 are low-grade receipt-fold robustness edges       |
| Verification      | **PASS** | R-008 is low-grade error-branch coverage gap; suite 162/162 green |

Timer/callback check: N/A — no timers or callbacks in this read-only machine.

## Findings

### Structural findings

#### R-009: Folder placements under a symlinked host root still lack a canonical dedupe key

- Severity: info
- Confidence: confirmed by code inspection; reachability of a symlinked host root inferred
- Evidence: `src/core/import-plan.ts:145` sets `targetPath` only for symlink placements; real-directory children (`:151-162`) emit `kind:"folder"` with no `targetPath`. `scanLibrary` now canonicalizes every Library entry via `realpath` (`src/core/scan.ts:101-113`), and dedupe keys on `location.targetPath ?? location.path` (`src/core/import-plan.ts:278`). When a host root itself is a symlink pointing at the Library (e.g., `.claude/skills` → `.agents/skills`), `lstat` on the child path resolves the parent and reports a real directory, so the placement key is the non-canonical host path while the Library key is the resolved `targetPath`.
- Affected: row 12 location dedupe; duplicate Library/linked-or-folder facet rows.
- Impact: the same physical folder can still appear twice in `locations` in that edge case; content hash is identical so classification converges and only location detail is overstated.
- Recommendation: resolve and set `targetPath` for real-directory placements too (or key all locations by canonical path) and add a test for a symlinked host root pointing into the Library.

### Semantic / safety findings

#### R-006: Receipt hash fold includes rolled-back, non-created, and no-op receipt entries

- Severity: low
- Confidence: confirmed code; intended managed-state semantics inferred from doctor's receipt fold
- Evidence: `src/cli/commands/import.ts:100-108` iterates every receipt from `listReceiptIds` and adds every entry's non-empty `revisionHash` without checking `receipt.status`, `entry.created`, or journal rollback records. Receipts are immutable and rollback is recorded only in the journal (`src/core/receipts.ts:440-452`, comment at `:445-447`); doctor explicitly excludes `created === false` entries and rolled-back receipts/targets from ownership (`src/core/doctor.ts:105-132`, `:124-130`). Test `test/cli/import.test.ts:150-198` covers only a `complete` receipt with a `created: true` entry.
- Affected: row 16 managed-hash input → row 14 `Deduped → AlreadyManaged`.
- Impact: a revision whose only manager record is a rolled-back placement, a failed partial receipt entry that never landed, or a no-op receipt entry previews as `already-managed` instead of `adopt`, potentially hiding a skill that still needs adoption.
- Recommendation: fold receipt hashes only for entries that currently own a placement (mirroring doctor: `entry.created` and not excluded by rollback journal records), or document receipt hashes as adopted-inventory proof independent of placement ownership and cover the rollback case with a test.

#### R-007: Malformed or unvalidated receipt files abort the entire import preview

- Severity: low
- Confidence: confirmed code
- Evidence: `src/cli/commands/import.ts:101-102` calls `listReceiptIds`/`readReceipt` unconditionally before building the plan; `readReceipt` throws on invalid JSON, wrong version, or unexpected envelope/entry shape (`src/core/receipts.ts:282-316`) and validates only `name`/`targetPath`/`created` (`:303-315`), not `revisionHash`. `src/cli/commands/import.ts:104` then dereferences `entry.revisionHash.length`, so a receipt missing a string `revisionHash` throws a `TypeError`. No import test covers a malformed or partial receipt.
- Affected: CLI input preparation before `Discovered`/`Grouped`; command rejects with no preview produced.
- Impact: one corrupt, legacy, or foreign `.json` under the receipts directory makes read-only `prismctl import` fail for all skills instead of degrading or reporting the bad receipt.
- Recommendation: validate `revisionHash` as a string in `readReceipt` (or guard in import) and decide whether a bad receipt should fail closed with a clear error or be skipped with a surfaced warning; add a malformed-receipt test.

### Verification findings

#### R-008: New discovery error-propagation branches have no direct runtime tests

- Severity: low
- Confidence: confirmed by test inspection
- Evidence: R-004 closure rests on `src/core/import-plan.ts:84-92` (root stat), `:102-109` (child `lstat`), `:111-121` (symlink target errors), and `src/core/scan.ts:51-69`, `:75-88` (Library entry/`SKILL.md`/root errors), but no test asserts rejection on non-benign errors (`test/` grep finds no match for `failed to inspect`; existing tests are broken-link `test/core/import-plan.test.ts:162-190`, missing-file/root tests `test/core/scan.test.ts:44-60`, and realpath success tests `:78-119`).
- Affected: rows 1, 3, 6, 7 rejection transitions; scan error branches.
- Impact: a regression back to swallow-on-error would leave the suite green; permission/IO handling remains code-inspected only.
- Recommendation: add focused tests via injected stat/lstat failure or platform-safe permission fixtures (skip where the OS cannot simulate), and assert thrown messages/causes and that discovery does not silently return an empty plan.

## Cross-machine interactions

- **Receipt ownership boundary:** doctor's `latestReceiptEntries` (`src/core/doctor.ts:101-134`) applies rollback journal records and `entry.created` before trusting a receipt; import's new receipt fold (`src/cli/commands/import.ts:100-108`) does not, creating the R-006 divergence between doctor ownership and import managed-hash state.
- **Journal bus:** `install`/`delegated-import`/`update`/`fork-adopt` entries still feed import's managed hashes (`import.ts:87-99`), shared with guarded update; rollback journal entries written at `src/core/receipts.ts:440-452` are consumed by doctor but not by import.
- **Library scan boundary:** `scanLibrary` feeds `libraryEntries` and now supplies `targetPath` plus surfaced warnings (`src/core/scan.ts:101-117`); `scan` CLI renders those warnings (`src/cli/format.ts:32-35`), while import's plan/formatter does not display Library scan warnings (observed, not separately graded beyond R-009/R-008).
- **Discovery reuse:** `scanHostPlacements` is shared with doctor (`src/core/doctor.ts:206-214`, with its own `dedupePlacements` at `:164-170`) and search CLI; import-only stricter error propagation and null-hash conflict handling still diverge from doctor's consumption.
- **Lock readers:** CLI import remains the consumer of both `readGlobalSkillLock` and `readProjectSkillsLock` (`import.ts:62-76`); `findLockEntry` remains unused in `src/` because `lockForRevision` implements revision-aware matching (`import-plan.ts:190-210`).
- **Placement lifecycle boundary:** import still previews only; `--apply` is refused (`import.ts:53-57`) and deferred to the Phase 3 manifest/plan/apply flow.

## Coverage and limitations

- Not verifiable: non-benign permission/IO error propagation (R-004 closure, R-008) has no runtime test; Windows junction and symlink-root behavior relies on existing platform-guarded tests (`test/core/import-plan.test.ts:28-35`, `test/core/scan.test.ts:98-119`). R-006 misclassification consequence is inferred from code and doctor's documented rollback contract, not executed end-to-end.
- Inferred intent: managed-hash semantics for rolled-back/non-created receipts (R-006) inferred from `receipts.ts:445-447` and `doctor.ts:105-132`; `github-tree-sha` name-only attribution for single-revision items remains a documented algorithm limitation.
- Commands not run: this audit ran no tests, typecheck, lint, or build (concurrent-run collision constraint); the suite result is the orchestrator's `npm test` at this tree immediately before spawn → exit 0, 162 tests, 162 pass, 0 fail, duration_ms 6314.3956.
- Evidence method: read-only file reads, grep, `git show c6b0d77`, `git diff`, `git status`, `git log`. No source, test, config, or existing doc was modified; only this audit document was created.
- Audit date: 2026-12-16; tree clean at `97ae8e7` (branch `feat/cli`).
