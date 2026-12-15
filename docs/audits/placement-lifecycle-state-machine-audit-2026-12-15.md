---
status: completed
date: 2026-12-15
---

# Placement lifecycle state machine audit

> **Overall result: UNSOUND**
> Findings: 0 critical · 2 high · 3 medium · 4 low · 1 info

## Audit scope and method

- Machine(s) audited: Placement lifecycle aggregate — (A) physical placement target, (B) apply receipt/rollback, (C) manifest assignment + adopt-as-Fork. Forms: enum-status-driven + persisted lifecycle + flag-cluster. No explicit FSM exists in `src/`.
- Audit unit: user-selected tightly-coupled set (candidates 1, 2, 3, 5, 6, 10 from detection), coupled via the receipt as shared persistence and content hash as join key.
- Boundary — included: `src/core/plan.ts`, `receipts.ts`, `placements.ts`, `forks.ts`, `manifest.ts`, `doctor.ts` (classification), snapshot/journal state in `src/state/`.
- Boundary — excluded: guarded update (candidate 9), install/delegated (8), security gate (11), import classification (4), locks (7), budget math (12) — referenced only as cross-machine links.
- External dependencies: filesystem targets in host roots, Library folder, snapshot store; operator (CLI user) edits files externally.
- Source-of-truth hierarchy: spec FRs (`docs/specs/skills-manager-v1.md`) > plan/ADR/research > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **63 tests, 63 pass, 0 fail** (this audit session). Lint/typecheck not re-run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/research/` (17-candidate inventory via fresh-context subagent, then direct reads of the six owning modules).
- Not searched: `node_modules/`, `dist/`, third-party internals; Phase 6/6b spec-only surfaces (`ui`/`tui`) beyond noting their absence.

## Reconstructed state machine

### A. Placement target (physical)

```mermaid
stateDiagram-v2
    [*] --> Absent
    Absent --> PresentLinked: apply [link mode, source found] / symlink→junction
    Absent --> PresentCopy: apply [copy mode] / cp (deliberate vendoring)
    PresentLinked --> DriftedLinked: external edit (inferred) / doctor snapshots
    PresentCopy --> StaleCopy: library revision moves on (inferred)
    PresentLinked --> Absent: rollback [after-state matches] / unlink
    PresentCopy --> Absent: rollback [after-state matches] / rm
    Absent --> PresentForeign: external creation (inferred)
    PresentForeign --> Absent: adopt-as-Fork leaves target unchanged; plan becomes no-op
```

Labels marked (inferred) have no direct code evidence — see table Certainty column.

| #   | State                       | Event                          | Guard                            | Action / side effects                                                  | Next state (or rejection)                  | Evidence                                 | Certainty                               |
| --- | --------------------------- | ------------------------------ | -------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------- | --------------------------------------- |
| A1  | Absent                      | apply                          | link mode, source revision found | symlink, else junction, else copy-fallback; hash-verify                | PresentLinked                              | `plan.ts:208-210`, `placements.ts:66-86` | confirmed                               |
| A2  | Absent                      | apply                          | copy mode                        | `cp -r` into target; hash-verify                                       | PresentCopy                                | `plan.ts:141-153`, `placements.ts:60-62` | confirmed                               |
| A3  | Present*                    | plan                           | existing hash == revisionHash    | none                                                                   | no-op (self)                               | `plan.ts:212-220`                        | confirmed                               |
| A4  | PresentForeign / BrokenLink | plan                           | hash differs / broken            | none — plan blocked, apply refused                                     | rejection: conflict, zero writes           | `plan.ts:222-232`, `receipts.ts:124-128` | confirmed                               |
| A5  | PresentLinked               | external edit of target source | current hash ≠ Library hash      | doctor snapshots drifted content + journals                            | DriftedLinked (placement untouched)        | `doctor.ts:205-227`                      | inferred (event), confirmed (detection) |
| A6  | PresentCopy                 | Library revision updated       | copy hash ≠ Library hash         | none on detection                                                      | StaleCopy (finding only)                   | `doctor.ts:229-238`                      | inferred (event), confirmed (detection) |
| A7  | PresentLinked/Copy          | rollback                       | current == recorded after-state  | unlink link / rm copy                                                  | Absent                                     | `receipts.ts:329-344`                    | confirmed                               |
| A8  | Present*                    | rollback                       | current ≠ after-state            | none                                                                   | rejection: skipped-drifted, left untouched | `receipts.ts:330-337`                    | confirmed                               |
| A9  | PresentForeign              | adopt-as-Fork                  | occupied, not broken-link        | snapshot content; manifest revisionHash := fork hash; target unchanged | PresentForeign → plan no-op                | `forks.ts:49-98`, `cli.ts:323-345`       | confirmed                               |
| A10 | BrokenLink                  | adopt-as-Fork                  | —                                | none (note printed)                                                    | rejection: stays conflict                  | `cli.ts:316-322`                         | confirmed                               |

### B. Apply receipt / rollback (persisted)

```mermaid
stateDiagram-v2
    [*] --> None
    None --> Complete: apply finishes all items / write receipt + journal
    None --> Partial: apply throws mid-loop / write partial receipt + journal, rethrow
    Complete --> Complete: rollback / journal only, receipt unchanged
    Partial --> Partial: rollback / journal only, receipt unchanged
```

| #   | State            | Event            | Guard                          | Action / side effects                               | Next state (or rejection)                                         | Evidence              | Certainty |
| --- | ---------------- | ---------------- | ------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------- | --------------------- | --------- |
| B1  | None             | apply            | plan not blocked               | create each item, hash-verify, then write receipt   | Complete                                                          | `receipts.ts:124-210` | confirmed |
| B2  | None             | apply            | create/verify throws on item k | write receipt with items < k only; journal; rethrow | Partial (item k absent from receipt)                              | `receipts.ts:165-198` | confirmed |
| B3  | Complete/Partial | rollback         | entry `created=false`          | none                                                | rejection: skipped-not-created                                    | `receipts.ts:300-306` | confirmed |
| B4  | Complete/Partial | rollback         | target absent                  | none                                                | rejection: skipped-missing                                        | `receipts.ts:309-315` | confirmed |
| B5  | Complete/Partial | rollback         | after-state matches            | remove placement; journal `rollback`                | journal-only "removed"; receipt unchanged                         | `receipts.ts:339-363` | confirmed |
| B6  | Complete         | rollback (again) | target now absent              | none                                                | rejection: skipped-missing (indistinguishable from never-created) | `receipts.ts:309-315` | confirmed |

### C. Manifest assignment / Fork

| #   | State    | Event            | Guard                                 | Action / side effects                                                      | Next state (or rejection)  | Evidence                           | Certainty |
| --- | -------- | ---------------- | ------------------------------------- | -------------------------------------------------------------------------- | -------------------------- | ---------------------------------- | --------- |
| C1  | (file)   | plan/doctor read | validation passes                     | normalized sorted entries                                                  | Authored                   | `manifest.ts:78-139`               | confirmed |
| C2  | (file)   | read             | validation fails (host/mode/hash/dup) | none                                                                       | rejection: parse throws    | `manifest.ts:78-137`               | confirmed |
| C3  | Authored | adopt-as-Fork    | conflict, content differs from base   | snapshot; entry `revisionHash`/`forkOf` rewritten; manifest file rewritten | Forked                     | `cli.ts:329-345`, `forks.ts:92-97` | confirmed |
| C4  | Authored | adopt-as-Fork    | content identical to base             | snapshot (idempotent); manifest rewritten, no `forkOf`                     | Authored (replanned no-op) | `forks.ts:92-98`                   | confirmed |

Writer reconciliation: every writer found in detection maps to rows above (plan classification, `createPlacement`, `removePlacement`, receipt writes, rollback journal, fork snapshot + manifest rewrite, doctor drift snapshot). One unmapped side effect: none in unit. `StatePaths.statePath` is a declared-but-unused persisted slot (`src/state/paths.ts`) — outside the unit's transitions, noted under limitations.

## Layer verdicts

| Layer             | Verdict  | Basis                                                                              |
| ----------------- | -------- | ---------------------------------------------------------------------------------- |
| Structural        | **FAIL** | SM-001 (high), SM-002 (medium)                                                     |
| Semantic / safety | **FAIL** | SM-003 (high), SM-004 (medium), SM-005–SM-007 (low), SM-008 (info)                 |
| Verification      | **FAIL** | SM-009 (medium), SM-010 (low); suite green (63/63) but partial-apply path untested |

## Findings

### Structural findings

#### SM-001: The failing placement in a partial apply has no receipt state — physically created, manager-orphaned

- Severity: high
- Confidence: confirmed
- Evidence: entry pushed only _after_ `createPlacement` + verify succeed (`receipts.ts:165-179`); catch writes receipt from entries so far (`receipts.ts:181-198`); creation side effects precede verification (`placements.ts:60-86` — `cp`/symlink at 61–75, hash check at 86)
- Affected: Machine B rows B1/B2; Machine A rows A1/A2
- Impact: if `cp` lands files but hash verification throws (source mutated between plan-scan and apply — the spec's own concurrent-edit edge case), a real placement exists that no receipt owns. Rollback cannot remove it (FR-015 ownership is receipt-derived); doctor later misclassifies it as an unmanaged diverged copy. The manager created state it cannot clean up.
- Recommendation: record the in-flight item in the partial receipt (e.g. `created: true` with a verification-failed warning, or attempt cleanup of the just-created target before rethrowing) so partial receipts remain a complete ownership record.

#### SM-002: Receipt machine has no terminal rolled-back state; doctor ignores rollback journal

- Severity: medium
- Confidence: confirmed
- Evidence: status domain is only `complete|partial` (`receipts.ts:53`); rollback never mutates the receipt, outcome lives only in a journal entry (`receipts.ts:356-362`); doctor folds _all_ receipts by target (`doctor.ts:97-108` per inventory read) with no journal consultation
- Affected: Machine B rows B3–B6
- Impact: "rolled back" vs "never created" vs "partially rolled back (some drifted)" are indistinguishable from the receipt alone; repeat rollback silently re-derives `skipped-missing`. Worse, a copy placement rolled back and later recreated by hand at the same path is classified by doctor as _stale-copy_ (managed) using the dead receipt, instead of _diverged-copy_ (unmanaged).
- Recommendation: persist a terminal transition (receipt status update or a rolled-back marker consulted by doctor), or have doctor's receipt fold stop at rollback journal entries.

### Semantic / safety findings

#### SM-003: Apply does not re-inspect targets — copy mode can merge into, and overwrite, post-plan arrivals

- Severity: high
- Confidence: confirmed
- Evidence: `applyPlacementPlan` trusts the plan snapshot with no target re-check (`receipts.ts:120-179`); `createPlacement` writes without `lstat` on the target (`placements.ts:57-62`), and `cp -r` into an existing directory merges files; spec requires the opposite — `docs/specs/skills-manager-v1.md:236-238` ("apply MUST NOT silently overwrite a file that changed between plan and apply (re-plan instead)") and FR-023 (Unmanaged never altered, spec:218-219)
- Affected: Machine A rows A1/A2; event `apply` from a stale plan
- Impact: a target created (by the user or another tool) between plan and apply gets files overwritten by the copy path before hash verification fails — Unmanaged content altered, precisely the failure mode FR-012/FR-013 exist to prevent. Via the CLI the plan→apply window is one process run (small); via the public `applyPlacementPlan` API the plan can be arbitrarily stale.
- Recommendation: re-inspect each target immediately before creation (or inside `createPlacement`); treat "now occupied" as a stop-and-replan rejection, and never `cp` into a non-absent target.

#### SM-004: Crash window — placements are created before any durable record exists

- Severity: medium
- Confidence: confirmed
- Evidence: receipt + journal written only after the whole loop (`receipts.ts:201-209`) or in the exception path (`receipts.ts:186-194`); no write-ahead intent record
- Affected: Machine B row B1 (all items)
- Impact: process kill/power loss mid-apply leaves created placements with no receipt at all — same orphan outcome as SM-001 but total. Doctor can see the placements but cannot distinguish manager-created from user-created copies.
- Recommendation: write an intent/partial receipt before executing items (append-as-you-go), so recovery can always reconstruct ownership.

#### SM-005: Doctor drift detection is not idempotent — every run re-snapshots and re-journals the same drift

- Severity: low
- Confidence: confirmed
- Evidence: unconditional `copyPristine` + journal append per detected drift (`doctor.ts:210-219`); snapshot-existence guard used by install/forks/update is absent here
- Affected: Machine A row A5; event `external edit` + repeated `doctor`
- Impact: repeated `doctor` runs on an unresolved drift duplicate journal entries and re-copy snapshot content indefinitely. Content stays correct (content-addressed), but the journal grows noise and detection cost repeats.
- Recommendation: check snapshot existence before copying and journaling (as the other snapshot writers do), or journal only when a new snapshot is actually created.

#### SM-006: Adopt-as-Fork transition is unjournaled

- Severity: low
- Confidence: confirmed
- Evidence: no `appendJournalEntry` anywhere in `forks.ts:49-98`; CLI mutates manifest + writes file with only a stdout note (`cli.ts:323-345`)
- Affected: Machine C rows C3/C4
- Impact: a state-changing, ownership-affecting transition (Unmanaged → managed Fork revision) leaves no entry in the machine-local journal; reconstruction relies on the committed manifest diff and terminal output. Partially mitigated: the manifest is a committed file, so git history shows the change.
- Recommendation: append a `fork-adopt` journal entry with name, hashes, and snapshot path, matching the other transitions.

#### SM-007: Receipt rehydration validates shape too shallowly for safe rollback/doctor use

- Severity: low
- Confidence: confirmed
- Evidence: `readReceipt` checks only version + `entries` is an array (`receipts.ts:223-232`); rollback then dereferences `entry.after`/`entry.created` unchecked (`receipts.ts:294-329`)
- Affected: Machine B persistence/rehydration
- Impact: a truncated or hand-edited receipt crashes rollback/doctor with a TypeError instead of an observable rejection. Blast radius is local (self-inflicted file corruption), hence low.
- Recommendation: validate entry fields (targetPath, after.kind/hash, created) at read time, consistent with `validateManifest`'s rigor.

#### SM-008: Dead ternary in before-state construction (representation smell)

- Severity: info
- Confidence: confirmed
- Evidence: `item.existing === "link" ? undefined : undefined` (`receipts.ts:147`)
- Affected: Machine B entries' `before.linkKind` (always absent)
- Impact: none behavioural; signals an unfinished thought about recording pre-existing link kind.
- Recommendation: drop the ternary or record the actual prior link kind.

### Verification findings

#### SM-009: Partial-apply transition (Machine B row B2) has no test coverage

- Severity: medium
- Confidence: confirmed
- Evidence: no test references `partial` receipt status (grep over `test/` — only hits were `--adopt-conflicts` tests); suite otherwise green (`npm test` → 63/63 this session)
- Affected: Machine B row B2; SM-001's exact defect path
- Impact: the failure-compensation behaviour — partial receipt contents, journal entry, rethrow — is entirely unverified; SM-001's orphan outcome would not be caught by the suite.
- Recommendation: add a fault-injection test (e.g. source mutated after plan, or a stubbed failing item) asserting partial-receipt contents and filesystem state.

#### SM-010: Negative paths lack tests — repeat rollback and broken-link adopt-skip

- Severity: low
- Confidence: confirmed
- Evidence: no test rolls back the same receipt twice or adopts with a broken-link conflict (grep `test/`; adopt coverage is the happy path in `test/cli/placements.test.ts:173`)
- Affected: Machine B row B6; Machine A row A10
- Impact: repeat-rollback idempotency (currently `skipped-missing` by construction) and the broken-link rejection note are unverified; regressions would be silent.
- Recommendation: assert second-rollback outcomes and the blocked-with-note result for broken-link adoption.

## Cross-machine interactions

- **Hash is the universal join key:** manifest `revisionHash` → plan source resolution (`plan.ts:120-123`) → receipt `revisionHash`/`after.hash` → doctor `recordedHash`. Snapshot directory names are hashes (`src/state/paths.ts`), so identity survives across machines A/B/C.
- **Doctor (Machine A classification) consumes Machine B receipts but not rollback outcomes** — see SM-002.
- **Journal coupling (out-of-unit neighbour):** guarded update derives its base hash by scanning journal entries of type `install|delegated-import|update`; apply/rollback/fork entries are invisible to it. Fork adoption (Machine C) therefore does not become an update base — consistent, but implicit.
- **Manifest is single-writer:** the only in-code writer is adopt-as-Fork (`cli.ts:343-344`); all other assignment changes enter by hand-editing the committed file — the de-facto transition input for the whole aggregate, validated fail-fast at read (`manifest.ts`).

## Coverage and limitations

- Not verifiable: crash-window behaviour (SM-004) and TOCTOU timing (SM-003) are code-inspection findings — no fault-injection or concurrent-edit reproduction was run; a single-process CLI was assumed (no locking exists to audit).
- Inferred intent: Machine A "external edit" / "library moves on" events are inferred from doctor's detection predicates (rung 4); all other rows are rung 1–3 backed (spec FR-012–FR-016, FR-021–FR-023; tests SC-002/SC-004/SC-005).
- Commands not run: `lint`, `typecheck`, `build` (not needed for machine claims; `npm test` run and cited above). No code was changed in this stage.
- Checks passing with evidence: blocked-plan zero-write gate (SC-002, `receipts.ts:124-128` + tests), rollback after-state matching and drift refusal (SC-004, `receipts.ts:261-282`), deterministic plan source resolution (path-sorted candidates, `plan.ts:120-124`), doctor classification completeness for the four finding kinds (SC-005 fixture).
- Audit date: 2026-12-15.
