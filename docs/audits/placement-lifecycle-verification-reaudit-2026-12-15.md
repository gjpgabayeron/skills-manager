---
status: completed
date: 2026-12-15
---

# Placement Lifecycle — Verification Reaudit

**Overall: SOUND WITH MINOR RESERVATIONS** (original audit: UNSOUND) ·
Counts: 8 findings closed · 2 partially closed · 0 still open · 3 new
findings (0 high, 0 medium, 1 low, 2 info)

## Scope and method

This is a scoped verification reaudit, not a fresh full audit. It covers
the same aggregate unit as the original audit — the placement lifecycle
(Machine A physical placement, Machine B receipt, Machine C manifest/
fork, coupled via receipt persistence and content hash) — evaluated
against remediation commit `4489937` (`fix(core): make partial applies
rollback-safe`) on branch `feat/cli`. The original report is
[placement-lifecycle-state-machine-audit-2026-12-15.md](./placement-lifecycle-state-machine-audit-2026-12-15.md);
its finding IDs (SM-001…SM-010) are reused here.

Method: per-finding verification against post-fix code and tests, plus a
transition-diff pass over the four remediated modules for new states or
rows introduced by the fixes. Evidence commands run for this reaudit:
`npm test` → exit 0, 69 tests / 69 pass / 0 fail. Lint, typecheck, build,
and format gates were green at remediation time and were not re-run;
this reaudit changed no code.

## Verdicts on the original findings

| ID     | Was    | Now                  | Evidence                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | ------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | high   | **Closed**           | `src/core/receipts.ts:170,186-243` — the failed placement is recorded in the partial receipt; `created=true` only when the create landed the intended revision (`landedHere`), with its actual after-state, so rollback can remove it. Test: `test/core/receipts.test.ts:214`.                                                                                                      |
| SM-002 | medium | **Closed**           | Rollback journal entries carry `removedTargets` (`receipts.ts:440-451`); doctor's receipt fold honors them (`src/core/doctor.ts:101-134`), with pre-fix legacy entries excluding their whole receipt (safe direction). Receipts remain immutable; the journal is the rollback state. Test: `test/core/doctor.test.ts:213`.                                                          |
| SM-003 | high   | **Closed**           | Apply re-inspects each target immediately before creating and aborts on kind/hash change (`receipts.ts:175-185`); `createPlacement` refuses an occupied target (`src/core/placements.ts:61-64`). Test: `test/core/receipts.test.ts:259`.                                                                                                                                            |
| SM-004 | medium | **Partially closed** | Receipt starts `partial`, is written before the loop, journals `apply-started`, and flushes after every created placement (`receipts.ts:137,143-149,247`). Residual: a crash between a create landing and its flush still orphans that one placement — the window shrank from the whole apply to a single placement and cannot reach zero without per-placement write-ahead intent. |
| SM-005 | low    | **Closed**           | Doctor builds a seen-drift set (`name:hash`) from the journal and skips repeat snapshot+journal for the same drift (`doctor.ts:219-263`); the finding is still emitted. Test: `test/core/doctor.test.ts:180`.                                                                                                                                                                       |
| SM-006 | low    | **Closed**           | `adoptUnmanagedAsFork` journals `fork-adopt` when a new snapshot is created (`src/core/forks.ts:93-102`); idempotent re-adoption does not re-journal. Test: `test/core/forks.test.ts:44`.                                                                                                                                                                                           |
| SM-007 | low    | **Closed**           | `readReceipt` validates every entry's `name`, `targetPath`, and `created` (`receipts.ts:303-315`). A malformed `after` state fails safe at rollback (mismatch → skipped-drifted).                                                                                                                                                                                                   |
| SM-008 | info   | **Closed**           | Dead ternary removed; `stateFromExisting` is called with two arguments (`receipts.ts:153`).                                                                                                                                                                                                                                                                                         |
| SM-009 | medium | **Closed**           | Partial-apply transition now tested: failed placement recorded, rollback removes what landed (`test/core/receipts.test.ts:214`).                                                                                                                                                                                                                                                    |
| SM-010 | low    | **Partially closed** | Repeat rollback tested (`receipts.test.ts:304`); broken-link adoption rejection tested (`forks.test.ts:78`). Residual: the CLI `--adopt-conflicts` broken-link skip-note path remains untested.                                                                                                                                                                                     |

## Transition diff

Remediation-introduced behaviour, reconciled against every writer in
`receipts.ts`, `placements.ts`, `doctor.ts`, and `forks.ts`:

- Machine B (receipt) gains an explicit early `partial` state: the
  receipt file exists (empty entries) and an `apply-started` journal
  entry is written before the first placement; `complete` is set only
  after the loop. A crash-killed apply and a caught-failure apply both
  read `partial`; only the warning text distinguishes them.
- New journal event types: `apply-started`, `fork-adopt`, and the
  `removedTargets` field on `rollback` entries (`doctor-drift-snapshot`
  predates remediation). No undeclared states found.
- `createPlacement`'s occupancy guard treats any `lstat` failure as
  absence and proceeds; the subsequent create then fails on its own
  terms and is recorded as a failed entry. Safe direction.

## New findings

### R-001 — `apply-started` entries are never reconciled (low, semantic)

- **Evidence:** `receipts.ts:144-149` writes the entry; no reader
  consumes `apply-started` anywhere (`doctor.ts` fold reads only
  `rollback` and `doctor-drift-snapshot` types).
- **Impact:** an apply killed mid-loop leaves a `partial` receipt and an
  unmatched `apply-started`; nothing surfaces this distinction to the
  user beyond the receipt status.
- **Recommendation:** when convenient, have doctor report receipts whose
  status is `partial` and which have no terminal `apply` journal entry.

### R-002 — no-op entries skip the per-placement receipt flush (info, semantic)

- **Evidence:** `receipts.ts:154-169` — the no-op branch `continue`s
  past the flush at line 247.
- **Impact:** a crash mid-apply loses the no-op records. Harmless for
  rollback (`created=false` entries own nothing); noted for completeness.

### R-003 — legacy rollback entries over-exclude in doctor's fold (info, structural)

- **Evidence:** `doctor.ts:118-121` — a pre-fix `rollback` journal entry
  (no `removedTargets`) excludes its whole receipt from the owned set.
- **Impact:** placements from such a receipt that rollback deliberately
  left (drifted) are classified `diverged-copy` rather than `stale-copy`.
  Conservative direction: removed placements are never treated as owned.

## Layer verdicts

- **Structural: PASS** — residual R-003 is info-grade only.
- **Semantic/safety: PASS with reservations** — SM-004's residual crash
  window is now low-grade; R-001 (low) and R-002 (info) remain.
- **Verification: PASS with reservations** — SM-010's residual (one CLI
  note path) remains; all other previously untested transitions are
  covered and the suite is green (69/69).

No high or medium findings remain open. The two original high findings
(SM-001, SM-003) are closed with both code and test evidence.

## Limitations

Crash-window and time-of-check/time-of-use residuals are assessed by
code inspection; no fault injection was performed (same limitation as
the original audit). Findings are assessed against commit `4489937`
only; later commits require re-verification of affected rows.
