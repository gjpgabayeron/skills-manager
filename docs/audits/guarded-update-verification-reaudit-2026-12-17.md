---
status: completed
date: 2026-12-17
---

# Guarded update — closure verification re-audit

> **Overall result: SOUND within audited scope and evidence**
> (prior re-audit rollup: CONDITIONAL; original audit: UNSOUND)
> Closure: original SM-001…SM-012 → 7 closed · 5 partially/mostly closed (SM-002, SM-004, SM-009, SM-011, SM-012) · 0 unchanged open
> Prior residuals R-001…R-008 → 2 closed (R-001, R-003) · 6 still open (R-002, R-004, R-005, R-006, R-007, R-008)
> New residuals: 0 critical · 0 high · 0 medium · 2 low · 0 info (R-009, R-010)
> Open residual total: 6 low · 2 info (0 critical · 0 high · 0 medium)

## Scope and method

- Machine(s) audited: Guarded update per skill invocation — flag-cluster plus
  persisted/derived state (`Preparing`, write-ahead `update-started` intent,
  `update-refused`/`lock-refused` records, shared per-skill writer lock,
  verified snapshot staging, re-inspection, mutation, completion journaling).
- Audit unit: the guarded-update machine only, re-verified for closure at the
  current tree; a read-only closure re-audit, not a fresh full audit.
- Prior documents (IDs reused; relation stated where a residual carries over):
  - Original audit: [guarded-update-state-machine-audit-2026-12-16.md](./guarded-update-state-machine-audit-2026-12-16.md) — SM-001…SM-012.
  - Prior re-audit: [guarded-update-verification-reaudit-2026-12-16.md](./guarded-update-verification-reaudit-2026-12-16.md) — R-001…R-008.
- Baseline: branch `feat/cli`, clean tracked tree at commit `1722fe8`
  (`chore(release): prepare 0.1.0 metadata and changelog`). Post-re-audit
  changes evaluated: `f82022d`, `6100dd1` (shared skill-lock helper with
  stale-lock reclamation, security skip counts/journal fields in
  `update-started`/`update-refused`/`update`, hash read/copy error-policy
  alignment). The security-scan, skill-lock, and hashing machines remain
  neighbouring audits; they are inspected here only as dependency contracts.
- Boundary — included: `checkGuardedUpdate` / `applyGuardedUpdate`
  (`src/core/update.ts`), and direct dependencies as they affect update
  transitions: `acquireSkillLock` (`src/state/skill-lock.ts`),
  `journal.ts`, `hash.ts`, `security-flags.ts`, `fetchSkillSource` /
  `copyPristine` / `ensureVerifiedSnapshot` / `cleanupStaleStaging`
  (`src/sources/install.ts`), `paths.ts`, and `test/core/update.test.ts`
  plus dependency tests cited as evidence.
- Boundary — excluded: placement lifecycle, forks, doctor, CLI rendering
  beyond pass-through and security-summary formatting, scanner internals as
  a standalone machine, install/delegated lifecycle except as shared-lock,
  shared-journal, and shared-helper interactions.
- External dependencies: filesystem Library/snapshot/journal stores; upstream
  git/local sources; operator (CLI user) edits files externally; no timers or
  callbacks.
- Source-of-truth hierarchy used: spec FR-018/FR-019/FR-020 + SC-003 in
  `docs/specs/skills-manager-v1.md` > tests > code patterns (inferred intent
  labelled).
- Evidence commands run: orchestrator ran `npm test` on this exact tree
  immediately before this re-audit: **257 tests, 256 pass, 0 fail, 1 skipped
  (platform-conditional), exit 0, duration_ms 7375.1623**. This re-audit ran
  no other test/typecheck/lint/format/build command (read, grep, `git show`,
  `git status`, `git log` only; concurrent runs collide on `dist-test`).
- Searched: `src/`, `test/`, `docs/audits/`, `docs/specs/` references, git
  history/diffs `ba50308..1722fe8` for the boundary files.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals,
  third-party internals.

## Closure verdicts

### Original findings SM-001…SM-012

| ID     | Prior severity | Current status                              | Evidence (current tree)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | -------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | high           | **Closed**                                  | Clash detection `src/core/update.ts:289-317`; deepest-first deletion loop `:595-601`; directory-occupant removal `:604-608`; tests `test/core/update.test.ts:300-348` (both type-replacement directions), `:350-375` (clash blocks with zero writes).                                                                                                                                                                                                                                                                 |
| SM-002 | medium         | **Partially closed** → R-004                | `buildFileMap` `src/core/update.ts:77-130` and `copyPristine` `src/sources/install.ts:192-251` now mirror `hashTree`'s symlink/escape/cycle contract and propagate non-missing target errors with cause (`update.ts:95-106`, `install.ts:215-226`; hash contract `src/core/hash.ts:213-311`, read-time containment `:350-362`); `contentDigest` hashes raw CRLF-normalized bytes, no UTF-8 decode (`update.ts:44-64`). Residual volatile-name either-list divergence remains (R-004).                                 |
| SM-003 | low            | **Closed**                                  | Already-current no-op early return `src/core/update.ts:540-548`; test `test/core/update.test.ts:377-425` asserts a second reapply appends neither `update` nor `update-started` entry.                                                                                                                                                                                                                                                                                                                                |
| SM-004 | high           | **Partially closed** → R-006                | `localMap` retained in prepared state `src/core/update.ts:157-163`; `reinspectDestinations` `:424-475` re-verifies destination digests/types, copy source digests, and ancestor types before mutation; local sources staged by `fetchSkillSource` `src/sources/install.ts:144-175`; re-inspection abort still untested (R-007); narrow external-writer TOCTOU remains (R-006).                                                                                                                                        |
| SM-005 | high           | **Closed**                                  | `ensureVerifiedSnapshot` `src/sources/install.ts:290-321` verifies an existing snapshot by hash (`:300`), removes a mismatching/partial one (`:303-305`), stages, verifies `hashTree` (`:307-315`), then renames (`:316`); called before any Library mutation `src/core/update.ts:557-561`; test `test/core/update.test.ts:427-445`.                                                                                                                                                                                  |
| SM-006 | medium         | **Closed** (staging litter successor R-009) | Write-ahead `update-started` intent `src/core/update.ts:571-590`; dangling-intent detection `:196-226` and moved-upstream fail-closed refusal `:327-335`; completion append `:613-632`. Staging-orphan litter residual from the prior re-audit is closed with a narrower successor R-009.                                                                                                                                                                                                                             |
| SM-007 | medium         | **Closed**                                  | Per-skill shared lock `src/state/skill-lock.ts:300-388` invoked at `src/core/update.ts:489` and released `:642-644`; dead-pid and expired ownerless stale locks are reclaimed under an owner-token reclaim marker (`skill-lock.ts:144-156`, `:194-215`, `:322-362`); lock refusal journaled `lock-refused` (`:247-279`); concurrent-apply refusal test `test/core/update.test.ts:512-536`; stale-lock reclaim tests `test/state/skill-lock.test.ts:137-162`, `test/sources/install.test.ts:563-582`. R-001 is closed. |
| SM-008 | low            | **Closed**                                  | Post-apply Library hash recomputed `src/core/update.ts:634-638` and on no-op `:544-547`; test `test/core/update.test.ts:487-510`.                                                                                                                                                                                                                                                                                                                                                                                     |
| SM-009 | low            | **Partially closed** → R-008                | Torn final journal line tolerated `src/state/journal.ts:54-92`; best-effort fsync `:25-34`; test `test/core/update.test.ts:447-464`. Explicit `--base-hash` is still form/shape-only (`update.ts:170`; `src/state/paths.ts:68-72`) with no provenance binding → R-008.                                                                                                                                                                                                                                                |
| SM-010 | low            | **Closed**                                  | `SecurityScanResult` carries `complete` and `skipped` `src/core/security-flags.ts:28-58`; result assembly `:353-396`; `requiresAcknowledgement` covers high risk or incomplete scan `:403-405`; update gate `src/core/update.ts:515-536`; tests `test/core/update.test.ts:190-252` (high risk + skip counts), `:538-589` (incomplete scan cap). Scanner internals stay outside this boundary.                                                                                                                         |
| SM-011 | medium         | **Mostly closed** → R-007                   | `test/core/update.test.ts:70-589` now has 15 tests mapped below; suite green (257 tests, 256 pass, 0 fail, 1 skipped). Dangling-intent resume/moved-upstream refusal and re-inspection drift abort still lack committed tests → R-007.                                                                                                                                                                                                                                                                                |
| SM-012 | low            | **Partially closed** → R-002                | `update-refused` best-effort journaling `src/core/update.ts:393-403`, used for prepare failures `:495-499`, blocked `:503-510`, acknowledgement `:519-527`; lock refusal journaled `lock-refused` `src/state/skill-lock.ts:247-262`; tests `test/core/update.test.ts:213-220`, `:466-485`, `:557-564`. Post-gate failures (snapshot verification, re-inspection) still throw unjournaled → R-002; blocked refusal omits scan fields → R-010.                                                                          |

### Prior residuals R-001…R-008

| ID    | Prior severity | Current status               | Evidence (current tree)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----- | -------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-001 | low            | **Closed**                   | `acquireSkillLock` classifies stale locks by dead owner pid or expired ownerless grace (`src/state/skill-lock.ts:144-149`), reclaims under a token-owned `.reclaim` marker (`:194-215`, `:322-362`), fails closed on marker contention (`:339-341`), and verifies token before removing the lock (`:351-354`); update uses it at `src/core/update.ts:489`; tests `test/state/skill-lock.test.ts:107-162`, `:201-275`, `test/sources/install.test.ts:563-582`. Lock refusal now journaled (`skill-lock.ts:247-279`). |
| R-002 | low            | **Still open** (narrowed)    | Lock refusal now records `lock-refused` (`src/state/skill-lock.ts:247-279`). `ensureVerifiedSnapshot` (`src/core/update.ts:557-561`) and `reinspectDestinations` (`:566`) failures still escape the inner `try { ... } finally { rm tempRoot }` (`:502-641`) with no `update-refused` record.                                                                                                                                                                                                                       |
| R-003 | low            | **Closed** → successor R-009 | `ensureVerifiedSnapshot` calls `cleanupStaleStaging(dirname(snapshotDir), stagingPrefix(expectedHash))` (`src/sources/install.ts:295`, helper `:261-288`); dead-pid snapshot staging cleanup asserted by `test/sources/install.test.ts:419-466`. Sweep scope is limited to the target hash prefix (R-009).                                                                                                                                                                                                          |
| R-004 | low            | **Still open**               | `buildFileMap` `src/core/update.ts:88` and `copyPristine` `src/sources/install.ts:207` skip an entry if _either_ volatile predicate matches; `hashTree` applies dir-list to directories/symlink-to-dirs and file-list to files/symlink-to-files (`src/core/hash.ts:252`, `:273`, `:283`, `:304`). Fails closed (snapshot verification mismatch), exotic trigger.                                                                                                                                                    |
| R-005 | info           | **Still open**               | `ensureVerifiedSnapshot` treats a non-directory occupant at the snapshot path as absent (`src/sources/install.ts:296-305`) and renames staging onto it (`:316`) without explicit removal; platform-divergent outcome (prior win32 probe D; POSIX inferred) unchanged.                                                                                                                                                                                                                                               |
| R-006 | low            | **Still open** (inferred)    | `reinspectDestinations` completes before the intent append `src/core/update.ts:571-590` and mutation loop `:595-611`; an external writer editing a later destination/source during the loop can still be overwritten; the lock excludes prismctl writers only. Hash read path narrowed separately (`src/core/hash.ts:145-156`, `:350-362`); update re-inspection still uses path-based `readFile`/`lstat`.                                                                                                          |
| R-007 | low            | **Still open**               | No committed test exercises dangling-intent mismatch refusal (`src/core/update.ts:327-335`) or same-upstream resume of a partially applied tree, nor `reinspectDestinations` drift abort (`:424-475`). Grep across `test/` finds no update dangling-intent or re-inspection-abort test (install has its own dangling-started test at `test/sources/install.test.ts:419-466`).                                                                                                                                       |
| R-008 | info           | **Still open**               | `findBaseHash` returns any explicit base string immediately (`src/core/update.ts:170`); the hash is only sha256-shape checked by `snapshotDirForHash` (`src/state/paths.ts:68-72`). Install now records local source provenance (`src/sources/install.ts:666-670`) but update does not bind or validate explicit base provenance. Accepted risk from prior audits.                                                                                                                                                  |

## Reconstructed post-fix state machine

### Guarded update (at `1722fe8`)

```mermaid
stateDiagram-v2
    [*] --> AcquiringLock: apply invoked
    AcquiringLock --> LockedOut: lock EEXIST fresh/live owner or marker contention<br/>(lock-refused journaled)
    AcquiringLock --> Preparing: lock acquired<br/>(stale dead-pid / expired ownerless lock reclaimed)
    Preparing --> Rejected: local/base/snapshot/fetch/map/scan failure<br/>(apply journals prepare-failed)
    Preparing --> Rejected: dangling intent, upstream moved<br/>(check and apply fail closed)
    Preparing --> Checked: check event (no lock)
    Preparing --> RefusedBlocked: apply, blocked (incl. type clash) / update-refused{blocked}
    Preparing --> RefusedAck: acknowledgement required, not given / update-refused{acknowledgement-required}
    Preparing --> AppliedNoOp: no upstreamChanges and baseHash = upstreamHash
    Preparing --> Snapshotting: apply, otherwise / ensureVerifiedSnapshot
    Snapshotting --> PostGateFailed: verification failure (Library untouched, unjournaled)
    Snapshotting --> Reinspecting: snapshot verified
    Reinspecting --> PostGateFailed: destination/source drift (Library untouched, unjournaled)
    Reinspecting --> IntentWritten: update-started appended (write-ahead, security fields)
    IntentWritten --> Mutating: deletions deepest-first, then copies
    Mutating --> PartialFailed: kill or throw (dangling intent persists, stale lock on kill)
    Mutating --> Journaling: append update completion
    Journaling --> PartialFailed: append throws (Library mutated, base not advanced)
    Journaling --> Applied: post-apply localHash returned
    PartialFailed --> AcquiringLock: next invocation resumes same upstream revision<br/>(dead-pid stale lock reclaimed)
    Checked --> [*]
    RefusedBlocked --> [*]
    RefusedAck --> [*]
    Rejected --> [*]
    LockedOut --> [*]
    PostGateFailed --> [*]
    AppliedNoOp --> [*]
    Applied --> [*]
```

All transitions are `confirmed` from code; crash timing/resume and POSIX
behaviour are inspection-inferred where noted in the table. `PostGateFailed`
and `LockedOut` are per-invocation terminals; `PartialFailed` is an
observable condition (mutated Library and/or dangling intent), recovered by a
later invocation.

| #   | From                           | Event / guard                                                                                 | To               | Effects / side effects                                                                                                                                           | Evidence                                                          |
| --- | ------------------------------ | --------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | `[*]`                          | invoke apply                                                                                  | `AcquiringLock`  | `acquireSkillLock` creates lock dir or reclaims stale dead-pid/expired ownerless lock; contended refusal journals `lock-refused`; owner-write failure rolls back | `src/core/update.ts:489`; `src/state/skill-lock.ts:300-388`       |
| 2   | `AcquiringLock`                | lock unavailable (fresh/live owner, reclaim contention, or already reclaimed once)            | `LockedOut`      | throws "already in progress"; `lock-refused` record; no Library writes                                                                                           | `src/state/skill-lock.ts:316-341`, `:247-279`; `update.ts:489`    |
| 3   | `AcquiringLock`                | lock acquired                                                                                 | `Preparing`      | `owner.json` written with pid/startedAt/token; stale reclaim marker swept best-effort                                                                            | `src/state/skill-lock.ts:364-377`                                 |
| 4   | `Preparing`                    | local missing/not dir, no base, invalid hash, snapshot missing/not dir, fetch/map/scan throws | `Rejected`       | temp root cleaned; apply journals `update-refused{prepare-failed}`; check throws without journal                                                                 | `src/core/update.ts:231-363`, `:491-501`                          |
| 5   | `Preparing`                    | dangling `update-started` upstream hash ≠ current upstreamHash                                | `Rejected`       | fail-closed for check and apply with resume instruction; apply journals `prepare-failed` detail                                                                  | `src/core/update.ts:196-226`, `:327-335`                          |
| 6   | `Preparing`                    | check event                                                                                   | `Checked`        | read-only return; temp cleaned; takes no lock                                                                                                                    | `src/core/update.ts:377-386`                                      |
| 7   | `Preparing`                    | apply + blocked (conflicts incl. type clash)                                                  | `RefusedBlocked` | `update-refused{blocked}` (conflicts, hashes); zero Library writes                                                                                               | `src/core/update.ts:289-317`, `:503-514`                          |
| 8   | `Preparing`                    | apply + acknowledgement required + not given                                                  | `RefusedAck`     | `update-refused{acknowledgement-required}` incl. flags/scanComplete/skipped; zero Library writes                                                                 | `src/core/update.ts:515-536`                                      |
| 9   | `Preparing`                    | apply + no `upstreamChanges` + `baseHash === upstreamHash`                                    | `AppliedNoOp`    | returns post-apply `localHash`; no data-layout/snapshot/journal writes                                                                                           | `src/core/update.ts:540-548`                                      |
| 10  | `Preparing`                    | apply, otherwise                                                                              | `Snapshotting`   | `ensureDataLayout`; `ensureVerifiedSnapshot` sweeps stale staging for target hash, verifies existing or stages/hash-verifies/renames                             | `src/core/update.ts:550-561`; `src/sources/install.ts:290-321`    |
| 11  | `Snapshotting`                 | snapshot cannot be verified/staged (source drift, copy error)                                 | `PostGateFailed` | throws before any Library write; temp cleaned; lock released; no refusal journal record (R-002)                                                                  | `src/core/update.ts:557-561`, `:639-644`                          |
| 12  | `Snapshotting`                 | snapshot verified                                                                             | `Reinspecting`   | `reinspectDestinations` re-checks destination digests/types, source digests, ancestor types                                                                      | `src/core/update.ts:563-566`, `:424-475`                          |
| 13  | `Reinspecting`                 | any drift detected                                                                            | `PostGateFailed` | throws "changed … nothing applied"; zero Library writes to this point; unjournaled (R-002)                                                                       | `src/core/update.ts:424-475`                                      |
| 14  | `Reinspecting`                 | destinations/sources/ancestors unchanged                                                      | `IntentWritten`  | `update-started` appended with upstreamHash/baseHash/changes/snapshotDir/security fields                                                                         | `src/core/update.ts:571-590`                                      |
| 15  | `IntentWritten`                | —                                                                                             | `Mutating`       | deletions sorted deepest-first with `rm force`; copies `mkdir` parent, remove directory occupant, `cp dereference`                                               | `src/core/update.ts:595-611`                                      |
| 16  | `Mutating`                     | throw or process kill mid-loop                                                                | `PartialFailed`  | earlier mutations may have landed; dangling intent persists; throw path releases lock, kill leaves stale lock reclaimed next run                                 | `src/core/update.ts:595-611`, `:642-644`; `skill-lock.ts:144-149` |
| 17  | `Mutating`                     | loop completes                                                                                | `Journaling`     | `update` completion appended with base/upstream hashes, changes, snapshotDir, security fields                                                                    | `src/core/update.ts:613-632`                                      |
| 18  | `Journaling`                   | append throws                                                                                 | `PartialFailed`  | Library mutated, base not advanced; dangling intent; same-upstream retry resumes                                                                                 | `src/core/update.ts:613-632`                                      |
| 19  | `Journaling`                   | append completes                                                                              | `Applied`        | returns check with post-apply `localHash`; lock released in finally; next invocation re-derives base                                                             | `src/core/update.ts:634-644`                                      |
| 20  | `PartialFailed`                | next invocation, same upstream revision                                                       | `Preparing`      | dangling intent matches upstreamHash; fresh lock reclaimed if prior process dead; re-prepare/re-verify/resume                                                    | `src/core/update.ts:196-226`, `:327-335`; `skill-lock.ts:300-362` |
| 21  | `PartialFailed`                | next invocation, different upstream revision                                                  | `Rejected`       | fail-closed refusal naming dangling and current upstream hashes (row 5)                                                                                          | `src/core/update.ts:327-335`                                      |
| 22  | `LockedOut` / `PostGateFailed` | —                                                                                             | `[*]`            | per-invocation terminal; next invocation restarts from `AcquiringLock`                                                                                           | `src/core/update.ts:489-644`                                      |

Fixpoint check: blocked and unacknowledged applies journal refusals before any
data-layout write; snapshot verification and re-inspection precede the
write-ahead intent and all Library mutation; no-op applies leave no journal
entries; every throw path cleans the temp root and releases the lock.
Post-gate failures are fail-closed but unjournaled (R-002); stale-lock dead
ends are closed by reclamation (SM-007/R-001).

## Layer verdicts

| Layer             | Verdict  | Basis                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structural        | **PASS** | All states/transitions reachable and deterministic; stale-lock dead end closed by `skill-lock.ts:144-156`, `:300-362`; state×event pairs classified; no undeclared state; remaining open findings are low/info semantic or verification items.                                                                                                                                         |
| Semantic / safety | **PASS** | Guards, write-ahead ordering, snapshot verification, re-inspection, and journal tolerance hold in the inspected code/tests; remaining residuals R-002, R-004, R-005, R-006, R-008, R-009 are low/info only; no critical/high/medium defect found.                                                                                                                                      |
| Verification      | **PASS** | 15 update tests (`test/core/update.test.ts:70-589`) plus dependency tests cover basic apply/block/delete/convergent/high-risk/no-op/type-clash/partial-snapshot/torn-journal/refusal/post-apply-hash/lock-refusal/incomplete-scan; suite evidence: 257 tests, 256 pass, 0 fail, 1 skipped (platform-conditional), exit 0; remaining test/observability gaps are R-007 and R-010 (low). |

Overall rollup: **SOUND within audited scope and evidence** — no critical,
high, or medium finding remains open or was newly introduced; all open
residuals are low or info. Timer/callback check: N/A — no timers or callbacks
exist in `src/core/update.ts`.

Test-to-transition coverage (current `test/core/update.test.ts`):
rows 3–4 basic apply/local-kept `:70-105`; rows 4/7 block + refusal `:107-132`,
`:466-485`; rows 10/15 upstream deletion + local deletion kept `:134-159`;
row 9 convergent (non-no-op base advance) `:161-188`; rows 8/14 high-risk
refusal/acknowledgement + journal security fields `:190-252`; rows 4/5
missing base/snapshot/invalid hash `:254-298`; rows 10–17 file↔directory
replacements `:300-348`; row 7 clash block `:350-375`; rows 9/14–17 no-op
reapply + `update-started` fields `:377-425`; row 10 partial snapshot repair
`:427-445`; row 4 torn journal base resolution `:447-464`; row 19 post-apply
hash `:487-510`; row 2 concurrent lock refusal `:512-536`; rows 8/14
incomplete-scan acknowledgement + journal fields `:538-589`; check-only CLI
surface `test/cli/sources.test.ts:58-95`. Uncovered: row 5 split into dangling
refusal/resume (R-007), row 13 drift abort (R-007), row 18 journal-append
failure (inspection only).

## Residual findings (still open and new)

New residuals continue at R-009; prior still-open residuals keep their
original IDs (R-002, R-004, R-005, R-006, R-007, R-008 from the 2026-12-16
re-audit) so numbering never collides with that document. All findings below
are low or info; no critical/high/medium finding is open.

### Structural findings

None.

### Semantic / safety findings

#### R-002: Post-gate failures are still unjournaled (prior residual, narrowed; SM-012 residual)

- Severity: low
- Origin: prior re-audit R-002 (still open, narrowed)
- Confidence: confirmed — code inspection
- Evidence: lock refusal now records `lock-refused` (`src/state/skill-lock.ts:247-279`), and prepare/blocked/acknowledgement refusals journal `update-refused` (`src/core/update.ts:495-527`). `ensureVerifiedSnapshot` (`update.ts:557-561`) and `reinspectDestinations` (`update.ts:566`, `:424-475`) failures throw inside the inner `try` whose only handler is `finally` temp cleanup (`update.ts:502-641`, cleanup `:639-641`), so no refusal record exists for snapshot-verification or destination/source drift aborts.
- Affected: transition rows 11, 13 (`Snapshotting → PostGateFailed`, `Reinspecting → PostGateFailed`)
- Impact: aborted post-gate failures leave no persistent trace for after-the-fact reconstruction, unlike prepare/blocked/acknowledgement/lock refusals.
- Recommendation: wrap the post-prepare section to append `update-refused` with reasons such as `snapshot-failed` and `destination-changed` while preserving best-effort semantics.

#### R-004: Volatile-name handling still diverges between map/copy walks and `hashTree` (prior residual; SM-002 residual)

- Severity: low
- Origin: prior re-audit R-004 (still open)
- Confidence: confirmed — code inspection
- Evidence: `src/core/update.ts:88` and `src/sources/install.ts:207` skip an entry if either `isVolatileDirName` or `isVolatileFileName` matches; `src/core/hash.ts:252`, `:273`, `:283`, `:304` apply the dir list only to directories/symlink-to-dirs and the file list only to files/symlink-to-files. A regular file named e.g. `node_modules`, or a directory named `metadata.json`, is excluded from maps/snapshot but included in `upstreamHash`, so snapshot verification fails closed with a mismatch.
- Affected: transition rows 4, 10–11 (`Preparing` classification, `Snapshotting` verification)
- Impact: safe direction (fails closed) but an exotic valid-named entry bricks updates until renamed.
- Recommendation: make the map/copy volatile checks type-aware exactly like `hashTree`.

#### R-006: Residual external-writer TOCTOU window after re-inspection (prior residual; SM-004 residual)

- Severity: low
- Origin: prior re-audit R-006 (still open)
- Confidence: inferred — code ordering; no concurrent reproduction run
- Evidence: `reinspectDestinations` (`src/core/update.ts:424-475`) completes before `update-started` (`:571-590`) and the mutation loop (`:595-611`); it uses path-based `lstat`/`readFile` (not `O_NOFOLLOW`). A non-prismctl writer changing a later destination or local source during the loop can still be overwritten; the per-skill lock excludes prismctl applies only. Hash reads narrowed their own window (`src/core/hash.ts:145-156`, `:350-362`), not update mutation.
- Affected: transition rows 12–15 (`Reinspecting → IntentWritten → Mutating`)
- Impact: narrow residual overwrite window against external concurrent edits.
- Recommendation: accept and document, or use per-file compare-and-replace/create-exclusive where the platform permits.

#### R-009: Stale staging sweep is scoped to the target hash prefix (new; successor to closed R-003)

- Severity: low
- Origin: new (successor to prior R-003)
- Confidence: confirmed — code inspection
- Evidence: `ensureVerifiedSnapshot` calls `cleanupStaleStaging(dirname(snapshotDir), stagingPrefix(expectedHash))` (`src/sources/install.ts:295`); `cleanupStaleStaging` (`:273-288`) filters via `stagingPid` (`:261-266`), which requires `stagingPrefix(parsed.base) === prefix`, and skips `process.pid`/alive pids (`:285`). A kill during `copyPristine` for hash X leaves `X.staging-<deadpid>-<ts>`; it is removed only if a later operation calls `ensureVerifiedSnapshot` for exactly hash X (test `test/sources/install.test.ts:419-466` covers that case). Orphans for never-revisited hashes, and orphans whose pid value is later reused by a live process, persist.
- Affected: transition row 10–11 (`Snapshotting` / `PartialFailed` staging failure path)
- Impact: leftover staging directories still accumulate in the snapshot store in the non-revisited-hash case; target snapshot correctness is unaffected (litter only).
- Recommendation: sweep any dead-pid staging entry in the snapshots directory (not only the current hash prefix) during `ensureVerifiedSnapshot`, or document the narrower sweep.

#### R-005: Platform-dependent snapshot-path-occupied-by-file (prior residual unchanged)

- Severity: info
- Origin: prior re-audit R-005 (still open)
- Confidence: confirmed win32 probe in prior audit, inferred POSIX
- Evidence: `ensureVerifiedSnapshot` treats a non-directory occupant at the snapshot path as absent (`src/sources/install.ts:296-305`) and renames the staged directory onto it (`:316`) without explicit removal. Prior win32 probe D showed rename replaces the file and apply succeeds; POSIX `rename(dir → existing file)` is inferred to fail pre-mutation (fail-closed), leaving retry blocked until manual removal.
- Affected: transition rows 10–11 (`Snapshotting` pre-existing path anomaly)
- Impact: platform-divergent outcome for a pre-existing regular file at a snapshot path; no Library corruption.
- Recommendation: explicitly remove a non-directory snapshot-path occupant before staging/rename.

#### R-008: Explicit `--base-hash` provenance is still form-only (prior residual; SM-009 residual)

- Severity: info
- Origin: prior re-audit R-008 (still open)
- Confidence: confirmed — code inspection; accepted risk previously noted
- Evidence: `findBaseHash` returns any explicit hash immediately (`src/core/update.ts:170`); validity is only sha256 shape via `snapshotDirForHash` (`src/state/paths.ts:68-72`). A hash from another skill's snapshot binds silently. Install now records local provenance (`src/sources/install.ts:666-670`), but update neither records nor validates base provenance for explicit overrides.
- Affected: transition row 4 base resolution (`Preparing`)
- Impact: operator error can bind an unrelated snapshot when one exists.
- Recommendation: record and validate base provenance (skill/source) for explicit overrides, or keep documented as an accepted operator assertion.

### Verification findings

#### R-007: Dangling-intent resume/refusal and re-inspection abort still have no committed tests (prior residual; SM-011 residual)

- Severity: low
- Origin: prior re-audit R-007 (still open)
- Confidence: confirmed — test inventory and grep
- Evidence: `test/core/update.test.ts:70-589` has 15 tests and now asserts intent/refusal/completion security fields, but no test constructs a dangling `update-started` intent to exercise same-upstream resume or moved-upstream refusal (`src/core/update.ts:196-226`, `:327-335`), and no test injects drift between preparation and `reinspectDestinations` (`:424-475`) to assert the zero-write abort. Grep across `test/` finds no update dangling-intent or re-inspection-abort test; the analogous install double has a dangling-started test only (`test/sources/install.test.ts:419-466`).
- Affected: transition rows 5, 13, 20–21
- Impact: regressions in crash recovery (SM-006), moved-upstream fail-closed refusal, or re-inspection abort (SM-004) would not be caught by the suite.
- Recommendation: add a crafted-journal/partial-tree update resume and moved-upstream refusal test, and a re-inspection drift test that asserts nothing was applied.

#### R-010: Blocked update refusal journal omits security scan summary (new)

- Severity: low
- Origin: new (introduced in scope by the 6100dd1 journal-field additions, which covered acknowledgement refusals and accepted/intent entries)
- Confidence: confirmed — code and test inspection
- Evidence: `prepareUpdate` runs `scanSkillFolder` before blocked/ack classification (`src/core/update.ts:319`). The blocked refusal journal entry (`update.ts:503-510`) records `reason`, `name`, `baseHash`, `upstreamHash`, `conflicts` but no `flags`, `scanComplete`, `skipped`, `highRisk`, or `flagCounts`; the acknowledgement refusal (`:519-527`) records `flags`, `scanComplete`, `skipped`; accepted/intent entries (`:585-589`, `:627-631`) record the full security set. Tests assert `skipped` only for acknowledgement refusals (`test/core/update.test.ts:213-220`, `:557-564`); blocked refusal test asserts only `reason` (`:466-485`).
- Affected: transition row 7 (`Preparing → RefusedBlocked`)
- Impact: after the fact, a blocked update refusal cannot show whether its upstream scan was complete or skipped binary/oversize/link entries, weakening refusal reconstruction alongside R-002.
- Recommendation: include the security summary fields (at least `scanComplete`, `skipped`, `flagCounts`) on blocked refusal records and assert them in the blocked-refusal test, or document the omission as intentional.

## Cross-machine interactions

- **Skill lock shared by update, install, and delegated import:** `acquireSkillLock` (`src/state/skill-lock.ts:300-388`) is now shared; update holds it across prepare/apply (`src/core/update.ts:489`, release `:643`), install/importFetchedSkill at `src/sources/install.ts:461`, release `:574`. Same-name install, delegated import, and guarded update serialize on `.update-<sha256(name)[0..16]>.lock`; stale dead-pid locks are reclaimed under an owned `.reclaim` marker. Refusals journal `lock-refused` (non-base).
- **Journal bus:** `findBaseHash` still filters base entries to `install | delegated-import | update` (`src/core/update.ts:175-181`), and `findDanglingUpdateIntent` reads only `update-started`/`update` (`:196-226`). `update-started`, `update-refused`, `install-refused`, and `lock-refused` never become bases. Refusal/install/update security fields (`flagCounts`, `highRisk`, `scanComplete`, `acknowledgedRisk`, `skipped`) are now recorded across install (`install.ts:683-687`), delegated import (`delegated.ts:85-89`), and update intent/completion (`update.ts:585-589`, `:627-631`), with update acknowledgement refusals (`:525-526`); blocked update refusals omit them (R-010).
- **Hash/copy alignment:** `buildFileMap` (`update.ts:77-130`) and `copyPristine` (`install.ts:192-251`) now propagate non-missing symlink inspection/realpath errors with cause like `hashTree` (`hash.ts:229-250`), closing the non-ENOENT policy divergence tracked by the hashing audit; `hashTree` additionally does a read-time containment re-check (`hash.ts:350-362`) not mirrored in the two walk helpers, and the volatile type-aware divergence remains (R-004).
- **Security scanner:** scanner skips binary/oversize/link entries with `skipped` counts and marks incomplete only on unreadable entries/flag cap (`src/core/security-flags.ts:28-58`, `:389-405`); update gates on `requiresAcknowledgement` (`update.ts:515-536`) and CLI summary formats skipped counts (`src/cli/format.ts:139-185`, called at `src/cli/commands/update.ts:105`).
- **Snapshot store:** update stages/verifies via `ensureVerifiedSnapshot` (`install.ts:290-321`), shared with install; stale staging sweep is per-target-hash (R-009). Fork adopt verifies snapshot hashes independently (`src/core/forks.ts`), outside this boundary.

## Coverage and limitations

- Not verifiable in this read-only re-audit: crash/kill timing, concurrent-writer interleavings, and local-source mid-apply mutation were assessed by code inspection and prior-audit probes; no new fault injection or concurrency reproduction was run. POSIX-specific paths (R-005, `O_NOFOLLOW`, rename semantics) were not runtime-probed here.
- Prior probes cited from the 2026-12-16 re-audit (not re-run here): moved-upstream refusal on dangling intent, same-upstream resume after simulated mid-apply crash, stale lock with dead-pid owner refusal, and win32 snapshot-path-occupied-by-file. The first is now superseded by stale-lock reclamation (R-001 closed).
- Inferred intent: single-writer expectation now realized by the shared lock; external-writer TOCTOU window (R-006) and POSIX rename behaviour (R-005) inferred from filesystem semantics, not reproduced. Scanner skipped-content policy (binary/oversize counted, not gating unless cap/unreadable) is treated as deliberate per `src/core/security-flags.ts:232-242` and the 2026-12-16 security-scan re-audit.
- Commands not run in this re-audit: `npm test`, typecheck, lint, format, and build were intentionally not run (orchestrator ran `npm test` on this exact tree immediately prior: 257 tests, 256 pass, 0 fail, 1 skipped platform-conditional, exit 0, duration_ms 7375.1623). No code, test, config, or existing doc was edited; only this audit document was created.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals; scanner/lock/hash standalone state machines are audited separately and only their dependency contracts were checked.
- Audit date: 2026-12-17
