---
status: completed
date: 2026-12-16
---

# Security scan gate state machine audit

> **Overall result: UNSOUND**
> Findings: 0 critical · 1 high · 2 medium · 5 low · 1 info

## Audit scope and method

- Machine(s) audited: the security scan gate — `SecurityScanResult` (`src/core/security-flags.ts:28-37`) produced by `scanSkillFolder` (`:198-214`) and consumed through `requiresAcknowledgement` (`:221-223`). Form: enum/flag-cluster (flag kinds and severities, `highRisk`, `complete`) plus a boolean gate applied by install/delegated/update callers.
- Audit unit: security scan gate standalone (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/core/security-flags.ts`, gate callsites and refusal journaling in `src/sources/install.ts:623-637`, `src/sources/delegated.ts:58-72`, `src/core/update.ts:304,500-520`, CLI acknowledgement wiring (`src/cli/commands/{install,importDelegated,update}.ts`), and summary formatting (`src/cli/format.ts:139-164`).
- Boundary — excluded: install/delegated/update lifecycle machines as a whole, placement lifecycle, import classification, locks, budget, and the tree-hashing/copy implementations (referenced only as cross-machine contracts).
- External dependencies: skill folder on disk (fetched, staged, or upstream temp tree); no timers or callbacks.
- Source-of-truth hierarchy used: `docs/specs/skills-manager-v1.md` FR-020 (`:208-211`) and plan T021 (`docs/specs/skills-manager-v1-plan.md:113`) > tests > code patterns (_inferred_). Research note confirms `allowed-tools` is expected in string form (`docs/research/host-adapters.md:269`).
- Evidence commands run:
  - `npm test` → exit 0, **130 tests, 130 pass, 0 fail**, duration_ms 8396.5354.
  - Temporary scanner probe script (created in repo root, run, deleted; `git status --short` clean afterwards):
    - A: 201-char dynamic command → `flags=0`, `highRisk=false`, `complete=true`, `requiresAck=false`
    - B: benign PNG with NUL bytes → `flags=0`, `highRisk=false`, `complete=false`, `requiresAck=true`
    - C: internal symlink directory (with sibling real directory) → flags from real sibling, `complete=false`
    - D: 11 URLs in one file → `flags=10` (`network-url`), `complete=true`, `requiresAck=false`
    - E: missing scan root → `flags=0`, `highRisk=false`, `complete=false`, `requiresAck=true`
    - F: escaping symlink file with ``!`id` `` outside root → `highRisk=true`, `complete=true`, `requiresAck=true`
    - G: 250 dynamic commands in one file → `flags=250` (> `MAX_FLAGS=200`), `highRisk=true`, `complete=false`, `requiresAck=true`
- Searched: `src/`, `test/`, `docs/specs/`, `docs/research/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.
- Passes credited: all three apply paths share `requiresAcknowledgement` and check it before writes; high-risk refusal is tested zero-write for install, delegated, and update; CLI exposes `--acknowledge-risk` on install, delegated, and update; refusal journaling records flags and `scanComplete`; traversal is sorted/deterministic; volatile exclusion reuses hash helpers; `MAX_FLAGS` global stop marks scan incomplete; `requiresAcknowledgement` is shared with CLI formatting.

## Reconstructed state machine

### Security scan gate

```mermaid
stateDiagram-v2
    [*] --> Scanning: scanSkillFolder(dir)
    Scanning --> CompleteNoHigh: complete && !highRisk
    Scanning --> HighRisk: any flag severity high (complete true or false)
    Scanning --> IncompleteNoHigh: !complete && !highRisk
    CompleteNoHigh --> Accepted: apply (no ack required)
    HighRisk --> Refused: apply && !acknowledgeRisk
    IncompleteNoHigh --> Refused: apply && !acknowledgeRisk
    HighRisk --> Acknowledged: apply && acknowledgeRisk
    IncompleteNoHigh --> Acknowledged: apply && acknowledgeRisk
    CompleteNoHigh --> Reported: update check only
    HighRisk --> Reported: update check only
    IncompleteNoHigh --> Reported: update check only
    Accepted --> [*]
    Acknowledged --> [*]
    Refused --> [*]: throw + refusal journal
    Reported --> [*]
    Scanning --> IncompleteNoHigh: missing/unreadable root (SM-001)
```

| #   | State                                          | Event                                                                              | Guard                                  | Action / side effects                                         | Next state (or rejection)                       | Evidence                                                        | Certainty          |
| --- | ---------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------- | ------------------ |
| 1   | `[*]`                                          | `scanSkillFolder(dir)`                                                             | —                                      | Walk entries sorted; build flags/counts/`highRisk`/`complete` | `Scanning`                                      | `security-flags.ts:198-214`                                     | confirmed          |
| 2   | `Scanning`                                     | directory entry                                                                    | name not volatile dir                  | recurse `walk`                                                | `Scanning`                                      | `:153-158`                                                      | confirmed          |
| 3   | `Scanning`                                     | file/symlink entry                                                                 | not volatile file                      | process entry                                                 | `Scanning`                                      | `:159-160`                                                      | confirmed          |
| 4   | `Scanning`                                     | `.exe` file                                                                        | extension `.exe`                       | push `bundled-script` high; skip content read                 | `HighRisk`                                      | `:162-171`                                                      | confirmed          |
| 5   | `Scanning`                                     | script extension                                                                   | in `SCRIPT_EXTENSIONS`                 | push `bundled-script` medium; still read content              | `Scanning`/`CompleteNoHigh`                     | `:172-179`                                                      | confirmed          |
| 6   | `Scanning`                                     | readable text file                                                                 | size ≤ 2 MB and no NUL                 | `scanText` adds flags                                         | per flags                                       | `:181-194`                                                      | confirmed          |
| 7   | `Scanning`                                     | `scanText` dynamic command                                                         | matches ``!`…` `` with 1–200 chars     | push `dynamic-execution` high                                 | `HighRisk`                                      | `:60-76`                                                        | confirmed          |
| 8   | `Scanning`                                     | `scanText` `allowed-tools`                                                         | line contains `allowed-tools:` and `*` | push `broad-allowed-tools` high                               | `HighRisk`                                      | `:78-86`                                                        | confirmed          |
| 9   | `Scanning`                                     | `scanText` `allowed-tools`                                                         | no `*`, contains `Bash`                | push `bash-grant` medium                                      | `CompleteNoHigh`                                | `:87-95`                                                        | confirmed          |
| 10  | `Scanning`                                     | `scanText` URL                                                                     | distinct URLs per file, max 10         | push `network-url` low                                        | `Scanning`                                      | `:98-110`                                                       | confirmed          |
| 11  | `Scanning`                                     | `scanText` external reference                                                      | line has URL and external verb/`@`     | push `external-instruction` high                              | `HighRisk`                                      | `:112-124`                                                      | confirmed          |
| 12  | `Scanning`                                     | completion                                                                         | no high flag, `complete=true`          | counts/summary; `requiresAcknowledgement=false`               | `CompleteNoHigh`                                | `:204-213`                                                      | confirmed          |
| 13  | `Scanning`                                     | `readdir`/`readFile` error, binary NUL, oversize, MAX_FLAGS, symlink dir read fail | —                                      | `complete=false`; no throw                                    | `IncompleteNoHigh` (or `HighRisk` if high flag) | `:139-144`, `:147-150`, `:181-194`                              | confirmed          |
| 14  | `CompleteNoHigh`                               | install/delegated/update apply                                                     | gate false                             | proceeds to import/apply                                      | `Accepted`                                      | `install.ts:623-637`; `delegated.ts:58-72`; `update.ts:500-520` | confirmed          |
| 15  | `HighRisk`/`IncompleteNoHigh`                  | apply                                                                              | `requiresAck && !acknowledgeRisk`      | best-effort refusal journal; throw; zero Library writes       | `Refused`                                       | `install.ts:624-637`; `delegated.ts:59-72`; `update.ts:500-520` | confirmed          |
| 16  | `HighRisk`/`IncompleteNoHigh`                  | apply                                                                              | `requiresAck && acknowledgeRisk`       | proceeds to import/apply                                      | `Acknowledged`                                  | same                                                            | confirmed          |
| 17  | `CompleteNoHigh`/`HighRisk`/`IncompleteNoHigh` | update check only                                                                  | `checkGuardedUpdate`                   | return scan result; CLI prints summary; no gate/write         | `Reported`                                      | `update.ts:362-371`; `cli/format.ts:139-164`                    | confirmed          |
| 18  | `Scanning`                                     | missing/unreadable root                                                            | `readdir` throws                       | sets `complete=false` with no explicit rejection              | `IncompleteNoHigh`                              | `security-flags.ts:139-144`; probe E                            | confirmed (SM-001) |

State×event completeness: every scanning error is collapsed into `complete=false`; the gate is boolean/deterministic (`highRisk || complete === false`). Timer/callback check: N/A — no timers or callbacks in the scanner or gate.

## Layer verdicts

| Layer             | Verdict  | Basis                                         |
| ----------------- | -------- | --------------------------------------------- |
| Structural        | **PASS** | SM-001 low, SM-002 info only                  |
| Semantic / safety | **FAIL** | SM-003 high, SM-004 medium, SM-005–SM-007 low |
| Verification      | **FAIL** | SM-008 medium, SM-009 low                     |

## Findings

### Structural findings

#### SM-001: Missing or unreadable scan root is classified as an incomplete scan, not an error

- Severity: low
- Confidence: confirmed (probe E)
- Evidence: `src/core/security-flags.ts:139-144` catches every `readdir` error and sets `complete=false` with no root validation; `scanSkillFolder` (`:198-214`) has no `stat`/isDirectory check. Probe E: nonexistent root → `flags=0`, `highRisk=false`, `complete=false`, `requiresAck=true`.
- Affected: `[*] → Scanning → IncompleteNoHigh` (row 18); public `scanSkillFolder` API and any caller passing a bad folder path.
- Impact: callers see "could not be fully scanned — acknowledgement required" instead of a clear "not found / not a directory" rejection; with `--acknowledge-risk`, execution proceeds to a later hash/import failure with an unrelated error.
- Recommendation: validate the root with `stat`/`isDirectory` before walking and throw an explicit error; reserve `complete=false` for a real partial scan.

#### SM-002: `walk()` carries an unused `root` parameter

- Severity: info
- Confidence: confirmed
- Evidence: `src/core/security-flags.ts:127-134` declares `root: string`, but the body never reads it; calls at `:155` and `:203` pass `root`.
- Affected: scanner walk signature only.
- Impact: maintenance smell; also the natural place for root-containment handling (SM-005).
- Recommendation: remove the parameter or use it for relative-path/containment checks.

### Semantic / safety findings

#### SM-003: Dynamic commands longer than 200 characters bypass the high-risk gate

- Severity: high
- Confidence: confirmed (probe A)
- Evidence: `src/core/security-flags.ts:60` defines `DYNAMIC_COMMAND = /!`([^`\n]{1,200})`/g`; `scanText` (`:69-76`) pushes `dynamic-execution`only on a match. A command of 201+ characters does not match. Probe A: 201-char command →`flags=0`, `highRisk=false`, `complete=true`, `requiresAck=false`. Spec FR-020 (`docs/specs/skills-manager-v1.md:208-211`) requires flagging dynamic `!` command execution.
- Affected: `Scanning → CompleteNoHigh` (row 7); install/delegated/update apply gates.
- Impact: a skill using a long `!` command (e.g. long curl invocation) receives no flag, is marked complete, and installs/updates with no acknowledgement — a reproducible fail-open of a required security flag.
- Recommendation: remove the arbitrary 200-character bound (match to line/backtick end), or mark the scan incomplete/flagged when an unmatched ``!` `` candidate is present; add a regression test.

#### SM-004: Benign binary assets, large files, and symlink directories force acknowledgement via `complete=false`

- Severity: medium
- Confidence: confirmed behavior (probe B); intent partly inferred from FR-020 and code comment
- Evidence: `src/core/security-flags.ts:190-193` marks any file containing NUL bytes or over 2 MB as `complete=false`; `:182-188` marks unreadable entries/symlink directories incomplete; `:221-223` turns `complete=false` into `requiresAcknowledgement=true`. Probe B: skill with one PNG-like binary asset → `flags=0`, `highRisk=false`, `complete=false`, `requiresAck=true`. FR-020 requires acknowledgement for high-risk results, not for benign unscannable assets; the incomplete-ack rule is an inferred safety extension documented at `:32-36` and `:216-223`.
- Affected: `Scanning → IncompleteNoHigh`, gate `IncompleteNoHigh → Refused` (rows 13, 15); normal installs/updates of skills with images, fonts, archives, >2 MB files, or internal symlink dirs.
- Impact: routine skills require `--acknowledge-risk` despite zero flags; operators learn to always pass the flag, eroding the warning's signal; CLI prints "no flags, but scan incomplete — acknowledgement required" for benign assets.
- Recommendation: refine the incomplete condition so known binary assets/oversize files are reported without requiring high-risk acknowledgement, or surface a distinct unverified-asset state instead of reusing the risk gate; test with binary assets.

#### SM-005: Escaping symlinked files are scanned as if part of the skill; outside-root content can trigger high-risk flags

- Severity: low
- Confidence: confirmed (probe F)
- Evidence: `src/core/security-flags.ts:159-194` treats any symlink as a file and calls `readFile` without root-containment checks. Probe F: symlink to outside `.md` containing ``!`id` `` → `highRisk=true`, `complete=true`, `requiresAck=true`. The canonical hash walk excludes escaping links (`src/core/hash.ts:148-152`) and `copyPristine` excludes them (`src/sources/install.ts:200-202`), so the flagged content is not in the installed revision.
- Affected: `Scanning` symlink handling (rows 3, 6, 11).
- Impact: false-positive acknowledgement for content never installed; scanner reads files outside the skill root, and scan verdict diverges from the actual copied tree.
- Recommendation: resolve `realpath` and skip (or mark incomplete for) links escaping the root, matching `hashTree`/`copyPristine`; add symlink tests.

#### SM-006: Per-file URL cap silently stops after 10 URLs without marking the scan incomplete

- Severity: low
- Confidence: confirmed (probe D)
- Evidence: `src/core/security-flags.ts:98-110` breaks after 10 distinct URLs per file; `complete` is unaffected (`:212`). Probe D: 11 URLs → `flags=10`, `complete=true`, `requiresAck=false`.
- Affected: `Scanning` text scan (row 10).
- Impact: the 11th and later network URLs are silently omitted; FR-020 says network URLs MUST be flagged (low-severity only, so no acknowledgement change), and the operator has no indication the list is truncated.
- Recommendation: record truncation/incomplete when dropping URLs, or remove the per-file cap while respecting the global `MAX_FLAGS` accounting; add a test.

#### SM-007: `MAX_FLAGS` is enforced only between entries; one file can produce an unbounded flag list

- Severity: low
- Confidence: confirmed (probe G)
- Evidence: `src/core/security-flags.ts:134` and `:147` check `flags.length >= MAX_FLAGS` only at `walk` boundaries; `scanText` (`:68-125`) pushes without a cap. Probe G: one file with 250 ``!`x` `` occurrences produced `flags=250` despite `MAX_FLAGS=200` (complete=false, requiresAck=true).
- Affected: `Scanning` flag accumulation (rows 6–11); refusal journaling stores the whole `flags` array (`install.ts:629`, `delegated.ts:64`, `update.ts:509`).
- Impact: a large crafted text file can generate very many flag objects in memory and a huge refusal journal/error message; the cap does not bound work or output size.
- Recommendation: enforce the flag cap inside `scanText`/flag-push helper, set `complete=false` on truncation, and record truncation clearly; add a test.

### Verification findings

#### SM-008: Material scanner edge states and gate behaviors have no tests

- Severity: medium
- Confidence: confirmed (test inventory vs transition table)
- Evidence: `test/core/security-flags.test.ts:16-99` covers only clean skill, one risky mixed skill, plain Bash medium, and oversize-file incomplete. Gate tests cover install high-risk (`test/sources/install.test.ts:103`), delegated high-risk (`:200`), update high-risk (`test/core/update.test.ts:182`), update incomplete (`:492`), and CLI delegated high-risk (`test/cli/sources.test.ts:106`). No test covers long dynamic commands (SM-003), benign binary/incomplete installs (SM-004), escaping symlinks (SM-005), URL cap (SM-006), one-file flag overflow (SM-007), or missing root (SM-001). Suite is green: `npm test` → 130 pass, 0 fail.
- Affected: verification of rows 4–15 and 18, especially the high-severity SM-003 path.
- Impact: the green suite does not exercise the exact scanner edge cases where the high/medium findings live; regressions in gate classification would go unnoticed.
- Recommendation: add focused scanner tests (long command, binary asset, escaping symlink, URL cap, flag overflow, missing root) and an install gate test for an incomplete-scan skill.

#### SM-009: Accepted scans do not persist full security/acknowledgement state in the journal

- Severity: low
- Confidence: confirmed
- Evidence: refusal entries record `flags` and `scanComplete` (`install.ts:625-631`, `delegated.ts:60-66`, `update.ts:504-511`), but accepted install journals only `flagCounts` (`install.ts:665`), accepted delegated only `flagCounts` (`delegated.ts:84`), and the update completion entry has no security fields at all (`update.ts:592-606`). Neither `highRisk` nor whether `acknowledgeRisk` was supplied is recorded.
- Affected: `Accepted`/`Acknowledged` terminal outcomes (rows 14, 16) and update completion (row 14).
- Impact: after the fact, the journal cannot show which high-risk or incomplete scans were knowingly acknowledged or applied, weakening incident reconstruction and operator audit.
- Recommendation: include a compact security summary (`highRisk`, `complete`, `flagCounts`, and whether acknowledgement was supplied) in accepted install/delegated/update journal entries; add journal assertions.

## Cross-machine interactions

- Gate consumers: install (`src/sources/install.ts:623-637`), delegated (`src/sources/delegated.ts:58-72`), and guarded update (`src/core/update.ts:304`, `:500-520`) all use the shared `requiresAcknowledgement`; update check intentionally reports without gating (`update.ts:362-371`).
- CLI surface: `--acknowledge-risk` exists on install (`commands/install.ts:43`), import-delegated (`commands/importDelegated.ts:35`), and update (`commands/update.ts:35`); `formatSecuritySummary` (`cli/format.ts:139-164`) renders acknowledgement-required and incomplete states.
- Tree-contract mismatch: scanner does not share the hash/copy walker's symlink-containment rules (SM-005), and its binary/oversize incomplete rule differs from hash/copy which handle binary assets normally (SM-004).
- Journal bus: refusal entries are `install-refused`/`update-refused`; accepted entries carry only `flagCounts` in install/delegated and no security summary in update (SM-009). These entries feed import managed-hash extraction and base resolution but do not expose acknowledgement history.

## Coverage and limitations

- Not verifiable: non-benign filesystem error paths for scanner root/entries beyond missing-root probe; actual CLI install of a benign binary asset (probed scanner only); large-file memory impact of SM-007 beyond the 250-flag probe; no fault-injection/concurrency involved (scanner is local sequential).
- Inferred intent: requiring acknowledgement for incomplete scans (SM-004) is a code-comment safety extension, not explicit FR-020 text; the exact set of high-risk flag categories is inferred from severity mapping in code.
- Commands not run: typecheck/lint/format (not needed for scanner claims; `npm test` run and cited). Temporary probe scripts were created, run, and deleted; tree confirmed clean.
- Audit date: 2026-12-16
