---
status: completed
date: 2026-12-16
---

# Library scan inventory state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 1 medium · 3 low · 1 info

## Audit scope and method

- Machine(s) audited: read-only Library inventory scan (`src/core/scan.ts`) — per-invocation derived-state pipeline from a Library root directory to sorted `SkillInventoryEntry[]`. Form: enum/flag-driven derived inventory with warning flags (`missing SKILL.md`) and volatile exclusion; no explicit FSM library exists.
- Audit unit: Library scan inventory standalone (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/core/scan.ts` (`isDirectory:27-33`, `hasSkillFile:35-42`, `scanLibrary:44-80`), entry shape `SkillInventoryEntry:12-22`, staging exclusion regex `STAGING_DIR_NAME:25`; consumers' input contract (`src/cli/commands/scan.ts:23-25`, `status.ts:38`, `search.ts:55`, `import.ts:61`, `src/cli/projection.ts:128`, `src/core/doctor.ts:200`, `src/core/plan.ts`).
- Boundary — excluded: hash/copy walk internals (`src/core/hash.ts` — canonical tree hashing machine), install/update/import/placement/doctor business logic, lock parsing, skill-lock lifecycle, budget, manifest, receipts. Referenced only as cross-machine links.
- External dependencies: filesystem Library root and child folders; symlinks; no timers or callbacks.
- Source-of-truth hierarchy used: code comment `src/core/scan.ts:5-10` and spec identity rule FR-005 (`docs/specs/skills-manager-v1.md:163-168`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **153 tests, 153 pass, 0 fail**, duration_ms 7748.631. `npm run typecheck` and `npm run lint` were not re-run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Passes credited: read-only scan (no writes anywhere in `scan.ts`); missing Library root throws explicit `library not found: <path> — create it or pass --library <path>`; non-directory root throws explicit `library is not a directory`; deterministic name sort (`:78`); content hash via shared `hashTree`; volatile files listed in `ignoredVolatile`; hashTree warnings propagated into entry `warnings`; staging dirs matching `.name.staging-<pid>-<time>` skipped; symlinked Library roots expose resolved `targetPath` (test `test/core/scan.test.ts:51-72`); symlinked skill folders followed via `stat`/`realpath`; `missing SKILL.md` warning emitted for directories without the file (test `:21-42`).

## Reconstructed state machine

### Library scan inventory

```mermaid
stateDiagram-v2
    [*] --> RootUnchecked: scanLibrary(libraryRoot)
    RootUnchecked --> Rejected: stat error (any) / throw "library not found"
    RootUnchecked --> Rejected: root path is not a directory / throw
    RootUnchecked --> EntriesRead: readdir succeeds
    RootUnchecked --> Rejected: readdir throws
    EntriesRead --> ChildDecided: dirent
    ChildDecided --> ChildSkipped: name matches staging pattern
    ChildDecided --> ChildSkipped: isDirectory(child) false or stat error swallowed (SM-002)
    ChildDecided --> Hashing: child directory
    Hashing --> ChildSkipped: hashTree throws / whole scan rejects
    Hashing --> WarningsChecked: hash ok
    WarningsChecked --> EntryBuilt: SKILL.md present, or access error misread as missing (SM-002)
    EntryBuilt --> EntriesRead: next dirent
    EntryBuilt --> Result: all dirents processed / sort by name
    Result --> [*]
    Rejected --> [*]
```

| #   | State             | Event                                                 | Guard                                  | Action / side effects                                                       | Next state (or rejection) | Evidence                 | Certainty          |
| --- | ----------------- | ----------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------- | ------------------------- | ------------------------ | ------------------ |
| 1   | `[*]`             | `scanLibrary(libraryRoot)`                            | —                                      | `stat(libraryRoot).catch(() => undefined)`                                  | `RootUnchecked`           | `src/core/scan.ts:44-48` | confirmed          |
| 2   | `RootUnchecked`   | root stat fails (any error: ENOENT, EACCES, ELOOP, …) | —                                      | throw `library not found: <root> — create it or pass --library <path>`      | `Rejected`                | `:47-52`                 | confirmed (SM-001) |
| 3   | `RootUnchecked`   | root exists, not directory                            | —                                      | throw `library is not a directory: <root>`                                  | `Rejected`                | `:53-55`                 | confirmed          |
| 4   | `RootUnchecked`   | `readdir(libraryRoot, withFileTypes)` succeeds        | —                                      | collect dirents                                                             | `EntriesRead`             | `:57`                    | confirmed          |
| 5   | `RootUnchecked`   | `readdir` throws                                      | —                                      | propagate error                                                             | `Rejected`                | `:57`                    | confirmed          |
| 6   | `EntriesRead`     | next dirent                                           | name matches `^\..+\.staging-\d+-\d+$` | skip                                                                        | `ChildSkipped`            | `:25`, `:60`             | confirmed (SM-003) |
| 7   | `EntriesRead`     | next dirent                                           | `isDirectory(child)` true              | proceed                                                                     | `Hashing`                 | `:61-62`, `:27-33`       | confirmed          |
| 8   | `EntriesRead`     | next dirent                                           | `isDirectory(child)` false             | skip silently (non-dir file, broken symlink, stat error)                    | `ChildSkipped`            | `:62`, `:27-33`          | confirmed (SM-002) |
| 9   | `Hashing`         | `hashTree(childPath)`                                 | succeeds                               | hash, fileCount, ignoredVolatile, warnings from tree                        | `WarningsChecked`         | `:63-64`, `:72-74`       | confirmed          |
| 10  | `Hashing`         | `hashTree` throws                                     | —                                      | propagate error; whole scan aborts                                          | `Rejected`                | `:63`                    | confirmed          |
| 11  | `WarningsChecked` | `access(join(dir,"SKILL.md"))`                        | success                                | no SKILL.md warning                                                         | `EntryBuilt`              | `:35-42`, `:65-67`       | confirmed          |
| 12  | `WarningsChecked` | `access` fails                                        | any error (missing or permission)      | push `missing SKILL.md` warning                                             | `EntryBuilt`              | `:35-42`, `:65-67`       | confirmed (SM-002) |
| 13  | `EntryBuilt`      | build entry                                           | —                                      | `path: childPath`, `targetPath: realpath(childPath).catch(() => childPath)` | `EntriesRead`             | `:68-76`                 | confirmed (SM-004) |
| 14  | `Result`          | all children processed                                | —                                      | sort entries by `name` code-unit order                                      | `[*]`                     | `:78-79`                 | confirmed          |

State×event completeness: all terminal rejection states are explicit; silent drop occurs for non-directory/stat-error children and misclassified access errors (rows 8, 12). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                                  |
| ----------------- | -------- | -------------------------------------- |
| Structural        | **FAIL** | SM-002 medium; SM-001, SM-003 low/info |
| Semantic / safety | **PASS** | SM-004 low only                        |
| Verification      | **PASS** | SM-005 low only                        |

## Findings

### Structural findings

#### SM-001: All root stat failures are collapsed into “library not found”

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/scan.ts:47-52`: `const rootStat = await stat(libraryRoot).catch(() => undefined);` — any `stat` error (`EACCES`, `ELOOP`, `ENOTDIR`, I/O error) becomes the “library not found … create it or pass --library” error.
- Affected: row 2 (`RootUnchecked → Rejected`).
- Impact: permission or invalid-path-component failures are reported as a missing Library, steering operators toward creating a directory at a path that may be inaccessible or malformed; the real cause is discarded.
- Recommendation: distinguish `ENOENT` from other errors as the import/discovery code does; propagate or report non-ENOENT errors with cause (`failed to inspect library root: <path>`).

#### SM-002: Stat/access errors are swallowed as “skip” or “missing SKILL.md”

- Severity: medium
- Confidence: confirmed
- Evidence: `src/core/scan.ts:27-33`: `isDirectory` catches every `stat` error and returns `false`; `:59-62` silently continues for any non-directory child, so broken/looping symlinks and unreadable entries vanish from the inventory with no warning. `:35-42`: `hasSkillFile` catches every `access` error and returns `false`, so `EACCES` on an existing `SKILL.md` is reported as `missing SKILL.md` (`:65-67`). `:71`: `realpath(childPath).catch(() => childPath)` silently degrades `targetPath`. No warnings are emitted for skipped children.
- Affected: rows 8, 12, 13 (`EntriesRead → ChildSkipped`, `WarningsChecked → EntryBuilt`).
- Impact: Library inventory can silently omit skills (or mislabel permission failures as missing files); downstream consumers — `import`, `doctor`, `plan`, `status`, `search` — operate on incomplete inventory with no signal. Non-directory stray files are ignored intentionally but also unobserved.
- Recommendation: classify child `stat` errors: expected non-directory → skip (optionally warning); broken/looping symlink or permission/IO error → throw with cause or surface as a warning; only `ENOENT`-class missing `SKILL.md` produces the `missing SKILL.md` warning, other access errors propagate.

#### SM-003: Staging exclusion relies solely on one filename regex

- Severity: info
- Confidence: confirmed
- Evidence: `src/core/scan.ts:24-25` defines `STAGING_DIR_NAME = /^\..+\.staging-\d+-\d+$/`; `:60` skips matching dirents. Any transient/leftover directory outside that exact shape (older naming, `.staging`, `.tmp`, externally created temp dirs) is hashed and emitted as a skill entry (typically with `missing SKILL.md` warning).
- Affected: rows 6–8 (child filter).
- Impact: representation/maintainability observation: the staging convention is duplicated between writer (`src/sources/install.ts` staging name format) and scanner regex; a format change would leak staging directories into Library scans. No defect in current writers.
- Recommendation: share the staging-name predicate between writer and scanner (single exported helper) and/or skip directories carrying an active `.staging-` marker convention consistently; document the pattern.

### Semantic / safety findings

#### SM-004: realpath failure silently degrades `targetPath` to the non-canonical path

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/scan.ts:71`: `targetPath: await realpath(childPath).catch(() => childPath)` — on error the canonical fallback is the unresolved path, with no warning.
- Affected: row 13 (`EntryBuilt`).
- Impact: cross-root dedupe in import uses `targetPath ?? path` (`src/core/import-plan.ts`); a silent non-canonical fallback can defeat physical-folder dedupe, showing the same physical folder as two locations. Blast radius is rare (realpath usually only fails for disappearing/permission cases).
- Recommendation: propagate realpath errors or record a warning and omit `targetPath` (so the consumer's fallback is explicit), rather than silently storing an unresolved path as canonical target.

### Verification findings

#### SM-005: Error, staging, and edge-child paths are untested

- Severity: low
- Confidence: confirmed (test inventory)
- Evidence: `test/core/scan.test.ts` has 3 tests: inventory/missing-SKILL.md/warnings/volatile (`:21-42`), missing root (`:44-49`), symlinked root `targetPath` (`:51-72`). No tests cover: non-directory root (`library is not a directory`), non-ENOENT root stat error, staging directory skipping (`STAGING_DIR_NAME`), non-directory child skipping, symlinked child folder, broken symlink child, `realpath` failure branch, `hashTree` warning propagation, or `access` permission error classification. Evidence run: `npm test` → 153 pass, 0 fail.
- Affected: verification of rows 2–14; finding paths SM-001/SM-002/SM-003/SM-004.
- Impact: regressions in error classification and staging filtering pass the suite silently; suite green proves only the happy path and root-missing/symlinked-root branches.
- Recommendation: add focused tests for the above branches (platform-permitting; skip permission tests on Windows if needed), especially staging skip and non-directory child behavior.

## Cross-machine interactions

- Consumers: `scanLibrary` feeds `src/cli/commands/scan.ts:23-25`, `status.ts:38`, `search.ts:55`, `import.ts:61`, `src/cli/projection.ts:128`, `src/core/doctor.ts:200`, and `src/core/plan.ts:70,119`; all inherit its entry contract and silent-skip behaviour (SM-002).
- Identity contract: `hashTree` canonical hash and `ignoredVolatile`/`warnings` (`src/core/hash.ts`) define entry identity; scan merely adds folder name, `targetPath`, and `missing SKILL.md`.
- Staging writer coupling: staging dirs are created by install/update snapshot staging (`src/sources/install.ts` `.${name}.staging-<pid>-<time>` and `<hash>.staging-...` under snapshots); scanner skips only Library-root staging names via duplicated regex (SM-003).
- Import dedupe coupling: `targetPath` is consumed by import-plan dedupe key (`location.targetPath ?? location.path`); SM-004's fallback directly weakens that key.
- Doctor/placement coupling: doctor and plan consume `SkillInventoryEntry.hash`/`path`; an omitted skill from SM-002 drops it from those reports too.

## Coverage and limitations

- Not verifiable: runtime behavior with real permission-denied/loop symlinks on the current Windows platform was not probed (no probe script run); error-classification findings are code-inspection confirmed.
- Inferred intent: read-only/no-write invariant and staging-pattern purpose come from code comments (`scan.ts:5-10`, `:24`); no spec FR specifies scan error handling for non-ENOENT stat failures or non-directory Library children.
- Commands not run: `npm run typecheck`, `npm run lint`, format checks — not re-run for this audit (`npm test` ran and is cited).
- Audit date: 2026-12-16 (tree clean at `dae30c5`).
