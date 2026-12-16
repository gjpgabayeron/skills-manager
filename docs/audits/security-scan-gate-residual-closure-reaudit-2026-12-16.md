---
status: completed
date: 2026-12-16
---

# Security scan gate residual closure re-audit

> **Overall result: SOUND within audited scope and evidence**
> (original audit: UNSOUND; prior verification re-audit: SOUND with residuals R-001–R-004)
> Closure: 13 of 13 prior items closed — SM-001…SM-009: 9/9 closed; R-001…R-004: 4/4 closed
> Findings: 0 critical · 0 high · 0 medium · 3 low · 0 info (new residuals R-005…R-007)

- Prior audit: [security-scan-gate-state-machine-audit-2026-12-16.md](./security-scan-gate-state-machine-audit-2026-12-16.md) — original finding IDs SM-001…SM-009 are reused here.
- Prior verification re-audit: [security-scan-gate-verification-reaudit-2026-12-16.md](./security-scan-gate-verification-reaudit-2026-12-16.md) — residual IDs R-001…R-004 are reused here.
- Baseline: branch `feat/cli`, clean tree at commit `97ae8e7`; remediation commit under evaluation `11eca63` (`fix(security): surface skipped scans and record intent flags`). Later commit `9d5463a` touched `src/sources/install.ts` only to share staging naming; it did not change the security gate or scanner fields.

## Scope and method

- Machine(s) audited: Security scan gate — `SecurityScanResult` (`src/core/security-flags.ts:39-55`) produced by `scanSkillFolder` (`src/core/security-flags.ts:325-352`) and consumed through `requiresAcknowledgement` (`:359-361`) at install, delegated-import, update, and CLI formatting surfaces.
- Audit unit: the residual-closure re-audit of the security scan gate against `11eca63` (re-verification, not a fresh full audit).
- Boundary — included: `src/core/security-flags.ts`; gate callsites and journaling in `src/sources/install.ts:623-677`, `src/sources/delegated.ts:58-91`, `src/core/update.ts:304,500-520,522-532,555-573,610-613`; CLI summary formatting `src/cli/format.ts:139-181` and its callers `src/cli/commands/{install,importDelegated,update}.ts:76,64,105`; gate/scanner tests.
- Boundary — excluded: install/delegated/update lifecycle machines, placement lifecycle, import classification, locks, budget, and hash/copy implementations — referenced only as cross-machine contracts.
- External dependencies: the scanned filesystem tree and operator `--acknowledge-risk` input; no timers or callbacks.
- Source-of-truth hierarchy used: spec FR-020 (`docs/specs/skills-manager-v1.md:208-211`) > plan T021 (`docs/specs/skills-manager-v1-plan.md:113`) > tests > code patterns (`inferred`).
- Evidence commands: `npm test` at commit `97ae8e7` (run by the orchestrator immediately before this re-audit) → **162 tests, 162 pass, 0 fail, exit 0 (duration_ms 6314.3956)**. This re-audit ran read-only inspection only (`read`, `grep`, `git show`/`status`/`log`/`grep`/`rev-parse`); `npm test`, `tsc`, `eslint`, and builds were not re-run here because concurrent runs collide on `dist-test`.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.
- Probes: none run this re-audit; no target code, tests, config, or existing docs were modified.

## Closure verdicts

| ID                                                        | Prior severity | Verdict    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------- | -------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 missing/unreadable root classified incomplete      | low            | **Closed** | Root `stat` failure and non-directory rejected explicitly in `src/core/security-flags.ts:328-333`; test `test/core/security-flags.test.ts:205-210`.                                                                                                                                                                                                                                                                                                                                                                           |
| SM-002 unused `walk` root parameter                       | info           | **Closed** | `walk(rootReal, ...)` uses the root for containment checks at `src/core/security-flags.ts:243-250`, `:288`, `:314`, `:340`; `isInsideRoot` `:90-92`.                                                                                                                                                                                                                                                                                                                                                                          |
| SM-003 dynamic command >200 chars bypass                  | high           | **Closed** | Unbounded ``DYNAMIC_COMMAND = /!`([^`\n]+)`/g`` at `src/core/security-flags.ts:82` (only display detail sliced at `:120`); test `test/core/security-flags.test.ts:94-106`.                                                                                                                                                                                                                                                                                                                                                    |
| SM-004 benign assets/symlink dirs force acknowledgement   | medium         | **Closed** | Binary/oversize files skipped without marking incomplete and counted at `src/core/security-flags.ts:229-239`; internal symlink dirs followed with cycle guard `:292-297`; escaping links skipped `:287-291`; tests `test/core/security-flags.test.ts:108-146`, `:148-169`.                                                                                                                                                                                                                                                    |
| SM-005 escaping symlinked files scanned                   | low            | **Closed** | Symlink `realpath` + `isInsideRoot` containment before file/dir handling at `src/core/security-flags.ts:287-301`; test `test/core/security-flags.test.ts:148-169`.                                                                                                                                                                                                                                                                                                                                                            |
| SM-006 per-file URL cap                                   | low            | **Closed** | Cap removed; all distinct URLs added through `addFlag` at `src/core/security-flags.ts:155-170`; test `test/core/security-flags.test.ts:171-189`.                                                                                                                                                                                                                                                                                                                                                                              |
| SM-007 max-flags enforced only between entries            | low            | **Closed** | `addFlag` enforces `MAX_FLAGS` and sets `complete=false` at `src/core/security-flags.ts:94-105`; walk/callsite guards `:210-219`, `:251-254`, `:264-267`; final `complete` `:349`; test `test/core/security-flags.test.ts:191-203`.                                                                                                                                                                                                                                                                                           |
| SM-008 scanner edge states untested                       | medium         | **Closed** | 10 scanner tests in `test/core/security-flags.test.ts:16-210` cover long dynamic command, oversize/binary, internal/escaping symlinks, URL count, cap, missing root; gate tests remain in `test/sources/install.test.ts:103-137`, `:206-240`, `:437-505`, `test/core/update.test.ts:182-217`, `:502-531`, `test/cli/sources.test.ts:106-151`. Remaining new-formatter/broken-link test gaps are tracked separately as R-006.                                                                                                  |
| SM-009 accepted scans lack security/ack journal state     | low            | **Closed** | Accepted entries record `flagCounts`/`highRisk`/`scanComplete`/`acknowledgedRisk` at `src/sources/install.ts:666-669`, `src/sources/delegated.ts:84-87`, `src/core/update.ts:610-613`; update intent `:569-572`; refusals `install.ts:630-631`, `delegated.ts:64-65`, `update.ts:509-510`; tests `test/sources/install.test.ts:128-133`, `:231-236`, `test/core/update.test.ts:208-213`, `:358-361`. Missing `skipped` fields in journals tracked as R-005.                                                                   |
| R-001 oversized/binary skips surfaced                     | low            | **Closed** | `ScanSkipCounts` `src/core/security-flags.ts:28-37`, `SecurityScanResult.skipped` `:49-54`, increments `:232-239`, returned `:350`; formatter `formatSkippedSummary` `src/cli/format.ts:139-152` appended in both summary branches `:154-181`; CLI callers `src/cli/commands/install.ts:76`, `importDelegated.ts:64`, `update.ts:105`; tests `test/core/security-flags.test.ts:28-33`, `:122-123`.                                                                                                                            |
| R-002 broken/escaping symlink observability               | low            | **Closed** | Broken links increment `skipped.brokenLinks` at `src/core/security-flags.ts:282-286`; escaping links increment `skipped.escapingLinks` at `:287-291`; returned `:350`; formatter labels `broken-links=`/`escaping-links=` at `src/cli/format.ts:145-150`; test `test/core/security-flags.test.ts:165`. Broken-link test gap and counter-conflation tracked as R-006/R-007.                                                                                                                                                    |
| R-003 incomplete-scan gate untested for install/delegated | low            | **Closed** | `test/sources/install.test.ts:437-505` uses a 250-flag fixture (`highRisk=false`, `complete=false`) and asserts install refusal `/could not be fully scanned/` with zero Library/snapshot writes and `install-refused` `scanComplete=false`, then acceptance only with `acknowledgeRisk: true` and journal `acknowledgedRisk=true`; repeats refusal/acceptance assertions for delegated import (`delegated-import` journal); update incomplete gate remains covered at `test/core/update.test.ts:502-531`.                    |
| R-004 `update-started` intent lacks security record       | info           | **Closed** | Write-ahead intent now records `flagCounts`, `highRisk`, `scanComplete`, `acknowledgedRisk` at `src/core/update.ts:569-572` (added by `11eca63`), before deletions/copies; asserted at `test/core/update.test.ts:358-361`. A no-op reapply still returns before journaling at `src/core/update.ts:524-532`, which the prior recommendation allowed as designed for no-op; the test asserts the second apply adds no duplicate `update-started`/`update` entry (`:367-385`). Non-clean intent-field test gap tracked as R-006. |

## Reconstructed post-fix state machine

### Security scan gate (post-fix)

```mermaid
stateDiagram-v2
    [*] --> Scanning: scanSkillFolder(dir) / stat + realpath root
    Scanning --> Rejected: root stat fails or not a directory
    Scanning --> Scanning: walk entry / lstat + containment + volatile filter
    Scanning --> Scanning: binary/oversize file / skipped.binary|oversize += 1, complete unchanged
    Scanning --> Scanning: broken/escaping symlink / skipped.brokenLinks|escapingLinks += 1
    Scanning --> Incomplete: unreadable entry, dir realpath failure, or flag cap
    Scanning --> Complete: walk finished, state.complete and flags < MAX_FLAGS
    Complete --> HighRisk: any flag severity high
    Complete --> Clean: no high flags
    Incomplete --> IncompleteHighRisk: any flag severity high
    Incomplete --> Clean: no high flags
    HighRisk --> AcknowledgementRequired: requiresAcknowledgement = true
    IncompleteHighRisk --> AcknowledgementRequired
    Clean --> AcknowledgementRequired: complete = false
    Clean --> NotRequired: complete = true
    AcknowledgementRequired --> Refused: gate callsite and not acknowledgeRisk / refusal journal + throw
    AcknowledgementRequired --> Accepted: acknowledgeRisk = true
    NotRequired --> Accepted: gate passes
    NotRequired --> Reported: update check only / format summary incl. skipped
    AcknowledgementRequired --> Reported: update check only / format summary incl. skipped
    Accepted --> [*]: journal four security fields + update-started intent
    Refused --> [*]: refusal journal flags + scanComplete (no skipped)
    Reported --> [*]
    Rejected --> [*]
```

| #   | State                                     | Event                                                   | Guard                                        | Action / side effects                                                                                                                                                                 | Next state (or rejection)                 | Evidence                                                                                                                                                                | Certainty                          |
| --- | ----------------------------------------- | ------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | `[*]`                                     | `scanSkillFolder(dir)`                                  | —                                            | `stat(dir)`, `isDirectory`, `realpath(dir)`, initialize `complete=true` and zeroed `skipped`                                                                                          | `Scanning`                                | `src/core/security-flags.ts:325-340`                                                                                                                                    | confirmed                          |
| 2   | `Scanning`                                | root stat fails                                         | any `stat` error                             | throw `failed to inspect scan root: <dir>` with cause                                                                                                                                 | `Rejected`                                | `:328-330`                                                                                                                                                              | confirmed                          |
| 3   | `Scanning`                                | root not a directory                                    | —                                            | throw `scan root is not a directory: <dir>`                                                                                                                                           | `Rejected`                                | `:331-333`                                                                                                                                                              | confirmed                          |
| 4   | `Scanning`                                | entry walk                                              | flags < cap, readable                        | lstat; volatile skip; symlink containment; internal symlink dirs followed with cycle guard                                                                                            | `Scanning`                                | `:243-323`                                                                                                                                                              | confirmed                          |
| 5   | `Scanning`                                | unreadable dir/lstat/readFile or dir `realpath` failure | error or cap                                 | set `complete=false`; continue/return                                                                                                                                                 | `Incomplete`                              | `:256-261`, `:271-276`, `:225-228`, `:307-311`                                                                                                                          | confirmed                          |
| 6   | `Scanning`                                | oversized file (>2 MB)                                  | read succeeds                                | `skipped.oversize += 1`; `complete` unchanged                                                                                                                                         | `Scanning` / `Complete`                   | `:232-235`                                                                                                                                                              | confirmed                          |
| 7   | `Scanning`                                | binary/NUL file                                         | read succeeds and contains NUL               | `skipped.binary += 1`; `complete` unchanged                                                                                                                                           | `Scanning` / `Complete`                   | `:236-239`                                                                                                                                                              | confirmed                          |
| 8   | `Scanning`                                | broken symlink                                          | target `stat` fails                          | `skipped.brokenLinks += 1`; skip silently otherwise                                                                                                                                   | `Scanning`                                | `:278-286`                                                                                                                                                              | confirmed                          |
| 9   | `Scanning`                                | escaping or unresolvable symlink                        | `realpath` fails or target outside root      | `skipped.escapingLinks += 1`; skip                                                                                                                                                    | `Scanning`                                | `:287-291`                                                                                                                                                              | confirmed (count conflation R-007) |
| 10  | `Scanning`                                | text file scanned                                       | not volatile, not binary/oversize            | `scanText` flags via `addFlag`; hitting `MAX_FLAGS` sets `complete=false`                                                                                                             | `Scanning` / `Complete` / `Incomplete`    | `:107-189`, `:94-105`, `:240`, `:210-219`                                                                                                                               | confirmed                          |
| 11  | `Scanning`                                | compute result                                          | walk returns                                 | `highRisk = flags.some(high)`, `counts`, `complete = state.complete && flags.length < MAX_FLAGS`, return `skipped`                                                                    | `HighRisk` / `Clean` / `Incomplete*`      | `:341-351`                                                                                                                                                              | confirmed                          |
| 12  | result                                    | `requiresAcknowledgement(result)`                       | `highRisk \|\| complete === false`           | true requires acknowledgement; false proceeds                                                                                                                                         | `AcknowledgementRequired` / `NotRequired` | `:359-361`                                                                                                                                                              | confirmed                          |
| 13  | `AcknowledgementRequired`                 | install/delegated/update apply without ack              | gate true and `!acknowledgeRisk`             | append `install-refused`/`update-refused` `{reason, flags, scanComplete}` (no `skipped`); throw; zero writes                                                                          | `Refused`                                 | `src/sources/install.ts:625-638`, `src/sources/delegated.ts:59-72`, `src/core/update.ts:500-520`                                                                        | confirmed (journal omission R-005) |
| 14  | `NotRequired` / `AcknowledgementRequired` | accepted apply                                          | gate passes or `acknowledgeRisk=true`        | operation proceeds; accepted journal records `flagCounts`, `highRisk`, `scanComplete`, `acknowledgedRisk`; update also writes those four into `update-started` intent before mutation | `Accepted`                                | `src/sources/install.ts:666-669`, `src/sources/delegated.ts:84-87`, `src/core/update.ts:555-573`, `:610-613`                                                            | confirmed                          |
| 15  | `NotRequired` / `AcknowledgementRequired` | update no-op reapply                                    | no upstream changes and base equals upstream | return before `update-started`; no new journal entry (no duplicate)                                                                                                                   | `Accepted`                                | `src/core/update.ts:522-532`; `test/core/update.test.ts:342-389`                                                                                                        | confirmed                          |
| 16  | result                                    | CLI summary / update check only                         | `formatSecuritySummary(result)`              | render flags/ack plus ` · skipped: ...` when any skip count > 0; update check returns result without gate/write                                                                       | `Reported`                                | `src/cli/format.ts:139-181`, `src/cli/commands/install.ts:76`, `src/cli/commands/importDelegated.ts:64`, `src/cli/commands/update.ts:105`, `src/core/update.ts:361-371` | confirmed                          |

Writer reconciliation: scanner writers map to rows 1–11; gate/journal writers map to rows 12–15; CLI/check projection maps to row 16. Timer/callback check: N/A — no timers or callbacks in the scanner or gate.

## Layer verdicts

| Layer             | Verdict  | Basis                                                                                                                            |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Structural        | **PASS** | All SM-001/SM-002 items remain closed; root validation and containment intact; new residuals none.                               |
| Semantic / safety | **PASS** | SM-003…SM-007 and SM-009 remain closed; R-001, R-002, R-004 closed; remaining R-007 is low observability only.                   |
| Verification      | **PASS** | SM-008 closed; R-003 closed with install/delegated incomplete-gate tests; remaining R-005/R-006 are low observability/test gaps. |

## Findings

### Structural findings

None.

### Semantic / safety findings

#### R-007: `escapingLinks` conflates unresolvable symlink targets with confirmed root escapes

- Severity: low
- Confidence: confirmed (code and field doc)
- Evidence: `ScanSkipCounts.escapingLinks` is documented as "Symlinks whose target escapes the scanned root" (`src/core/security-flags.ts:35-36`), but `walk` increments it for `targetReal === null || !isInsideRoot(rootReal, targetReal)` (`src/core/security-flags.ts:287-290`). A symlink whose target `stat` succeeds but whose `realpath` fails is reported as an escaping link.
- Affected: table row 9; `skipped.escapingLinks` diagnostics rendered as `escaping-links=` (`src/cli/format.ts:148-150`).
- Impact: operator-facing skipped-link diagnostics mislabel unreadable or racing targets as root escapes; gating and `complete` are unaffected because both cases skip the link.
- Recommendation: count `realpath` failures separately (or fold them into a clearly named unresolvable-link counter) and keep `escapingLinks` for confirmed outside-root targets; update the field doc and formatter label accordingly.

### Verification findings

#### R-005: Skipped counts are surfaced in results/CLI but never persisted in security journal entries

- Severity: low
- Confidence: confirmed (journal construction inspection)
- Evidence: `SecurityScanResult.skipped` (`src/core/security-flags.ts:49-54`) and `formatSecuritySummary` (`src/cli/format.ts:139-181`) expose skip counts, but refusal entries record only `flags`/`scanComplete` (`src/sources/install.ts:630-631`, `src/sources/delegated.ts:64-65`, `src/core/update.ts:509-510`), accepted entries record only `flagCounts`/`highRisk`/`scanComplete`/`acknowledgedRisk` (`install.ts:666-669`, `delegated.ts:84-87`, `update.ts:610-613`), and the `update-started` intent records the same four fields without `skipped` (`update.ts:569-572`).
- Affected: table rows 13–14 (Refused/Accepted and update intent); prior SM-009/R-001/R-002 observability surface.
- Impact: after the fact the journal cannot show that an accepted or refused scan skipped binary, oversize, broken, or escaping entries; incident reconstruction loses the visibility newly added to the result/formatter.
- Recommendation: add the `skipped` object (or normalized zeros plus non-zero counts) to refusal, accepted, and `update-started` journal entries and assert it in the existing gate tests.

#### R-006: New skipped-summary and broken-link behaviors have no direct test coverage

- Severity: low
- Confidence: confirmed (test inventory and grep)
- Evidence: scanner tests assert `skipped.binary`/`oversize`/`escapingLinks` only at `test/core/security-flags.test.ts:28-33`, `:122-123`, `:165`; no test references `brokenLinks`; no test invokes `formatSecuritySummary` (zero grep matches in `test/`), and CLI tests at `test/cli/sources.test.ts:49-151` use `--json` only; `update-started` fields are asserted only for a clean non-acknowledged scan at `test/core/update.test.ts:358-361` (the high-risk test asserts completion only at `:208-213`); the new incomplete install/delegated test (`test/sources/install.test.ts:437-505`) does not assert skipped display or journal fields.
- Affected: table rows 8–9, 14, 16; `src/core/security-flags.ts:282-291`; `src/cli/format.ts:139-181`; `src/core/update.ts:569-572`.
- Impact: regressions in broken-link counting, both formatter branches (no-flags vs flags present) for the `skipped:` suffix, or acknowledged/incomplete `update-started` intent fields would pass the green suite unnoticed.
- Recommendation: add a broken-symlink fixture test, direct `formatSecuritySummary` tests covering zero and non-zero skip counts in both output branches, and an acknowledged high-risk/incomplete update assertion on the `update-started` entry.

## Cross-machine interactions

- Shared gate contract — `requiresAcknowledgement` (`src/core/security-flags.ts:359-361`) is consumed by install (`src/sources/install.ts:625`), delegated import (`src/sources/delegated.ts:59`), guarded update apply (`src/core/update.ts:501`), and CLI formatting (`src/cli/format.ts:173`); update check intentionally reports without gating (`src/core/update.ts:361-371`).
- CLI surface — human output from `install`, `import-delegated`, and `update` routes through `formatSecuritySummary` (`commands/install.ts:76`, `importDelegated.ts:64`, `update.ts:105`) and now includes the ` · skipped: ...` suffix; `--json` outputs carry the full `security` object including `skipped`; `--acknowledge-risk` exists on all three applies.
- Tree contract alignment — scanner symlink containment (`src/core/security-flags.ts:287-291`) matches escaping-link exclusion in hash/copy; benign binary/oversize skip still leaves `complete=true` and is now counted rather than silent.
- Journal bus — refusal entries are `install-refused`/`update-refused`; accepted entries are `install`/`delegated-import`/`update` plus the `update-started` intent, all now recording the four security fields, but none records `skipped` (R-005). These entries are not base sources for guarded update (`findBaseHash` accepts only `install`, `delegated-import`, `update`).

## Coverage and limitations

- Not verifiable: runtime CLI human output was assessed by code inspection only (no human-mode CLI run in this re-audit); crash/kill recovery of the `update-started` fields and concurrent interleavings were not exercised; no probe scripts were run.
- Inferred intent: visibility of skipped entries via result/CLI follows R-001/R-002 recommendations and the `SecurityScanResult.skipped` doc comment (`src/core/security-flags.ts:49-54`); treating benign binary/oversize skips as `complete=true` remains a deliberate documented tradeoff, not an FR-020 mandate.
- Commands not run: `npm test` was not run by this re-audit (the orchestrator's result, 162/162 pass, exit 0, is cited); `typecheck`, `lint`, `prettier --check`, and builds were not run under the read-only/concurrent-run constraint.
- Audit date: 2026-12-16
