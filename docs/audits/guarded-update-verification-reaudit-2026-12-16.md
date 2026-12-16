---
status: completed
date: 2026-12-16
---

# Guarded update — verification reaudit

**Overall: SOUND WITH MINOR RESERVATIONS** (skill rollup: CONDITIONAL — no
critical/high/medium findings; prior audit: UNSOUND) ·
Counts: 0 critical · 0 high · 0 medium · 6 low · 2 info (residuals
R-001…R-008) · 12 findings closed or reduced

- Prior audit: [guarded-update-state-machine-audit-2026-12-16.md](./guarded-update-state-machine-audit-2026-12-16.md) — its finding IDs (SM-001…SM-012) are reused here.
- Post-fix state audited: commit `ba50308` (`fix(guarded-update): make update apply verified and resumable`).

## Audit scope and method

- Machine(s) audited: Guarded update per skill invocation — flag-cluster plus
  persisted/derived state (post-fix; adds a write-ahead `update-started` intent,
  an `update-refused` refusal record, and a per-skill writer lock).
- Audit unit: the guarded-update machine only, re-verified against the
  remediation commit (verification re-audit, not a fresh full audit).
- Boundary — included: `checkGuardedUpdate` / `applyGuardedUpdate` (`src/core/update.ts`)
  plus direct dependencies: `fetchSkillSource` / `ensureVerifiedSnapshot` /
  `copyPristine` (`src/sources/install.ts`), `scanSkillFolder`
  (`src/core/security-flags.ts`), journal (`src/state/journal.ts`), `hashTree`
  (`src/core/hash.ts`).
- Boundary — excluded: placement receipts, forks, doctor, CLI rendering beyond
  the `localHash` pass-through (unchanged from the prior audit).
- External dependencies: filesystem Library/snapshot/journal stores; upstream
  git/local sources; operator (CLI user) edits files externally; no timers or
  callbacks.
- Source-of-truth hierarchy used: spec FR-018/019/020 + SC-003 in
  `docs/specs/skills-manager-v1.md` > tests > code patterns (inferred intent
  labelled).
- Evidence commands run: `npm test` → **110 tests, 110 pass, 0 fail, exit 0**.
  Typecheck/lint/format were run on this identical tree during implementation
  (all exit 0; not re-run for this audit). One-off runtime probes (scripts
  deleted after; tree verified clean): **A** moved-upstream refusal on dangling
  intent — PASS; **B** same-upstream resume after simulated mid-apply crash —
  PASS; **C** stale lock with dead-pid owner still refuses — PASS
  (demonstrates R-001); **D** snapshot path occupied by a regular file — on
  win32 the rename replaces the file and apply succeeds with a correct
  snapshot (R-005).
- Searched: `src/`, `test/`, `docs/audits/`, `docs/specs/`.
- Not searched: `node_modules/`, `dist*` internals. Audited read-only: no target
  code changed.

## Closure check on SM-001…SM-012

| ID                              | Status                           | Evidence                                                                                                                                                                                                                       |
| ------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SM-001 clash trap               | **Closed**                       | Clash detection `update.ts:281-302`; deepest-first deletions `update.ts:615-621`; dest-dir removal `update.ts:626-628`; type-replacement and clash-block tests pass                                                            |
| SM-002 divergent walks          | **Partially closed** → R-004     | `buildFileMap` `update.ts:71-115` and `copyPristine` `install.ts:178-226` mirror `hashTree` (escaping/cycle/broken), byte-level digest `update.ts:39-59`; residual volatile-name divergence `hash.ts:11-54` vs `hash.ts:73-79` |
| SM-003 duplicate journal        | **Closed**                       | No-op early return `update.ts:565-573`; test asserts a single `update` entry                                                                                                                                                   |
| SM-004 no re-inspection         | **Substantially closed** → R-006 | `reinspectDestinations` `update.ts:450-501`; local sources staged `install.ts:145-149`; source re-digest `update.ts:479-486`; residual TOCTOU window R-006; no direct test (R-007)                                             |
| SM-005 partial snapshot trusted | **Closed**                       | `ensureVerifiedSnapshot` `install.ts:235-265`, invoked before mutation `update.ts:582-586`; partial-repair test passes                                                                                                         |
| SM-006 non-atomic, journal last | **Closed** → R-003               | Write-ahead `update-started` `update.ts:596-610`; dangling-intent refusal `update.ts:312-320`; runtime probes A/B PASS; residual orphan staging dirs R-003                                                                     |
| SM-007 concurrent applies       | **Partially closed** → R-001     | Per-skill lock `update.ts:395-429` + test; stale-lock trap R-001                                                                                                                                                               |
| SM-008 stale apply return       | **Closed**                       | Post-apply hash `update.ts:649-653`, `update.ts:569-572`; test passes                                                                                                                                                          |
| SM-009 brittle journal          | **Partially closed** → R-008     | Torn-tail tolerance + tests (`journal.ts:54-85`); fsync best-effort; explicit `--base-hash` still form-validated only (`update.ts:155,225`) → R-008                                                                            |
| SM-010 incomplete scan passes   | **Closed**                       | `complete` flag `security-flags.ts:134-193,212`; `requiresAcknowledgement` `security-flags.ts:221-223` wired at `update.ts:541-544`, install gate, CLI format; tests pass                                                      |
| SM-011 untested transitions     | **Mostly closed** → R-007        | +15 tests (110 total, green); residual: re-inspection abort and dangling-resume have no committed tests (resume probe-verified only)                                                                                           |
| SM-012 refusals unjournaled     | **Partially closed** → R-002     | `update-refused` for prepare/blocked/ack `update.ts:378-388,521-552`; post-gate failures unjournaled → R-002                                                                                                                   |

## Reconstructed state machine

### Guarded update (post-fix)

```mermaid
stateDiagram-v2
    [*] --> Preparing
    Preparing --> LockedOut: apply + lock EEXIST
    Preparing --> Rejected: local/base/snapshot/fetch/scan failure<br/>(apply: journaled prepare-failed)
    Preparing --> Rejected: dangling intent, upstream moved
    Preparing --> Checked: check event
    Preparing --> RefusedBlocked: blocked (incl. type clash)
    Preparing --> RefusedAck: acknowledgement required, not given
    Preparing --> AppliedNoOp: no changes, already at upstream base
    Preparing --> Snapshotting: ensureVerifiedSnapshot
    Snapshotting --> PostGateFailed: verification failure (Library untouched)
    Snapshotting --> Reinspecting: destination/source re-verification
    Reinspecting --> PostGateFailed: drift detected (Library untouched)
    Reinspecting --> IntentWritten: append update-started
    IntentWritten --> Mutating: deletions deepest-first, then copies
    Mutating --> PartialFailed: kill / throw (dangling intent persists)
    Mutating --> Journaling: append update completion
    Journaling --> PartialFailed: append throws (Library already mutated)
    Journaling --> Applied
    PartialFailed --> Preparing: retry same upstream revision (resume)
    PartialFailed --> LockedOut: stale lock after kill — manual removal only
    Checked --> [*]
    RefusedBlocked --> [*]
    RefusedAck --> [*]
    Rejected --> [*]
    LockedOut --> [*]
    PostGateFailed --> [*]
    AppliedNoOp --> [*]
    Applied --> [*]
```

Transition table (authoritative; evidence paths are `src/core/update.ts` unless noted):

| #   | From            | Event / guard                                                                         | To               | Effects                                                                             |
| --- | --------------- | ------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| 1   | `[*]`           | invoke apply                                                                          | `Preparing`      | Lock acquired first (`update.ts:395-429`); EEXIST → `LockedOut`, **unjournaled**    |
| 2   | `Preparing`     | local missing / no base / snapshot missing / invalid hash / fetch / map / scan throws | `Rejected`       | Temp cleaned `update.ts:344-347`; apply journals `prepare-failed`; check throws too |
| 3   | `Preparing`     | dangling `update-started` hash ≠ upstreamHash                                         | `Rejected`       | Fail-closed for check and apply (`update.ts:312-320`); probe A                      |
| 4   | `Preparing`     | check                                                                                 | `Checked`        | Read-only return; temp cleaned                                                      |
| 5   | `Preparing`     | apply + blocked (conflicts incl. clash details)                                       | `RefusedBlocked` | `update-refused{blocked}`; zero Library writes                                      |
| 6   | `Preparing`     | apply + acknowledgement required + not given                                          | `RefusedAck`     | `update-refused{acknowledgement-required}`; zero Library writes                     |
| 7   | `Preparing`     | apply + no upstreamChanges + baseHash = upstreamHash                                  | `AppliedNoOp`    | Post-apply hash returned; **no** journal entries                                    |
| 8   | `Preparing`     | apply, otherwise                                                                      | `Snapshotting`   | `ensureVerifiedSnapshot` before any Library write; failure → `PostGateFailed`       |
| 9   | `Snapshotting`  | verified                                                                              | `Reinspecting`   | `reinspectDestinations`; drift → `PostGateFailed`, nothing applied                  |
| 10  | `Reinspecting`  | destinations/sources/ancestors unchanged                                              | `IntentWritten`  | `update-started` appended (write-ahead)                                             |
| 11  | `IntentWritten` | —                                                                                     | `Mutating`       | Deletions deepest-first, then copies; dest dirs removed                             |
| 12  | `Mutating`      | kill/throw                                                                            | `PartialFailed`  | Dangling intent persists; lock released on throw, **stale on kill**                 |
| 13  | `Mutating`      | mutations done                                                                        | `Journaling`     | `update` completion appended                                                        |
| 14  | `Journaling`    | append throws                                                                         | `PartialFailed`  | Library mutated, base not advanced; same-upstream retry resumes                     |
| 15  | `Journaling`    | appended                                                                              | `Applied`        | Post-apply `localHash` returned; next invocation re-derives base from journal       |
| 16  | `PartialFailed` | retry, same upstreamHash                                                              | `Preparing`      | Resume converges (probe B)                                                          |
| 17  | `PartialFailed` | lock dir left by kill                                                                 | `LockedOut`      | Indefinite until manual `rm` of lock dir (probe C)                                  |

## Layer verdicts

| Layer             | Verdict             | Basis                                                                                        |
| ----------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| Structural        | **FAIL** (low only) | R-001 stale-lock dead end; all other states reachable, deterministic, no undeclared states   |
| Semantic / safety | **FAIL** (low only) | R-002…R-006 residuals; guards, atomicity, rehydration all fail closed                        |
| Verification      | **FAIL** (low only) | R-007: 110/110 green, but re-inspection abort + committed dangling-resume test still missing |

## Findings (residuals only; all low/info)

#### R-001: Stale lock is never reconciled (SM-007 residual)

- Severity: low
- Layer: structural
- Confidence: confirmed — code inspection plus runtime probe C
- Evidence: `owner.json` (pid/startedAt) is written at `update.ts:418-425` but never read anywhere; a kill while holding the lock leaves the directory forever, and every later apply refuses (`update.ts:411-414`) — probe C confirms even a dead-pid owner refuses indefinitely. Error message gives the lock path but no recovery instruction.
- Affected: `PartialFailed → LockedOut` (row 17)
- Impact: skill un-updatable until manual deletion.
- Recommendation: dead-pid/staleness check on EEXIST, or explicit "delete <lock> if no update is running" in the message.

#### R-002: Post-gate failures are unjournaled (SM-012 residual)

- Severity: low
- Layer: semantic
- Confidence: confirmed
- Evidence: lock refusal throws before the refusal-journaling path (`update.ts:515`); `ensureVerifiedSnapshot` and `reinspectDestinations` failures (`update.ts:582-591`) throw with no `update-refused` record. Mutation-loop failures are reconstructable via the dangling intent (credit), but snapshot/re-inspection aborts leave no persistent trace.
- Affected: `Snapshotting → PostGateFailed`, `Reinspecting → PostGateFailed` (rows 8–9)
- Impact: aborted post-gate failures leave no persistent refusal record for reconstruction.
- Recommendation: wrap the post-prepare section so these append `update-refused` with reason `snapshot-failed` / `destination-changed`.

#### R-003: Orphan snapshot staging dirs after a kill (SM-006 residual)

- Severity: low
- Layer: semantic
- Confidence: confirmed
- Evidence: staging cleanup runs only on caught errors (`install.ts:261-264`); a process kill during `copyPristine` leaves `<hash>.staging-<pid>-<ts>` under `snapshots/` permanently. Target snapshot is unaffected; impact is litter only.
- Affected: `Snapshotting` (row 8) failure path
- Impact: leftover staging directories accumulate in the snapshot store.
- Recommendation: sweep stale `.staging-*` dirs in `ensureVerifiedSnapshot`.

#### R-004: Volatile-name divergence fails closed (SM-002 residual)

- Severity: low
- Layer: semantic
- Confidence: confirmed
- Evidence: maps/copy skip an entry if _either_ volatile list matches (`update.ts:82`, `install.ts:192`), while `hashTree` applies dir-list to dirs and file-list to files (`hash.ts:154,174,184,204`). A regular file named e.g. `node_modules`, or a directory named `metadata.json`, is excluded from maps/snapshot but included in `upstreamHash` → snapshot verification always fails with a cryptic message; update (and install) brick for that skill until renamed.
- Affected: `Preparing` classification, `Snapshotting` verification
- Impact: safe direction (fails closed), exotic trigger.
- Recommendation: type-aware volatile checks in the two walks to match `hashTree` exactly.

#### R-006: Residual TOCTOU window after re-inspection (SM-004 residual)

- Severity: low
- Layer: semantic
- Confidence: inferred — no repro run
- Evidence: re-inspection (`update.ts:450-501`) runs before the intent append and mutation loop; an external (non-prismctl) writer editing a later destination during the loop can still be silently overwritten — the lock only excludes prismctl applies. Window narrowed from the whole check→apply gap to seconds.
- Affected: `Reinspecting → IntentWritten → Mutating` (rows 9–11)
- Impact: narrow residual overwrite window against external concurrent edits.
- Recommendation: accept and document, or per-file compare-and-replace where the filesystem permits.

#### R-007: Two fixed transitions still have no committed tests

- Severity: low
- Layer: verification
- Confidence: confirmed
- Evidence: the re-inspection abort (SM-004) cannot be injected mid-invocation with current seams, and dangling-intent resume (SM-006) is probe-verified in this audit but not in the suite; a regression would not be caught. Mutation-loop mid-failure likewise inspection-only.
- Affected: rows 9, 12, 16
- Impact: regressions in re-inspection abort and crash-resume would go undetected by the suite.
- Recommendation: committed test simulating a dangling intent (crafted journal + partially applied tree, as probed); accept/document the rest.

#### R-005: Platform-dependent snapshot-path-occupied-by-file

- Severity: info
- Layer: semantic
- Confidence: confirmed win32 probe, inferred POSIX
- Evidence: probe D — win32 `rename` replaces the file, apply succeeds with correct snapshot. POSIX `rename(dir → existing file)` would fail — but pre-mutation, so fail-closed; retry impossible until manual removal.
- Affected: `Snapshotting` (row 8) pre-existing path anomaly
- Impact: platform-divergent outcome for a pre-existing file at a snapshot path.
- Recommendation: normalize by replacing a non-directory occupant explicitly before staging.

#### R-008: Explicit `--base-hash` provenance still form-only (SM-009 residual)

- Severity: info
- Layer: semantic
- Confidence: confirmed
- Evidence: `update.ts:155` returns any explicit hash; validity is only the sha256-shape check via `snapshotDirForHash` (`update.ts:225`). A hash from another skill's snapshot binds silently. Unchanged since the prior audit; accepted risk previously noted.
- Affected: `Preparing` base resolution (row 2)
- Impact: operator error can bind an unrelated snapshot when one exists.
- Recommendation: record/validate base provenance for explicit overrides.

## Cross-machine interactions

- **Install** shares the fixes: `ensureVerifiedSnapshot` (`install.ts:235-265`), staged local fetch (`install.ts:145-149`, basename preserved for name derivation), and the acknowledgement gate now via `requiresAcknowledgement`. R-003/R-004 apply equally there.
- **Journal:** new types `update-started` / `update-refused` are correctly non-base — `findBaseHash` filters to `install|delegated-import|update` (`update.ts:161-163`), so intent/refusal entries never become bases; completion `update` entries are format-identical to pre-fix.
- **Check path** now also refuses on a dangling intent with moved upstream (fail-closed, by design) but takes no lock — read-only, safe.

## Coverage and limitations

- Ran: `npm test` (110/110, exit 0, exact); runtime probes A–D (A/B/C pass; D shows win32 self-heal); git tree verified clean, no code edited.
- Not run this re-audit: typecheck/lint (exit 0 on identical tree at implementation time), fault injection (kill-during-mutation simulated via crafted journal + partial tree, probe B), concurrency repro (lock verified by committed test + probe C observable), POSIX paths (R-005 inferred), snapshot-rename race under concurrent same-hash writers (inferred only).
- Not verifiable: timer/callback behaviour (none exist); crash windows inside `cp` of a single file (atomicity is per-file only, resume covers it by inspection + probe).
- Inferred intent: single-writer expectation now realized by the lock; external-writer TOCTOU window (R-006) and POSIX rename behaviour (R-005) inferred from filesystem semantics, not reproduced.
- Audit date: 2026-12-16
