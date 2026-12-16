---
status: completed
date: 2026-12-16
---

# Security scan gate verification re-audit

> **Overall result: SOUND within audited scope and evidence**
> (original audit: UNSOUND)
> Findings: 0 critical · 0 high · 0 medium · 3 low · 1 info

**Prior findings:** 9 closed · 0 partially closed · 0 open  
**New residuals:** R-001–R-004

- Prior audit: [security-scan-gate-state-machine-audit-2026-12-16.md](./security-scan-gate-state-machine-audit-2026-12-16.md) — its finding IDs (SM-001…SM-009) are reused here.
- Post-fix state audited: commit `dbf48bf` (`fix(security): harden scanner edge cases and journal scan outcomes`); clean tree at `856fef4` (later lock commit unrelated to the scanner).

## Audit scope and method

- Machine(s) audited: Security scan gate — `SecurityScanResult` produced by `scanSkillFolder` (`src/core/security-flags.ts:295-318`) and gated through `requiresAcknowledgement` (`src/core/security-flags.ts:325-327`) at install, delegated-import, update, and CLI formatting surfaces.
- Audit unit: the security scan gate only, re-verified against the remediation commit (verification re-audit, not a fresh full audit).
- Boundary — included: `src/core/security-flags.ts`; gate callsites and refusal journaling in `src/sources/install.ts:597,624-633,665-668`, `src/sources/delegated.ts:59-68,84-87`, `src/core/update.ts:383,501-516,606-609`; CLI formatter wiring `src/cli/format.ts:155`.
- Boundary — excluded: install/delegated/update lifecycle machines, placement lifecycle, import classification, locks, budget, and hashing/copy contracts — referenced only as cross-machine links.
- External dependencies: none beyond the filesystem scan root and operator CLI acknowledgement actions; no timers or callbacks.
- Source-of-truth hierarchy used: spec FR-020 (`docs/specs/skills-manager-v1.md:208-211`) > plan T021 (`docs/specs/skills-manager-v1-plan.md:113`) > tests > code patterns (`inferred`).
- Evidence commands run: `npm test` → 143 tests, 143 pass, 0 fail, 0 cancelled/skipped/todo, exit 0 (duration_ms 6531.2567). `npm run lint` / `npm run typecheck` were green at `856fef4` for the prior change set and were **not** re-run in this re-audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.
- Probes: none run this re-audit; the original audit's probes A–G are superseded by committed code and tests. No target code was changed.

## Closure check on SM-001…SM-009

| ID                                                      | Was    | Now        | Evidence                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------- | ------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 missing root classified incomplete               | low    | **Closed** | Root validated with explicit errors `src/core/security-flags.ts:298-303`; `test/core/security-flags.test.ts:196-201` asserts missing root rejects `/scan root/`.                                                                                                                                                                                                                      |
| SM-002 unused walk root parameter                       | info   | **Closed** | `walk(rootReal, ...)` uses the root parameter for containment `src/core/security-flags.ts:217-261`, `:307`; `isInsideRoot` at `:72-74`.                                                                                                                                                                                                                                               |
| SM-003 dynamic command >200 chars bypass                | high   | **Closed** | ``DYNAMIC_COMMAND = /!`([^`\n]+)`/g`` `src/core/security-flags.ts:64` (no 200-char bound; detail sliced at `:102`); `test/core/security-flags.test.ts:88-100` flags >200-char command high-risk with `complete=true`.                                                                                                                                                                 |
| SM-004 benign assets/symlink dirs force acknowledgement | medium | **Closed** | Binary/oversize files skipped without marking incomplete `src/core/security-flags.ts:211-213`; test `:102-119` benign PNG + oversize text → `complete=true`, `requiresAcknowledgement=false`. Internal symlink dirs followed with cycle guard `:262-268`, test `:121-138`; escaping symlink dirs skipped `:258-261`, test `:140-160`.                                                 |
| SM-005 escaping symlinked files scanned                 | low    | **Closed** | Symlink target `realpath` + `isInsideRoot` skip escaping targets `src/core/security-flags.ts:258-261`; test `:140-160` asserts escaping symlinked dirs not flagged, `complete=true`.                                                                                                                                                                                                  |
| SM-006 per-file URL cap                                 | low    | **Closed** | Per-file 10-URL cap removed, all URLs via `addFlag` `src/core/security-flags.ts:137-152`; test `:162-180` flags all 11 URLs with `complete=true`.                                                                                                                                                                                                                                     |
| SM-007 max-flags enforced only between entries          | low    | **Closed** | `addFlag` enforces `MAX_FLAGS` inside `scanText`/`scanFile`/`walk` and sets `state.complete=false` `src/core/security-flags.ts:76-87`; `:312-317` returns `complete = state.complete && flags.length < MAX_FLAGS`; test `:182-194` 250 dynamic commands → 200 flags, `complete=false`, `highRisk=true`.                                                                               |
| SM-008 scanner edge states untested                     | medium | **Closed** | 10 scanner tests in `test/core/security-flags.test.ts` (long dynamic, oversize/binary, internal/escaping symlinks, URL count, one-file overflow, missing root); existing gate tests remain in `test/sources/install.test.ts`, `test/core/update.test.ts`, `test/cli/sources.test.ts`.                                                                                                 |
| SM-009 accepted scans lack security/ack journal state   | low    | **Closed** | Accepted journal entries record `flagCounts`/`highRisk`/`scanComplete`/`acknowledgedRisk` in `src/sources/install.ts:665-668`, `src/sources/delegated.ts:84-87`, `src/core/update.ts:606-609`; refusals journal flags + `scanComplete` via `install.ts:597,624-630`, `delegated.ts:59-65`, `update.ts:383,501-510`; formatter uses `requiresAcknowledgement` `src/cli/format.ts:155`. |

## Reconstructed state machine

### Security scan gate (post-fix)

```mermaid
stateDiagram-v2
    [*] --> Scanning
    Scanning --> Rejected: root stat fails / root not directory
    Scanning --> Scanning: walk entries (lstat, realpath containment, volatile filter)
    Scanning --> Incomplete: readdir/lstat/readFile error, flag cap hit, symlink realpath failure
    Scanning --> Complete: all scannable entries processed, flags < cap
    Complete --> HighRisk: any flag severity high
    Complete --> Clean: no high flags
    Incomplete --> IncompleteHighRisk: any flag severity high
    Incomplete --> Clean: no high flags (still requires acknowledgement)
    HighRisk --> AcknowledgementRequired: requiresAcknowledgement = true
    IncompleteHighRisk --> AcknowledgementRequired
    Clean --> AcknowledgementRequired: complete = false
    Clean --> NotRequired: complete = true, highRisk = false
    AcknowledgementRequired --> Refused: gate callsite without acknowledgeRisk
    AcknowledgementRequired --> Accepted: acknowledgeRisk = true
    NotRequired --> Accepted: gate passes
    Accepted --> [*]: journal records flagCounts/highRisk/scanComplete/acknowledgedRisk
    Refused --> [*]: refusal journal records flags/scanComplete
    Rejected --> [*]
```

| #   | State                     | Event                                                       | Guard                                           | Action / side effects                                                                                                            | Next state (or rejection)           | Evidence                                                                | Certainty                  |
| --- | ------------------------- | ----------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------- | -------------------------- |
| 1   | `[*]`                     | `scanSkillFolder(dir)`                                      | —                                               | `stat(dir)`, `isDirectory`, `realpath`                                                                                           | `Scanning`                          | `security-flags.ts:295-307`                                             | confirmed                  |
| 2   | `Scanning`                | root stat fails                                             | any `stat` error                                | throw `failed to inspect scan root: <dir>` with cause                                                                            | `Rejected`                          | `:298-300`                                                              | confirmed                  |
| 3   | `Scanning`                | root not directory                                          | —                                               | throw `scan root is not a directory: <dir>`                                                                                      | `Rejected`                          | `:301-303`                                                              | confirmed                  |
| 4   | `Scanning`                | entry walk                                                  | flags < cap, readable                           | lstat; volatile/filename skip; realpath containment; recurse internal symlink dirs with cycle guard                              | `Scanning`                          | `:217-293`                                                              | confirmed                  |
| 5   | `Scanning`                | unreadable dir/entry, failing realpath, or flag cap reached | error or cap                                    | mark `state.complete = false`; continue/return                                                                                   | `Incomplete`                        | `:225-250`, `:276-281`                                                  | confirmed                  |
| 6   | `Scanning`                | text file scanned                                           | not volatile, not binary/NUL, ≤2MB              | `scanText`: dynamic `!` commands, `allowed-tools` grants, URLs, external refs via `addFlag`                                      | `Complete` or `Incomplete` if cap   | `:89-171`, `:173-215`                                                   | confirmed                  |
| 7   | `Scanning`                | binary/NUL/oversize file                                    | `bytes.length > 2MB` or NUL byte                | skipped, `complete` stays true (deliberate)                                                                                      | `Complete`                          | `:211-213`                                                              | confirmed (residual R-001) |
| 8   | `Scanning`                | broken/escaping symlink                                     | target stat fails or outside root               | skipped silently, `complete` unchanged                                                                                           | `Complete`                          | `:256-261`                                                              | confirmed (residual R-002) |
| 9   | `Complete` / `Incomplete` | compute result                                              | —                                               | `highRisk = flags.some(severity high)`, `complete = state.complete && flags.length < MAX_FLAGS`                                  | `HighRisk` / `Clean` / `Incomplete` | `:308-317`                                                              | confirmed                  |
| 10  | gate callsite             | `requiresAcknowledgement(result)`                           | `highRisk \|\| complete === false`              | true for high-risk or incomplete                                                                                                 | `AcknowledgementRequired`           | `:325-327`                                                              | confirmed                  |
| 11  | gate callsite             | install/delegated/update apply                              | acknowledgement required and `!acknowledgeRisk` | append refusal journal `{type:"install-refused"/"update-refused", flags, scanComplete}`; throw with `--acknowledge-risk` message | `Refused`                           | `install.ts:597,624-633`; `delegated.ts:59-68`; `update.ts:383,501-516` | confirmed                  |
| 12  | gate callsite             | accepted scan                                               | gate passes or `acknowledgeRisk` true           | operation proceeds; journal records `flagCounts`, `highRisk`, `scanComplete`, `acknowledgedRisk`                                 | `Accepted`                          | `install.ts:665-668`; `delegated.ts:84-87`; `update.ts:606-609`         | confirmed                  |
| 13  | CLI                       | `formatSecuritySummary(result)`                             | —                                               | uses `requiresAcknowledgement(result)` to render acknowledgement-required                                                        | output                              | `format.ts:155`                                                         | confirmed                  |

Timer/callback check: N/A — no timers or callbacks in the scanner.

## Layer verdicts

| Layer             | Verdict | Basis                                                               |
| ----------------- | ------- | ------------------------------------------------------------------- |
| Structural        | PASS    | SM-001, SM-002 closed; root validation and containment fixed.       |
| Semantic / safety | PASS    | SM-003–SM-007, SM-009 closed; residual R-001/R-002 low, R-004 info. |
| Verification      | PASS    | SM-008 closed; residual R-003 low only.                             |

## Findings

### Semantic / safety findings

#### R-001: Oversized and NUL-containing files are skipped silently while the scan still reports complete

- Severity: low
- Confidence: confirmed — code and test encode a deliberate tradeoff
- Evidence: `src/core/security-flags.ts:211-213` skips files >2MB or containing a NUL byte without setting `complete=false`; `test/core/security-flags.test.ts:102-119` asserts `complete=true`, `requiresAcknowledgement=false`; no count/list of unscanned files is reported.
- Affected: table rows 6–7; `Scanning → Complete`
- Impact: A large text skill file can contain dynamic `!` commands or `allowed-tools` grants never inspected while the result looks clean and fully scanned; the policy is deliberate but invisible to the operator.
- Recommendation: Surface skipped-file counts (or mark incomplete for text-like oversized files) in `SecurityScanResult` and the summary formatter.

#### R-002: Broken and escaping symlinks are skipped with no observability

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/security-flags.ts:256-261` — a symlink target `stat` failure continues silently; a `realpath` failure or target outside the root continues silently; `complete` stays true and no warning is recorded.
- Affected: table rows 4, 8
- Impact: Scan output gives no signal that some tree entries were ignored. Escaping-link behavior matches the hash/copy contract (good), but it is not reported.
- Recommendation: Record skipped-link counts/warnings alongside `complete`, or surface them in the summary output.

#### R-004: `update-started` intent and no-op update carry no security/acknowledgement record

- Severity: info
- Confidence: confirmed — grep and inspection
- Evidence: Accepted update completion records the security fields (`src/core/update.ts:606-609`), but the `update-started` write-ahead intent has no `flagCounts`/`highRisk`/`scanComplete`/`acknowledgedRisk`; a no-op reapply returns before journaling (`update.ts:565-573` region).
- Affected: update `Applying` and no-op transitions
- Impact: An interrupted apply or a repeated no-op has no persisted security/acknowledgement state for that event; completion is recorded.
- Recommendation: Include a compact security summary in the `update-started` intent (or accept as designed for no-op).

### Verification findings

#### R-003: Incomplete-scan refusal is not directly tested at the install/delegated gate level

- Severity: low
- Confidence: confirmed — test inventory
- Evidence: Scanner `complete=false` behavior is unit-tested in `test/core/security-flags.test.ts:182-194`; update has an incomplete-scan gate test in `test/core/update.test.ts`; install/delegated tests assert high-risk journal fields (`test/sources/install.test.ts`) but no focused test covers `complete=false` with `highRisk=false` being refused at the install or delegated gate.
- Affected: table rows 10–11 for install/delegated
- Impact: The incomplete-only refusal message and journaling path for install/delegated is unverified; a regression would be silent.
- Recommendation: Add one install and one delegated test using a flag-cap-incomplete fixture, asserting rejection without acknowledgement, `install-refused` journal fields, and success with `acknowledgeRisk=true`.

## Cross-machine interactions

- Shared gate contract — `requiresAcknowledgement` (`src/core/security-flags.ts:325-327`) is consumed by install (`src/sources/install.ts:624`), delegated import (`src/sources/delegated.ts:59`), update (`src/core/update.ts:501`), and CLI formatting (`src/cli/format.ts:155`).
- CLI acknowledgement surface — `--acknowledge-risk` exists on install, delegated import, and update; refusal journal types `install-refused`/`update-refused` carry flags and `scanComplete`.
- Tree contract alignment — scanner symlink containment uses `realpath` + `isInsideRoot` (`src/core/security-flags.ts:258-261`), matching the escaping-link exclusion in `hashTree`/`copyPristine`.
- Deliberate divergence — binary/oversize files are skipped with `complete=true` (tests encode it), whereas the earlier semantics marked incomplete; this is the documented tradeoff behind R-001.
- Journal bus — refusal/completion entries are not base sources for guarded update (`findBaseHash` only accepts `install`, `delegated-import`, `update`).

## Coverage and limitations

- Not verifiable: crash/kill and concurrency interleavings were not exercised; scanner behavior was assessed by code inspection and committed tests; no probe scripts were re-run in this re-audit.
- Inferred intent: the benign binary/large-file skip policy is an inferred tradeoff (FR-020 does not define scan size limits); exact high-risk categories are derived from the severity mapping.
- Commands not run: `npm run typecheck`, `npm run lint`, and `prettier --check` were not re-run in this re-audit (green at `856fef4` for the prior change set).
- Audit date: 2026-12-16
