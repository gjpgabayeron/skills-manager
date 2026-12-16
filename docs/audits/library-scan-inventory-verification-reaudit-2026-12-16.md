---
status: completed
date: 2026-12-16
---

# Library scan inventory verification re-audit

> **Overall result: SOUND within audited scope and evidence**
> Original findings: 4 closed · 1 partially closed · 0 open (SM-001, SM-002, SM-003, SM-004, SM-005)
> New residuals: 0 critical · 0 high · 0 medium · 2 low · 2 info

## Scope and method

- Audit type: residual closure re-audit of the read-only Library inventory scan state machine, not a fresh full audit.
- Original audit: [`./library-scan-inventory-state-machine-audit-2026-12-16.md`](./library-scan-inventory-state-machine-audit-2026-12-16.md) — baseline tree was `dae30c5`.
- Milestone commits: remediation `9d5463a` (`fix(scan): surface entry errors and share staging naming`); verification baseline `97ae8e7` (`fix(hash): harden symlink handling and root validation`) on branch `feat/cli`, clean tree (`git status --short` empty).
- Machine(s) audited: read-only Library inventory scan (`src/core/scan.ts`) — per-invocation derived-state pipeline from a Library root directory to sorted `SkillInventoryEntry[]`. Form: enum/flag-driven derived inventory with warning flags (`missing SKILL.md`, `target path unresolved`) and volatile exclusion; no explicit FSM library exists.
- Audit unit: Library scan inventory standalone, with shared staging-helper usage in `src/sources/install.ts` and scan callers treated as cross-machine links.
- Boundary — included: `src/core/scan.ts:1-121` (`libraryStagingName:32-38`, `isStagingDirName:41-43`, `errorCode:45-49`, `isDirectoryOrThrow:51-59`, `hasSkillFile:61-70`, `scanLibrary:72-121`), entry shape `SkillInventoryEntry:12-22`, staging predicate `STAGING_DIR_NAME:29`; consumers' input contract (`src/cli/commands/scan.ts:23-25`, `src/cli/commands/status.ts:38`, `src/cli/commands/search.ts:95`, `src/cli/commands/import.ts:61`, `src/cli/projection.ts:128`, `src/core/doctor.ts:200`, `src/core/plan.ts`).
- Boundary — excluded: hash/copy walk internals (`src/core/hash.ts` — canonical tree hashing machine, changed separately in `97ae8e7`), install/update/import/placement/doctor business logic, lock parsing, skill-lock lifecycle, budget, manifest, receipts. Referenced only as cross-machine links.
- External dependencies: filesystem Library root and child folders; symlinks; no timers or callbacks.
- Source-of-truth hierarchy used: code comment `src/core/scan.ts:5-10,24-28` and spec identity rule FR-005 (`docs/specs/skills-manager-v1.md:163-168`) > tests > code patterns (_inferred_).
- Evidence commands: `npm test` was run by the orchestrator at this exact tree immediately before this re-audit → exit 0, **162 tests, 162 pass, 0 fail**, duration_ms 6314.3956. Local read-only evidence: file reads plus `git status --short`, `git log --oneline -5`, `git show 9d5463a`, `git show 97ae8e7 --stat`, `git diff 9d5463a..HEAD -- src/core/scan.ts src/sources/install.ts test/core/scan.test.ts src/core/hash.ts`, and `git grep`.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Passes credited post-fix: read-only scan (no writes anywhere in `scan.ts`); missing Library root (`ENOENT`) throws explicit `library not found: <path> — create it or pass --library <path>` with cause; non-ENOENT root stat errors throw `failed to inspect library root: <root>` with cause; non-directory root throws explicit `library is not a directory`; deterministic name sort (`:119`); content hash via shared `hashTree`; volatile files listed in `ignoredVolatile`; `hashTree` warnings propagated into entry `warnings`; staging dirs matching `.name.staging-<pid>-<time>` skipped via shared `isStagingDirName`; child stat errors throw `failed to inspect library entry: <path>` with cause instead of silent skip; `missing SKILL.md` only for `ENOENT`/`ENOTDIR`, other access errors throw with cause; `realpath` failure pushes `target path unresolved: ...` warning and omits `targetPath` instead of silently storing the unresolved path; symlinked Library roots and symlinked skill folders expose resolved `targetPath` (`test/core/scan.test.ts:78-119`); missing `SKILL.md` warning emitted (`test/core/scan.test.ts:21-42`); non-directory and staging children skipped (`test/core/scan.test.ts:62-76`).

## Closure verdicts

| ID     | Original severity | Verdict              | Post-fix evidence and test evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------ | ----------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | low               | **Closed**           | `src/core/scan.ts:75-85` now branches on `errorCode(error) === "ENOENT"`: ENOENT keeps `library not found`, all other root stat errors throw `failed to inspect library root` with `cause`. Missing-root behavior is tested at `test/core/scan.test.ts:44-49`; the new non-ENOENT classification branch has no dedicated test (tracked in R-003).                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| SM-002 | medium            | **Closed**           | `src/core/scan.ts:51-59` throws `failed to inspect library entry` with cause on any child `stat` error (broken/looping links, permission/IO errors) instead of silently skipping; `src/core/scan.ts:61-70` treats only `ENOENT`/`ENOTDIR` as missing `SKILL.md` and throws `failed to inspect SKILL.md` with cause for other access errors; `src/core/scan.ts:101-108` no longer swallows `realpath` failure. Non-directory children are still skipped silently at `:95`, which matches the original recommendation's "expected non-directory → skip (optionally warning)" and is recorded as residual observation R-002. Tests cover non-directory child and staging skip (`test/core/scan.test.ts:62-76`) and symlinked child inclusion (`:78-96`); the new throw paths are untested (R-003). |
| SM-003 | info              | **Closed**           | `src/core/scan.ts:29-43` exports `libraryStagingName(name, pid, timestamp)` and `isStagingDirName(name)` together as the single naming/predicate contract; `src/sources/install.ts:21,367-370` now builds Library staging names with `libraryStagingName`; the scanner filters via `isStagingDirName` at `src/core/scan.ts:93`. Staging skip is tested at `test/core/scan.test.ts:62-76` (hardcoded valid staging name). Residual: install-side stale-staging cleanup still parses `<pid>-<time>` separately (R-004).                                                                                                                                                                                                                                                                           |
| SM-004 | low               | **Closed**           | `src/core/scan.ts:101-108` catches `realpath` failure and pushes `target path unresolved: <message>` into entry `warnings`; `:112` spreads `targetPath` only when defined, so consumers explicitly fall back to `location.targetPath ?? location.path` (e.g. `src/core/doctor.ts:170`, `src/core/import-plan.ts:278`). The warning/omission branch has no test (tracked in R-003).                                                                                                                                                                                                                                                                                                                                                                                                              |
| SM-005 | low               | **Partially closed** | `test/core/scan.test.ts` grew from 3 to 6 tests (`:21-119`): added non-directory root (`:51-60`), staging and non-directory child skip (`:62-76`), and symlinked child folder with resolved `targetPath` (`:78-96`). Still untested: non-ENOENT root stat error, child stat error rejection (broken symlink / permission), non-ENOENT `SKILL.md` access error, `realpath` failure warning/omission, `hashTree` warning propagation into entry warnings, and direct `libraryStagingName`/`isStagingDirName` round-trip. Evidence run: orchestrator `npm test` → 162 pass, 0 fail, exit 0, duration_ms 6314.3956. Tracked in R-003.                                                                                                                                                               |

## Reconstructed post-fix state machine

### Library scan inventory

```mermaid
stateDiagram-v2
    [*] --> RootUnchecked: scanLibrary(libraryRoot)
    RootUnchecked --> Rejected: stat ENOENT / throw "library not found" with cause
    RootUnchecked --> Rejected: stat non-ENOENT / throw "failed to inspect library root" with cause
    RootUnchecked --> Rejected: root is not a directory / throw
    RootUnchecked --> EntriesRead: readdir succeeds
    RootUnchecked --> Rejected: readdir throws
    EntriesRead --> ChildSkipped: name matches isStagingDirName
    ChildSkipped --> EntriesRead: next dirent
    EntriesRead --> ChildSkipped: !isDirectoryOrThrow / silent skip (R-002)
    EntriesRead --> Rejected: child stat error / throw "failed to inspect library entry" with cause (R-001)
    EntriesRead --> Hashing: child is directory
    Hashing --> Rejected: hashTree throws
    Hashing --> WarningsChecked: hash ok
    WarningsChecked --> TargetChecked: SKILL.md exists
    WarningsChecked --> TargetChecked: access ENOENT/ENOTDIR / push "missing SKILL.md"
    WarningsChecked --> Rejected: access other error / throw "failed to inspect SKILL.md" with cause
    TargetChecked --> EntryBuilt: realpath ok
    TargetChecked --> EntryBuilt: realpath fails / push "target path unresolved" warning, omit targetPath
    EntryBuilt --> EntriesRead: next dirent
    EntriesRead --> Result: loop exhausted / sort entries by name
    Result --> [*]
    Rejected --> [*]
```

| #   | State             | Event                                          | Guard                                      | Action / side effects                                                               | Next state (or rejection) | Evidence                 | Certainty         |
| --- | ----------------- | ---------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------- | ------------------------ | ----------------- |
| 1   | `[*]`             | `scanLibrary(libraryRoot)`                     | —                                          | `stat(libraryRoot)` with catch classifier                                           | `RootUnchecked`           | `src/core/scan.ts:72-75` | confirmed         |
| 2   | `RootUnchecked`   | root `stat` fails                              | error code `ENOENT`                        | throw `library not found: <root> — create it or pass --library <path>` with `cause` | `Rejected`                | `:75-81`                 | confirmed         |
| 3   | `RootUnchecked`   | root `stat` fails                              | error code not `ENOENT`                    | throw `failed to inspect library root: <root>` with `cause`                         | `Rejected`                | `:82-84`                 | confirmed         |
| 4   | `RootUnchecked`   | root stat succeeds                             | `!rootStat.isDirectory()`                  | throw `library is not a directory: <root>`                                          | `Rejected`                | `:86-88`                 | confirmed         |
| 5   | `RootUnchecked`   | `readdir(libraryRoot, withFileTypes)` succeeds | —                                          | collect dirents                                                                     | `EntriesRead`             | `:90`                    | confirmed         |
| 6   | `RootUnchecked`   | `readdir` throws                               | —                                          | propagate error                                                                     | `Rejected`                | `:90`                    | confirmed         |
| 7   | `EntriesRead`     | next dirent                                    | `isStagingDirName(dirent.name)` true       | skip                                                                                | `ChildSkipped`            | `:41-43,93`              | confirmed         |
| 8   | `EntriesRead`     | next dirent                                    | child `stat` succeeds and `!isDirectory()` | skip silently (non-directory stray file)                                            | `ChildSkipped`            | `:51-53,95`              | confirmed (R-002) |
| 9   | `EntriesRead`     | next dirent                                    | child `stat` throws                        | throw `failed to inspect library entry: <path>` with `cause`; whole scan aborts     | `Rejected`                | `:51-59,95`              | confirmed (R-001) |
| 10  | `EntriesRead`     | next dirent                                    | child `stat` succeeds and `isDirectory()`  | proceed to hash                                                                     | `Hashing`                 | `:51-53,95-96`           | confirmed         |
| 11  | `ChildSkipped`    | next dirent                                    | —                                          | continue loop                                                                       | `EntriesRead`             | `:93,95`                 | confirmed         |
| 12  | `Hashing`         | `hashTree(childPath)`                          | succeeds                                   | hash, files, ignoredVolatile, warnings from tree                                    | `WarningsChecked`         | `:96-97`                 | confirmed         |
| 13  | `Hashing`         | `hashTree` throws                              | —                                          | propagate error; whole scan aborts                                                  | `Rejected`                | `:96`                    | confirmed         |
| 14  | `WarningsChecked` | `access(join(dir,"SKILL.md"))`                 | succeeds                                   | no `missing SKILL.md` warning                                                       | `TargetChecked`           | `:61-64,98`              | confirmed         |
| 15  | `WarningsChecked` | `access` fails                                 | error code `ENOENT` or `ENOTDIR`           | push `missing SKILL.md` warning                                                     | `TargetChecked`           | `:65-67,98-100`          | confirmed         |
| 16  | `WarningsChecked` | `access` fails                                 | any other error code                       | throw `failed to inspect SKILL.md in <dir>` with `cause`; whole scan aborts         | `Rejected`                | `:66-69,98`              | confirmed         |
| 17  | `TargetChecked`   | `realpath(childPath)`                          | succeeds                                   | set `targetPath` to resolved path                                                   | `EntryBuilt`              | `:101-103,112`           | confirmed         |
| 18  | `TargetChecked`   | `realpath(childPath)`                          | fails                                      | push `target path unresolved: <message>` warning; omit `targetPath` key             | `EntryBuilt`              | `:104-108,112`           | confirmed         |
| 19  | `EntryBuilt`      | build entry                                    | —                                          | push `{ name, path, targetPath?, hash, fileCount, ignoredVolatile, warnings }`      | `EntriesRead`             | `:109-117`               | confirmed         |
| 20  | `EntriesRead`     | loop exhausted                                 | all dirents processed                      | sort entries by `name` code-unit order                                              | `Result`                  | `:119`                   | confirmed         |
| 21  | `Result`          | return entries                                 | —                                          | return sorted inventory                                                             | `[*]`                     | `:120`                   | confirmed         |

State×event completeness: all terminal rejection states are explicit; only remaining silent drop is non-directory Library children (row 8, intentional stray-file skip observed in R-002). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                                                              |
| ----------------- | -------- | ------------------------------------------------------------------ |
| Structural        | **PASS** | R-002, R-004 info only; prior medium SM-002 closed                 |
| Semantic / safety | **PASS** | R-001 low only; prior SM-001, SM-004 closed                        |
| Verification      | **PASS** | R-003 low only; prior SM-005 partially closed, suite green 162/162 |

## New residual findings

### Structural findings

#### R-002: Non-directory Library children remain silently skipped

- Severity: info
- Confidence: confirmed (behaviour); intentional skip inferred from original audit and one-entry-per-skill-folder comment (`src/core/scan.ts:5-10`)
- Evidence: `src/core/scan.ts:51-53,95`: `isDirectoryOrThrow` returns `false` for regular files and `scanLibrary` executes `continue` with no warning or log; test `test/core/scan.test.ts:62-76` asserts `stray.txt` is omitted with no warning assertion.
- Affected: row 8 (`EntriesRead → ChildSkipped` non-directory child); residual of SM-002's observability note.
- Impact: stray non-directory entries in the Library root (including accidentally misplaced files) are invisible to operators; no correctness impact on inventory entries because only directories can be skills.
- Recommendation: keep the deliberate skip but optionally record a non-fatal warning or debug log, or document in the scan comment that non-directory children are intentionally ignored.

#### R-004: Stale-staging cleanup still encodes the staging suffix separately from the shared builder

- Severity: info
- Confidence: confirmed
- Evidence: `src/sources/install.ts:241-250` (`STAGING_SUFFIX = /^(\d+)-\d+$/`, `stagingPid`), `:279` and `:450` (`cleanupStaleStaging` prefixes `${expectedHash}.staging-` and `.${name}.staging-`), `:291` (snapshot staging name built with an inline template literal), while Library staging creation now uses `libraryStagingName` at `:369`; tests `test/sources/install.test.ts:400-406` and `test/state/skill-lock.test.ts:171-180` hardcode `.staging-<pid>-<time>` names.
- Affected: cross-machine staging-name contract shared between scanner (`isStagingDirName`) and install cleanup/snapshot writer; no transition row inside the scan machine.
- Impact: if `libraryStagingName`'s format changes, scanner and new staging writes stay coupled, but `stagingPid`/`cleanupStaleStaging` and snapshot staging would stop recognizing existing or newly written names, leaking stale staging directories; representation maintainability observation only, no current defect because all writers currently emit the parsed `<pid>-<time>` shape.
- Recommendation: export a shared staging suffix parser/builder alongside `libraryStagingName` (or derive cleanup matching from the same format constants) so writer, scanner, and cleanup cannot drift.

### Semantic / safety findings

#### R-001: A single uninspectable Library child aborts the entire inventory

- Severity: low
- Confidence: confirmed (behaviour); per-child error-handling intent inferred — no spec FR prescribes it
- Evidence: `src/core/scan.ts:51-59` wraps any child `stat` error (`ENOENT` on broken symlink, `ELOOP`, `EACCES`, IO error) in `failed to inspect library entry`; `:95` lets it propagate out of `scanLibrary`, so rows 8–9 now reject the whole scan instead of returning entries for healthy siblings. No test covers this rejection (R-003).
- Affected: row 9 (`EntriesRead → Rejected` child stat error).
- Impact: one broken symlink or unreadable entry in the Library root makes every consumer fail — `scan`, `status`, `search`, `import`, `doctor`, and `plan` all await `scanLibrary` (`src/cli/commands/scan.ts:23-25`, `status.ts:38`, `search.ts:95`, `import.ts:61`, `src/cli/projection.ts:128`, `src/core/doctor.ts:200`, `src/core/plan.ts`). The failure is explicit and recoverable by fixing/removing the offending entry, and strictly better than the prior silent omission, but availability of the entire inventory is coupled to the worst child.
- Recommendation: classify child stat failures per entry (e.g. surface an entry-level warning or structured error while scanning remaining children) or document that Library scans fail fast and require operators to repair the reported entry.

### Verification findings

#### R-003: New error and edge branches remain untested

- Severity: low
- Confidence: confirmed (test inventory)
- Evidence: `test/core/scan.test.ts:21-119` has 6 tests covering inventory/missing-SKILL.md/warnings/volatile, missing root, non-directory root, staging/non-directory child skip, symlinked child, and symlinked root. Untested branches in post-fix code: non-ENOENT root `stat` error (`src/core/scan.ts:82-84`), child `stat` throw / broken symlink or permission entry (`:51-59,95`), non-ENOENT `SKILL.md` `access` error (`:66-69`), `realpath` failure warning and `targetPath` omission (`:101-108,112`), `hashTree` warning propagation into entry `warnings` (`:97`; hash tests cover broken links at `test/core/hash.test.ts:169-186` but no scan-level assertion), and direct `libraryStagingName`/`isStagingDirName` consistency (staging test hardcodes `.alpha.staging-123-456` at `test/core/scan.test.ts:66`). Evidence run: orchestrator `npm test` → 162 pass, 0 fail, exit 0, duration_ms 6314.3956.
- Affected: verification of rows 2–3, 9, 16, 18, and warning propagation in row 12/19; residual of SM-005.
- Impact: regressions in the newly added error classification and warning paths can slip past a green suite; the suite proves happy paths, root missing/non-directory, staging/non-directory skip, and symlink targets only.
- Recommendation: add focused tests for the non-ENOENT root/child/access error messages (platform-permitting; skip permission cases where Windows cannot simulate them), a broken-symlink child rejection, a `realpath` failure warning path if it can be induced, warning propagation from `hashTree`, and a `libraryStagingName`/`isStagingDirName` round-trip assertion.

## Cross-machine interactions

- Consumers: `scanLibrary` feeds `src/cli/commands/scan.ts:23-25`, `status.ts:38`, `search.ts:95`, `import.ts:61`, `src/cli/projection.ts:128`, `src/core/doctor.ts:200`, and `src/core/plan.ts`; all inherit the new fail-fast rejection on child stat or non-ENOENT `SKILL.md` access errors (R-001).
- Identity contract: `hashTree` canonical hash and `ignoredVolatile`/`warnings` (`src/core/hash.ts`) define entry identity; scan adds folder name, optional `targetPath`, `missing SKILL.md`, and `target path unresolved` warnings. `hash.ts` was separately hardened in `97ae8e7` (root validation, symlink error classification, sorted warnings); scan's error classification now aligns with `hash.ts:120-124` style and copies sorted warnings at `src/core/scan.ts:97`.
- Staging writer coupling: Library staging dirs are created by `copyLibraryStaged` via imported `libraryStagingName` (`src/sources/install.ts:21,367-370`) and skipped by the scanner via `isStagingDirName` (`src/core/scan.ts:93`); snapshot staging under state directories uses a different inline name (`src/sources/install.ts:291`) and cleanup parsing remains separate (R-004).
- Import dedupe coupling: `targetPath` is consumed by import-plan dedupe key (`location.targetPath ?? location.path`, `src/core/import-plan.ts:278`); SM-004's fix now omits `targetPath` with a warning on `realpath` failure, making that fallback explicit rather than silently storing an unresolved canonical path. Note `src/core/import-plan.ts:145` still has its own `realpath(childPath).catch(() => childPath)` for a separate source-location path, outside this machine's boundary.
- Doctor/placement coupling: doctor and plan consume `SkillInventoryEntry.hash`/`path`/`targetPath ?? path` (`src/core/doctor.ts:170,254`); scan warnings are carried into entries for downstream surfacing.

## Coverage and limitations

- Not verifiable: runtime behavior with real permission-denied entries, broken/looping symlinks at the Library root on the current Windows platform was not probed (no probe script run); error-classification and fail-fast behavior are confirmed by code inspection and the untested branches are listed in R-003.
- Inferred intent: read-only/no-write invariant, staging-pattern purpose, and per-child vs whole-scan error handling come from code comments (`src/core/scan.ts:5-10,24-28`) and the original audit's inference; no spec FR specifies scan error handling for non-ENOENT stat/access failures, non-directory Library children, or broken-symlink Library children.
- Commands not run: `npm test` was not re-run during this re-audit (orchestrator result cited immediately above); `npm run typecheck`, `npm run lint`, format checks, and builds were not run per re-audit constraints.
- Preservation check: original IDs SM-001…SM-005, post-fix diagram/table, and residual IDs R-001…R-004 are present in this document; closure counts: 4 closed, 1 partially closed, 0 open; new residuals: 2 low (R-001, R-003), 2 info (R-002, R-004).
- Audit date: 2026-12-16 (tree clean at `97ae8e7` on `feat/cli`).
