---
status: completed
date: 2026-12-16
---

# Canonical tree hashing — verification re-audit

> **Overall result: SOUND within audited scope and evidence**
> Closure: 3 closed (SM-001, SM-002, SM-004) · 1 mostly closed (SM-005) · 1 partially closed (SM-003)
> New residuals: 0 critical · 0 high · 0 medium · 3 low · 0 info (R-001…R-003)

## Scope and method

This is a scoped read-only verification re-audit of the canonical tree hashing machine, not a fresh full audit. It evaluates closure of the original findings against remediation commit `97ae8e7` (`fix(hash): harden symlink handling and root validation`) on branch `feat/cli`, clean tree at `97ae8e7`.

- Original audit: [canonical-tree-hashing-state-machine-audit-2026-12-16.md](./canonical-tree-hashing-state-machine-audit-2026-12-16.md) — its finding IDs (SM-001…SM-005) are reused verbatim.
- Machine(s) audited: canonical tree hashing (`src/core/hash.ts:1-290`) — per-invocation traversal/hash pipeline: root validation/resolution → directory walk with volatile exclusion, symlink classification/containment/cycle checks, warning/volatile accumulation → sorted file collection → read-time containment re-check, CRLF/binary normalization, SHA-256 digest → `TreeHashResult`. Form: derived traversal state machine with exclusion/warning flags and throwing rejection states; no explicit FSM library.
- Audit unit: canonical tree hashing standalone, verified against the remediation diff `afc9c48..97ae8e7` (`src/core/hash.ts` +50/-7 lines, `test/core/hash.test.ts` +102/-1 lines). Callers are in scope only as cross-machine links.
- Boundary — included: `src/core/hash.ts` (`errorCode:120-124`, `isInside:116-118`, `walk:131-227`, `hashTree:229-289`), constants `EXCLUDED_DIRS:11-31`, `EXCLUDED_FILES:33-54`, `EXCLUDED_SUFFIXES:56-64`, `normalizeCrlf:101-114`; tests `test/core/hash.test.ts:1-213`; caller refs only for cross-machine links.
- Boundary — excluded: scan/install/update/fork/placement/import/logic machines; lock parsing, security scanner, search annotation, budget, manifest/receipts/doctor.
- External dependencies: filesystem tree, symlinks/junctions, file contents; no timers/callbacks.
- Source-of-truth hierarchy used: spec FR-005 (`docs/specs/skills-manager-v1.md:163-168`) and research §3 (`docs/research/host-adapters.md`) > tests > code comments/patterns (`hash.ts:5-9`, `scan.ts:75-88` root-error pattern; intent not directly specified is labelled _inferred_).
- Evidence commands: orchestrator ran `npm test` on this exact tree immediately before this re-audit: **162 tests, 162 pass, 0 fail, exit 0 (duration_ms 6314.3956)**. No other test/typecheck/lint/build command was run during this re-audit (read/grep/`git show`/`git status`/`git log` only; concurrent runs collide on `dist-test`).
- Searched: `src/`, `test/`, `docs/audits/`, `docs/specs/`, git history/diff `afc9c48..97ae8e7`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

## Closure verdicts

| ID     | Was    | Status                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | low    | **Closed**                   | `warnings: warnings.sort()` at `src/core/hash.ts:288` (parallel to `ignoredVolatile.sort()` `:287`); test `test/core/hash.test.ts:127-148` creates `zeta`/`alpha` escaping links and asserts exact sorted warning array. Residual: mixed-kind warning ordering not directly tested (R-001).                                                                                                                                                                                                                |
| SM-002 | low    | **Closed**                   | `errorCode` helper `hash.ts:120-124`; symlink `stat` catch `:148-159` classifies `ENOENT`/`ENOTDIR` → `broken link excluded from hash: <rel>` (`:152-154`) and other errors → `Error("failed to inspect symlink target: <rel>", { cause })` (`:156-158`); symlink `realpath` failure wrapped as `failed to resolve symlink target` with cause (`:160-164`). Broken-link test `hash.test.ts:169-187`; non-ENOENT throw path untested (R-001), new throw-vs-skip policy noted in R-003.                      |
| SM-003 | low    | **Partially closed** → R-002 | Read-time `realpath(file.abs)` with cause-wrapped domain error `hash.ts:262-266`; containment re-check via `isInside` `:267-272` pushes `link escapes skill folder at read time, excluded: <rel>` and skips before `readFile` `:273`. Residual TOCTOU window between re-check and `readFile` (and between walk containment and recursive `readdir`) remains; regular-file mid-hash changes still unobserved; read-time branch untested (R-001, R-002).                                                     |
| SM-004 | low    | **Closed**                   | Root `stat(root)` catch `hash.ts:230-235`: `ENOENT` → `hash root not found: <root>` with cause, other → `failed to inspect hash root: <root>` with cause; `!rootStat.isDirectory()` → `hash root is not a directory: <root>` `:236-238`; root `realpath` catch → `failed to resolve hash root: <root>` with cause `:239-241`. Test `hash.test.ts:189-199` asserts missing and non-directory messages. Generic stat/realpath failure branches untested (R-001).                                             |
| SM-005 | medium | **Mostly closed** → R-001    | Test count grew from 6 to 11 (`hash.test.ts:1-213`): 5 new tests cover internal symlinked dir + volatile-named dir link (`:109-125`), escaping links with sorted warnings (`:127-148`), symlink loop (`:150-167`), broken link (`:169-187`), missing/non-dir root (`:189-199`). Suite at `97ae8e7`: 162 tests / 162 pass / 0 fail. Uncovered: symlink-to-file inclusion/exclusion, non-ENOENT stat throw, target realpath throw, read-time escape warning, generic root errors, special-file skip (R-001). |

## Reconstructed post-fix state machine

### Canonical tree hashing (post-fix, `97ae8e7`)

```mermaid
stateDiagram-v2
    [*] --> RootValidating: hashTree(root)
    RootValidating --> Rejected: stat ENOENT / stat other error / not dir / root realpath error
    RootValidating --> RootResolved: root is directory; realpath resolved
    RootResolved --> Walking: walk(root, "", rootReal, ancestors={rootReal})
    Walking --> EntryClassified: next dirent; lstat(abs)
    EntryClassified --> SymlinkBranch: lstat isSymbolicLink
    EntryClassified --> DirBranch: lstat isDirectory
    EntryClassified --> FileBranch: lstat isFile
    EntryClassified --> Walking: other entry kind / silently ignored
    SymlinkBranch --> Walking: stat ENOENT or ENOTDIR / broken-link warning, skip
    SymlinkBranch --> Rejected: stat other error / throw with cause
    SymlinkBranch --> Rejected: target realpath error / throw with cause
    SymlinkBranch --> Walking: targetReal outside root / escape warning, skip
    SymlinkBranch --> Walking: dir target EXCLUDED_DIRS name / volatile listed, skip
    SymlinkBranch --> Walking: dir targetReal in ancestors / loop warning, skip
    SymlinkBranch --> Walking: internal dir target / recurse with ancestor guard
    SymlinkBranch --> Walking: file target isExcludedFile / volatile listed, skip
    SymlinkBranch --> Walking: internal file target / collect file
    DirBranch --> Walking: EXCLUDED_DIRS name / volatile listed, skip
    DirBranch --> Walking: real dir / realpath, recurse, ancestor add/del
    FileBranch --> Walking: isExcludedFile name / volatile listed
    FileBranch --> Walking: regular file / collect file
    Walking --> SortedFiles: walk completes
    SortedFiles --> Reading: sort collected by UTF-8 path bytes; hash loop
    Reading --> Rejected: realpath(file.abs) error / throw with cause
    Reading --> Reading: fileReal outside root / read-time escape warning, skip
    Reading --> Reading: inside root / readFile, normalize CRLF iff no NUL, digest, record size
    Reading --> Hashed: loop completes
    Hashed --> [*]: TreeHashResult {hash, files, sorted ignoredVolatile, sorted warnings}
    Rejected --> [*]
```

All transitions are `confirmed` from code; no inferred/uncertain labels are used.

| #   | State             | Event                    | Guard                                  | Action / side effects                                                                                                | Next state (or rejection) | Evidence          | Certainty                                  |
| --- | ----------------- | ------------------------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------- | ------------------------------------------ |
| 1   | `[*]`             | `hashTree(root)`         | `stat(root)` rejects `ENOENT`          | `throw Error("hash root not found: <root>", { cause })`                                                              | `Rejected`                | `hash.ts:230-233` | confirmed (SM-004 closed)                  |
| 2   | `RootValidating`  | `stat(root)`             | rejects, code ≠ `ENOENT`               | `throw Error("failed to inspect hash root: <root>", { cause })`                                                      | `Rejected`                | `hash.ts:234`     | confirmed (SM-004 closed)                  |
| 3   | `RootValidating`  | `stat(root)` ok          | `!rootStat.isDirectory()`              | `throw Error("hash root is not a directory: <root>")`                                                                | `Rejected`                | `hash.ts:236-238` | confirmed (SM-004 closed)                  |
| 4   | `RootValidating`  | `realpath(root)`         | rejects (root is dir)                  | `throw Error("failed to resolve hash root: <root>", { cause })`                                                      | `Rejected`                | `hash.ts:239-241` | confirmed (SM-004 closed)                  |
| 5   | `RootResolved`    | start walk               | —                                      | `ancestors = new Set([rootReal])`; call `walk(root, "", ...)`                                                        | `Walking`                 | `hash.ts:242-253` | confirmed                                  |
| 6   | `Walking`         | next dirent              | —                                      | build `/`-separated `rel`; `lstat(abs)` (unwrapped)                                                                  | `EntryClassified`         | `hash.ts:140-144` | confirmed                                  |
| 7   | `EntryClassified` | symlink                  | `stat(abs)` rejects `ENOENT`/`ENOTDIR` | warning `broken link excluded from hash: <rel>`; skip                                                                | `Walking`                 | `hash.ts:148-155` | confirmed (SM-002 closed; test `:169-187`) |
| 8   | `EntryClassified` | symlink                  | `stat(abs)` rejects other code         | `throw Error("failed to inspect symlink target: <rel>", { cause })`                                                  | `Rejected`                | `hash.ts:156-158` | confirmed (SM-002 closed)                  |
| 9   | `EntryClassified` | symlink                  | `realpath(abs)` rejects                | `throw Error("failed to resolve symlink target: <rel>", { cause })`                                                  | `Rejected`                | `hash.ts:160-164` | confirmed (SM-002 closed)                  |
| 10  | `EntryClassified` | symlink                  | `targetReal` outside root              | warning `link escapes skill folder, excluded: <rel>`; skip                                                           | `Walking`                 | `hash.ts:165-168` | confirmed (test `:127-148`)                |
| 11  | `EntryClassified` | symlink → dir            | name in `EXCLUDED_DIRS`                | `ignoredVolatile.push(rel)`; skip                                                                                    | `Walking`                 | `hash.ts:169-173` | confirmed (test `:109-125`)                |
| 12  | `EntryClassified` | symlink → dir            | `targetReal` in `ancestors`            | warning `link loop excluded from hash: <rel>`; skip                                                                  | `Walking`                 | `hash.ts:174-177` | confirmed (test `:150-167`)                |
| 13  | `EntryClassified` | symlink → dir            | internal, non-loop                     | add `targetReal` to ancestors; recurse `walk(abs, rel)`; remove ancestor                                             | `Walking`                 | `hash.ts:178-188` | confirmed (test `:109-125`)                |
| 14  | `EntryClassified` | symlink → file           | `isExcludedFile(entry.name)`           | `ignoredVolatile.push(rel)`; skip                                                                                    | `Walking`                 | `hash.ts:189-191` | confirmed                                  |
| 15  | `EntryClassified` | symlink → file           | normal file                            | `files.push({ rel, abs })`                                                                                           | `Walking`                 | `hash.ts:192-194` | confirmed                                  |
| 16  | `EntryClassified` | real dir                 | name in `EXCLUDED_DIRS`                | `ignoredVolatile.push(rel)`; skip                                                                                    | `Walking`                 | `hash.ts:200-203` | confirmed                                  |
| 17  | `EntryClassified` | real dir                 | —                                      | `dirReal = realpath(abs)`; add ancestor; recurse; remove ancestor                                                    | `Walking`                 | `hash.ts:204-216` | confirmed                                  |
| 18  | `EntryClassified` | real file                | `isExcludedFile(entry.name)`           | `ignoredVolatile.push(rel)`; skip                                                                                    | `Walking`                 | `hash.ts:219-222` | confirmed (test `:81-99`)                  |
| 19  | `EntryClassified` | real file                | normal file                            | `files.push({ rel, abs })`                                                                                           | `Walking`                 | `hash.ts:223-224` | confirmed                                  |
| 20  | `EntryClassified` | other kind (FIFO/socket) | not symlink/dir/file                   | silently ignored, no warning                                                                                         | `Walking`                 | `hash.ts:146-225` | confirmed                                  |
| 21  | `Walking`         | walk completes           | —                                      | sort collected by UTF-8 path bytes                                                                                   | `SortedFiles`             | `hash.ts:255-257` | confirmed                                  |
| 22  | `SortedFiles`     | each collected file      | `realpath(file.abs)` rejects           | `throw Error("failed to resolve file during hash: <rel>", { cause })`                                                | `Rejected`                | `hash.ts:262-266` | confirmed (SM-003)                         |
| 23  | `Reading`         | each collected file      | `fileReal` outside root                | warning `link escapes skill folder at read time, excluded: <rel>`; skip file                                         | `Reading`                 | `hash.ts:267-272` | confirmed (SM-003)                         |
| 24  | `Reading`         | each collected file      | inside root                            | `readFile(abs)` (unwrapped); normalize CRLF iff no NUL; digest `rel`/NUL/size/NUL/content; push normalized size      | `Reading` / loop end      | `hash.ts:273-281` | confirmed (SM-003)                         |
| 25  | `Hashed`          | return                   | `collected.length === 0`               | return `hash = EMPTY_TREE_HASH`; `files`; sorted `ignoredVolatile`; sorted `warnings`                                | `[*]`                     | `hash.ts:284-289` | confirmed                                  |
| 26  | `Hashed`          | return                   | `collected` non-empty                  | return `digest.digest("hex")` (over read-validated files only); `files`; sorted `ignoredVolatile`; sorted `warnings` | `[*]`                     | `hash.ts:284-289` | confirmed (SM-001 closed)                  |

State×event completeness: every entry kind has a decision (symlink broken / inspection error / containment escape / volatile dir / loop / internal dir / volatile file / internal file; real dir volatile/recursed; real file volatile/collected; other kinds silently ignored row 20). Root validation has four observable rejection outcomes (rows 1–4). Timer/callback check: N/A — no timers or callbacks. Read loop has a domain-error rejection (row 22), a read-time escape skip (row 23), and a normal digest path (row 24); all collected files share the same loop.

## Layer verdicts

| Layer             | Verdict  | Basis                                                                                                                                                                           |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structural        | **PASS** | SM-001 closed (warnings sorted `hash.ts:288`); diagram and table complete and consistent; no new structural residual.                                                           |
| Semantic / safety | **PASS** | SM-002 and SM-004 closed; SM-003 narrowed by read-time containment re-check, residual TOCTOU R-002 (low); cross-walk error-policy divergence R-003 (low).                       |
| Verification      | **PASS** | SM-005 mostly closed; 5 new symlink/root tests (`hash.test.ts:109-199`) plus 6 existing = 11 tests; suite `npm test` 162/162 pass (exit 0); residual coverage gaps R-001 (low). |

Overall rollup: **SOUND within audited scope and evidence** — no critical, high, or medium finding remains or was newly introduced; three low-grade residuals (R-001, R-002, R-003) are recorded below.

## New residual findings

### Verification findings

#### R-001: Residual symlink/error branches remain untested

- Severity: low
- Layer: verification
- Confidence: confirmed (test inventory)
- Evidence: `test/core/hash.test.ts:109-199` adds five tests, but the only symlink helper is `linkDir` (`:101-107`), which creates directory links/junctions (`symlink(..., "junction" | "dir")`); no test creates a symlink-to-file. Untested branches: internal file symlink collection `src/core/hash.ts:192-194`, volatile-named file symlink `:190-191`, non-ENOENT symlink `stat` throw `:156-158`, symlink target `realpath` throw `:160-164`, root non-ENOENT `stat` throw `:234`, root `realpath` throw `:239-241`, read-time file `realpath` throw `:262-266`, read-time escape warning `:267-272`, special-file silent skip `:146-225`, and mixed-kind warning sorting `:288` (test `:127-148` asserts sortedness only for two escaping-link warnings). Evidence command: `npm test` → 162 tests, 162 pass, 0 fail, exit 0 (duration_ms 6314.3956).
- Affected: rows 2, 4, 8, 9, 14, 15, 20, 22, 23, 26.
- Impact: regressions in file-symlink inclusion/exclusion, error propagation with `cause`, read-time escape exclusion, generic root-error messages, or mixed-warning ordering would not be caught by the suite.
- Recommendation: add symlink-to-file tests where the platform allows (conditional skip on unprivileged Windows), assert thrown domain errors/causes for the wrapped failure branches using an injectable or platform-feasible error setup, and add a mixed-warning sortedness assertion.

### Semantic / safety findings

#### R-002: Residual path-based TOCTOU window remains around read-time containment

- Severity: low
- Layer: semantic / safety
- Confidence: inferred — code ordering; no concurrent reproduction attempted
- Evidence: `src/core/hash.ts:262-272` resolves `realpath(file.abs)` and checks containment immediately before `readFile(file.abs)` at `:273`; the check and the read are separate path-based operations, so a symlink retargeted in that window is still followed. Similarly, a directory symlink target can change between walk-time containment `:165-168` and recursive `readdir` `:140`, and a regular file's contents can change between walk `:219-225` and read `:273` without a size/stat-change warning (original SM-003 recommendation's optional warning was not added). `readFile` failures at `:273` surface as raw filesystem errors rather than domain errors. Test `hash.test.ts:127-148` covers only walk-time escaping links, not retargeting.
- Affected: rows 10, 13, 17, 23, 24 (SM-003 residual).
- Impact: a rare race can still include content outside the validated root or hash a mixed tree snapshot; the read-time re-check narrows the window from walk-to-read to realpath-to-read but does not close it.
- Recommendation: eliminate path re-resolution by opening/validating with `O_NOFOLLOW`/file descriptors or reading files inside the walk immediately after containment validation, wrap `readFile` errors in hashing-domain errors, and document the accepted residual window if path-based reads are retained.

#### R-003: Non-ENOENT symlink errors abort `hashTree` while aligned walk helpers skip silently

- Severity: low
- Layer: semantic / safety (cross-machine consistency)
- Confidence: confirmed (code comparison)
- Evidence: `src/core/hash.ts:150-163` now throws domain errors with `cause` for symlink `stat` failures other than `ENOENT`/`ENOTDIR` and for symlink target `realpath` failures. The aligned walk helpers still skip any symlink target inspection failure silently: `copyPristine` in `src/sources/install.ts:204-208` (`stat(srcPath).catch(() => null); if (!target) continue;`) and `buildFileMap` in `src/core/update.ts:88-92` (`stat(full).catch(() => null); if (!target) continue;`). Their comments claim they mirror `hashTree`'s contract (`install.ts:178-183`, `update.ts:65-70`). The new abort policy is intentional per original SM-002 recommendation ("propagate with cause"), but it is a policy divergence from the copy helpers.
- Affected: rows 8, 9; cross-machine `copyPristine` and `buildFileMap` walk alignment.
- Impact: a tree containing a symlink whose target yields `EACCES`/`ELOOP` (or another non-`ENOENT` error) makes `hashTree` reject, propagating through `scanLibrary` (`src/core/scan.ts:96`), `scanHostPlacements` (`src/core/import-plan.ts:136,152`), install/update/forks callers without catch, while copy/update walks silently omit the same link; the hash/copy alignment invariant is not uniform for this error class.
- Recommendation: choose one documented error policy across `hashTree`, `copyPristine`, and `buildFileMap` (either all propagate with cause or all record/list exclusions), or explicitly document the deliberate divergence and mirror error classification in the walk helpers.

## Cross-machine interactions

- Consumers of `hashTree`: `scanLibrary` (`src/core/scan.ts:96`), `plan` (`src/core/plan.ts:102,108`), `placements` (`src/core/placements.ts:38`), `install`/snapshot verification (`src/sources/install.ts:284,294,373,447,475`), `update` (`src/core/update.ts:305-306,530,619`), `forks` (`src/core/forks.ts:63,85`), `import-plan` (`src/core/import-plan.ts:136,152`), doctor/receipts/placement tests via hashes.
- Identity contract: `hash` remains the repository-wide revision identity; sorted `warnings` (`hash.ts:288`) now make warning arrays deterministic across `readdir` orders, benefiting every consumer that surfaces or compares `TreeHashResult.warnings`.
- Root validation pattern: the new domain errors `hash root not found` / `hash root is not a directory` (`hash.ts:230-238`) mirror `scanLibrary`'s existing library-root validation (`src/core/scan.ts:75-88`), giving consistent caller-facing diagnostics; no caller inspects raw `ENOENT`/`ENOTDIR` codes from `hashTree`.
- Error propagation change: non-ENOENT symlink failures (`hash.ts:156-163`) and read-time file `realpath` failures (`:262-266`) now reject `hashTree`; callers such as `scanLibrary` and `scanHostPlacements` do not catch these, so one unreadable/looping symlink target aborts the enclosing scan (see R-003 for walk-helper divergence).
- Walk alignment: `copyPristine` (`install.ts:177-226`) and `buildFileMap` (`update.ts:65-115`) still mirror volatile/symlink/escaping/cycle rules, but not the new non-ENOENT error policy (R-003) or read-time re-check (R-002).
- Volatile list coupling: unchanged — `isVolatileDirName`/`isVolatileFileName` are imported by update/forks/security scanner/copy helpers; `EXCLUDED_FILES` still includes lock bookkeeping so lock rewrites do not change identity.
- Journal/staging coupling: unchanged — content-addressed snapshot directory names depend on hash determinism and empty-tree vector (`hash.ts:98-99,284-286`).

## Coverage and limitations

- Not verifiable: concurrent filesystem mutation (R-002) and permission/loop (`EACCES`/`ELOOP`) symlink behavior plus symlink-to-file creation on win32 were not runtime-probed; findings are code-inspection and test-inventory based. Platform `readdir` ordering was not compared across OSes; sortedness is asserted only for escaping links.
- Inferred intent: root validation message consistency inferred from `scan.ts:75-88` and SM-004 remediation; propagation of non-ENOENT symlink errors inferred from the original SM-002 recommendation ("propagate with cause"); read-time re-check inferred as partial mitigation of SM-003.
- Commands not run: no `npm test`, typecheck, lint, format, or build commands were run during this re-audit (read-only scope and concurrent `dist-test` collision avoidance). The orchestrator's `npm test` on this exact tree immediately prior to spawning: 162 tests, 162 pass, 0 fail, exit 0 (duration_ms 6314.3956). The original audit reported 157 tests at baseline `abaf986`.
- Searched: `src/`, `test/`, `docs/audits/`, `docs/specs/`, `docs/research/` references; git history `afc9c48..97ae8e7`. Not searched: `node_modules/`, `dist/`, `dist-test/`.
- Audit date: 2026-12-16 (baseline commit `97ae8e7`, clean tree at start of re-audit).
