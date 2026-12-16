---
status: completed
date: 2026-12-16
---

# Canonical tree hashing state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 1 medium · 4 low · 0 info

## Audit scope and method

- Machine(s) audited: canonical tree hashing (`src/core/hash.ts:1-252`) — per-invocation traversal/hash pipeline: root resolution → directory walk with volatile exclusion, symlink classification/containment/cycle checks, warning/volatile accumulation → sorted file collection → CRLF/binary normalization → SHA-256 digest → `TreeHashResult`. Form: derived traversal state machine with exclusion/warning flags; no explicit FSM library.
- Audit unit: canonical tree hashing standalone (user-selected from candidate inventory after asking which unaudited modules remain).
- Boundary — included: `src/core/hash.ts` (`isVolatileDirName:73`, `isVolatileFileName:78`, `normalizeCrlf:101`, `isInside:116`, `walk:125-211`, `hashTree:213-252`), constants `EXCLUDED_DIRS:11-31`, `EXCLUDED_FILES:33-54`, `EXCLUDED_SUFFIXES:56-64`; callers' contract (`src/core/scan.ts`, `src/sources/install.ts`, `src/core/update.ts`, `src/core/forks.ts`, `src/core/identity.ts`) only as consumers.
- Boundary — excluded: scan/install/update/fork/logic machines (previously audited), lock parsing, security scanner, search annotation, budget, manifest/receipts/doctor; referenced as cross-machine links only.
- External dependencies: filesystem tree, symlinks/junctions, file contents; no timers/callbacks.
- Source-of-truth hierarchy used: spec FR-005 (`docs/specs/skills-manager-v1.md:163-168`) and research §3 (`docs/research/host-adapters.md`) > tests > code comments/patterns (`hash.ts:5-9`, _inferred_).
- Evidence commands run: `npm test` → exit 0, **157 tests, 157 pass, 0 fail**, duration_ms 23665.3805. `npm run typecheck` and `npm run lint` were not re-run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/research/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Passes credited: deterministic content hash (files sorted by UTF-8 path byte order, `:228-230`); empty-tree hash deterministic (`:98-99`, `:247`); LF/CRLF normalization for text with test vector (`:101-114`, tests `test/core/hash.test.ts:22-63`); binary-with-NUL not normalized (`:236-237`, test `:65-79`); volatile dirs/files excluded and listed (`ignoredVolatile` sorted at return `:249`) with test `:81-99`; escaping symlink targets excluded via realpath containment (`:148-152`); broken symlink and symlink-loop exclusion with warnings (`:142-147`, `:158-161`); internal symlinked dirs/files followed with ancestor loop guard; `hashTree` read-only (no writes); file size recorded after CRLF normalization.

## Reconstructed state machine

### Canonical tree hashing

```mermaid
stateDiagram-v2
    [*] --> RootResolved: hashTree(root)
    RootResolved --> Rejected: realpath(root) throws (missing / non-dir raw fs error)
    RootResolved --> Walking: walk(root, "", rootReal, ancestors={rootReal})
    Walking --> EntryClassified: dirent
    EntryClassified --> VolatileSkipped: dir/file name volatile / excluded suffix
    EntryClassified --> SymlinkBranch: lstat isSymbolicLink
    EntryClassified --> DirBranch: lstat isDirectory
    EntryClassified --> FileBranch: lstat isFile
    SymlinkBranch --> BrokenLinkWarning: stat fails (any error)
    SymlinkBranch --> EscapeWarning: realpath outside root
    SymlinkBranch --> LoopWarning: dir targetReal in ancestors
    SymlinkBranch --> VolatileSkipped: symlink dir/file name volatile
    SymlinkBranch --> Walking: internal dir symlink recurse
    SymlinkBranch --> FileCollected: internal file symlink
    DirBranch --> VolatileSkipped: EXCLUDED_DIRS name
    DirBranch --> Walking: real dir recurse
    FileBranch --> VolatileSkipped: isExcludedFile name
    FileBranch --> FileCollected: regular file
    Walking --> SortedFiles: walk completes
    SortedFiles --> Hashed: read each file, normalize text CRLF if no NUL, update digest
    Hashed --> [*]: TreeHashResult {hash, files, ignoredVolatile(sorted), warnings(unsorted)}
    Rejected --> [*]
```

| #   | State             | Event                          | Guard                          | Action / side effects                                                                                    | Next state (or rejection) | Evidence               | Certainty          |
| --- | ----------------- | ------------------------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------- | ------------------ |
| 1   | `[*]`             | `hashTree(root)`               | —                              | `realpath(root)` (uncaught; raw fs error if missing/not dir)                                             | `RootResolved`            | `hash.ts:213-214`      | confirmed (SM-004) |
| 2   | `RootResolved`    | start walk                     | —                              | `ancestors = new Set([rootReal])`                                                                        | `Walking`                 | `:218-226`             | confirmed          |
| 3   | `Walking`         | next dirent                    | —                              | build rel path with `/`; `lstat(abs)`                                                                    | `EntryClassified`         | `:134-138`             | confirmed          |
| 4   | `EntryClassified` | symlink                        | `stat(abs)` fails (any error)  | warning `broken link excluded from hash: rel`; skip                                                      | `Walking`                 | `:140-147`             | confirmed (SM-002) |
| 5   | `EntryClassified` | symlink                        | target `realpath` outside root | warning `link escapes skill folder, excluded: rel`; skip                                                 | `Walking`                 | `:148-152`             | confirmed          |
| 6   | `EntryClassified` | symlink to dir                 | volatile link name             | `ignoredVolatile.push(rel)`; skip                                                                        | `Walking`                 | `:153-157`             | confirmed          |
| 7   | `EntryClassified` | symlink to dir                 | `targetReal` in ancestors      | warning `link loop excluded from hash: rel`; skip                                                        | `Walking`                 | `:158-161`             | confirmed          |
| 8   | `EntryClassified` | symlink to dir                 | internal, non-loop             | add targetReal to ancestors; recurse walk(abs, rel)                                                      | `Walking`                 | `:162-172`             | confirmed          |
| 9   | `EntryClassified` | symlink to file                | name excluded file/suffix      | `ignoredVolatile.push(rel)`                                                                              | `Walking`                 | `:173-176`             | confirmed          |
| 10  | `EntryClassified` | symlink to file                | normal file                    | collect `{rel, abs}`                                                                                     | `Walking`                 | `:177-178`             | confirmed          |
| 11  | `EntryClassified` | real dir                       | name in EXCLUDED_DIRS          | `ignoredVolatile.push(rel)`; skip                                                                        | `Walking`                 | `:183-187`             | confirmed          |
| 12  | `EntryClassified` | real dir                       | —                              | `realpath(abs)`; add to ancestors (no contains check); recurse; remove                                   | `Walking`                 | `:188-200`             | confirmed          |
| 13  | `EntryClassified` | real file                      | name excluded file/suffix/`~`  | `ignoredVolatile.push(rel)`                                                                              | `Walking`                 | `:203-208`             | confirmed          |
| 14  | `EntryClassified` | real file                      | normal file                    | collect `{rel, abs}`                                                                                     | `Walking`                 | `:203-208`             | confirmed          |
| 15  | `EntryClassified` | other entry kind (FIFO/socket) | not symlink/dir/file           | silently ignored (no warning)                                                                            | `Walking`                 | `:140-209`             | confirmed          |
| 16  | `Walking`         | walk completes                 | —                              | sort collected by UTF-8 path bytes (warnings/volatile not sorted here; volatile sorted at return `:249`) | `SortedFiles`             | `:228-230`, `:249-250` | confirmed (SM-001) |
| 17  | `SortedFiles`     | hash each file                 | —                              | `readFile(abs)`; normalize CRLF iff no NUL; digest rel/NUL/size/NUL/content; record normalized size      | `Hashed`                  | `:232-244`             | confirmed (SM-003) |
| 18  | `Hashed`          | return                         | collected empty                | return EMPTY_TREE_HASH                                                                                   | `[*]`                     | `:98-99`, `:246-251`   | confirmed          |
| 19  | `Hashed`          | return                         | collected non-empty            | digest hex; files; sorted ignoredVolatile; warnings as accumulated                                       | `[*]`                     | `:246-251`             | confirmed          |

State×event completeness: all entry kinds have a decision (symlinks broken/escaping/volatile/loop/internal dir/internal file; dirs volatile/real; files volatile/regular); special files are silently ignored (row 15). Timer/callback check: N/A — no timers/callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                           |
| ----------------- | -------- | ------------------------------- |
| Structural        | **PASS** | SM-001 low only                 |
| Semantic / safety | **PASS** | SM-002, SM-003, SM-004 low only |
| Verification      | **FAIL** | SM-005 medium                   |

## Findings

### Structural findings

#### SM-001: `warnings` order depends on filesystem `readdir` order

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/hash.ts:134` iterates `readdir(...)` without sorting; warnings pushed at `:145`, `:150`, `:159` in traversal order; `:250` returns `warnings` unsorted, while `:249` sorts `ignoredVolatile`. `test/core/hash.test.ts` never asserts warning order.
- Affected: row 16–19 (`TreeHashResult.warnings`).
- Impact: identical trees can produce differently ordered warning arrays across platforms/filesystems/runs, making warning-based comparisons/tests flaky; the content hash itself is unaffected (files sorted at `:228-230`).
- Recommendation: sort `warnings` deterministically at return (as `ignoredVolatile` already is) or before returning from `walk`; add a test with multiple warnings.

### Semantic / safety findings

#### SM-002: All symlink `stat` failures are reported as “broken link”

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/hash.ts:141-146` catches every error from `stat(abs)` and pushes `broken link excluded from hash: <rel>` then skips. Permission (`EACCES`), loop (`ELOOP`), or I/O errors on a symlink target are misclassified as broken links and silently excluded from identity.
- Affected: row 4 (`EntryClassified → BrokenLinkWarning`).
- Impact: operator diagnostics are wrong for permission/loop errors; excluded content changes the hash (exclusion is fail-safe but lossy) with a message suggesting the link is dead.
- Recommendation: inspect error code: `ENOENT`/`ENOTDIR` → broken-link warning; other errors (`EACCES`, `ELOOP`, I/O) → distinct warning or propagate with cause; add tests for loop/permission behavior where platform allows.

#### SM-003: Containment check precedes `readFile`; symlink target may change (TOCTOU)

- Severity: low
- Confidence: inferred from code ordering (no concurrent reproduction)
- Evidence: `src/core/hash.ts:148-152` validates the symlink target with `realpath` during walk; collection stores `abs` (`:177-178`); hashing later calls `readFile(file.abs)` (`:235`) with no re-validation. A symlink target that changes between walk and read can be followed outside root; regular file changes between walk and read are likewise hashed with no warning.
- Affected: rows 10, 17 (`FileCollected → readFile`).
- Impact: rare race can hash content differing from the validated containment/tree snapshot; local mutation during scan yields a mixed snapshot. No mutation/write side effects.
- Recommendation: read files during walk immediately after containment check, or re-run `realpath` containment immediately before `readFile`, and optionally include a warning if file size/stat changes.

#### SM-004: `hashTree` has no domain validation of the root path

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/hash.ts:214` calls `realpath(root)` with no error handling; missing path surfaces raw `ENOENT`, non-directory root fails later in `readdir` with raw `ENOTDIR` from `:134`. Other scan entry points (e.g. `src/core/scan.ts`) provide explicit messages.
- Affected: row 1 (`RootResolved → Rejected`).
- Impact: callers get raw filesystem errors instead of a consistent hashing-domain error when a skill folder disappears or is a file; observability only.
- Recommendation: validate root existence/directory with clear domain errors (consistent with scan/install) or document the assumption; add a test for missing/non-directory root.

### Verification findings

#### SM-005: Symlink traversal, containment, loop, and warning paths have zero test coverage

- Severity: medium
- Confidence: confirmed (test inventory)
- Evidence: `test/core/hash.test.ts:1-113` has 6 tests: hash vectors, order independence, CRLF/LF, binary no-normalize, volatile exclusion, empty tree. No test uses `symlink` (import list `:2-6` has no `symlink`); none cover broken links, escaping links, internal symlinked dirs/files, symlink loops, volatile symlink names, warnings content/order, non-existent/non-directory root, or special-file skip. Evidence run: `npm test` → 157 pass, 0 fail.
- Affected: verification of rows 1, 4–10, 12, 15–19; especially the security-relevant escaping/loop branches the rest of the system relies on (copy/scan alignment).
- Impact: containment and loop-guard regressions are invisible to the suite; other machines' audits relied on hashTree's symlink contract but no test pins it.
- Recommendation: add symlink tests (junction on Windows as existing tests do) for broken link warning, escaping link exclusion with warning, internal dir/file link inclusion, ancestor loop exclusion, volatile-named link; assert warning text and sortedness; add missing/non-dir root tests.

## Cross-machine interactions

- Consumers: `scanLibrary` (`src/core/scan.ts`), `installSkill`/`importFetchedSkill`/`copyPristine`/`ensureVerifiedSnapshot` (`src/sources/install.ts`), `applyGuardedUpdate`/prepare/dangling checks (`src/core/update.ts`), `adoptUnmanagedAsFork` (`src/core/forks.ts`), `scanHostPlacements` (`src/core/import-plan.ts`), identity grouping (`src/core/identity.ts`), locks/import provenance via hashes.
- Identity contract: `hash` is the repository-wide revision identity; scan/install/update/placement/import all compare `hashTree` results. Warning and exclusion behavior in SM-001..SM-005 propagates to every consumer's `warnings`/provenance.
- Walk alignment: `copyPristine`/`buildFileMap` in install/update mirror this module's volatile/symlink/escaping/cycle rules (previous audits SM-002/install R-004); any change to `hashTree` containment/warning semantics must be mirrored there.
- Volatile list coupling: `isVolatileDirName`/`isVolatileFileName` are imported by security scanner, copy helpers, update builder; `EXCLUDED_FILES` include upstream lock bookkeeping (`skills-lock.json`, `.skill-lock.json`) so lock re-writes do not change identity.
- Journal/staging coupling: content-addressed snapshot directory names are hashes (`snapshotDirForHash` validates SHA-256 hex); hash determinism and empty-tree vector are load-bearing for snapshots/receipts.

## Coverage and limitations

- Not verifiable: concurrent filesystem mutation (SM-003) and permission/loop symlink behavior on the current Windows platform were not runtime-probed; findings are code-inspection based. Real platform readdir ordering was not compared across OSes.
- Inferred intent: volatile exclusion lists and upstream hash framing are documented in code comment/ research; root validation policy is inferred (callers prevalidate but hashTree does not).
- Commands not run: `npm run typecheck`, `npm run lint`, format checks — not re-run for this audit (`npm test` ran and is cited).
- Audit date: 2026-12-16 (HEAD `abaf986`; staged search-annotation fixes present but unrelated).
