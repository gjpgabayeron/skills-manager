---
status: completed
date: 2026-12-16
---

# Guarded update state machine audit

> **Overall result: UNSOUND**
> Findings: 0 critical · 3 high · 4 medium · 5 low · 0 info

## Audit scope and method

- Machine(s) audited: Guarded update per skill invocation — flag-cluster plus persisted/derived state. No long-lived FSM object and no status enum field exist; each invocation re-derives state. Persistent state: Library dir `<libraryDir>/<name>`, base snapshot `snapshots/<baseHash>`, latest applicable `journal.jsonl` entry for the name (type `install`/`delegated-import`/`update` with string `hash`, unless an explicit `baseHash` overrides), and ephemeral fetched upstream in a temp root.
- Audit unit: the guarded-update machine only, from base re-derivation through preparation/classification, check, refusal gates, application, snapshotting, and journaling (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/core/update.ts` (prepare/check/apply/classification), base-derivation and journal/snapshot state in `src/state/journal.ts` and `src/state/paths.ts`, shared helpers it depends on (`fetchSkillSource`/`copyPristine`/`parseInstallSpec` in `src/sources/install.ts`, `hashTree` in `src/core/hash.ts`, security scan invocation), CLI surface `src/cli/commands/update.ts`, and the install/delegated journal writers that seed bases.
- Boundary — excluded: placement lifecycle (audited 2026-12-15; referenced only as cross-machine links and remediation precedents), scanner internals as a standalone machine (candidate 11 — referenced only as a dependency contract), install/delegated machines except as base-entry writers and shared helpers, import classification (4), locks (7), budget math (12).
- External dependencies: filesystem Library/snapshot/journal stores; upstream git/local sources; operator (CLI user) edits files externally; no timers or callbacks in the audited module.
- Source-of-truth hierarchy used: spec FR-018/019/020 + SC-003 in `docs/specs/skills-manager-v1.md` > tests > code patterns (inferred where not specified).
- Evidence commands run: `npm test` → exit 0, **95 tests, 95 pass, 0 fail**, 0 cancelled/skipped/todo, duration_ms 4849.3548 (this audit session; compiles the test project via `tsc -p tsconfig.test.json`). Temporary Node filesystem probe (created outside the repo, run, then deleted): `mkdir(recursive)` on an existing file threw `EEXIST`; `cp(file, existingNonEmptyDir)` threw `ERR_FS_CP_NON_DIR_TO_DIR` with the directory unchanged. `git status` clean before and after. Lint/format not run.
- Searched: `src/`, `test/`, `docs/specs/skills-manager-v1.md`, prior audits in `docs/audits/`, `package.json`.
- Not searched: `node_modules/`, `dist/`, `dist-test` internals, third-party internals.

Verified passes credited: blocked updates throw before any mutation (`src/core/update.ts:247-251`) with a zero-write test (`test/core/update.test.ts:95-120`); the high-risk acknowledgement gate precedes mutation (`update.ts:252-259`, code-verified; update-specific test missing — see SM-011); apply re-prepares fresh state rather than trusting an earlier CLI check (`update.ts:245`); classification is sorted and deterministic (`update.ts:169-181`); convergent identical changes are no-change (`update.ts:173`); temp roots are cleaned on in-process paths (`update.ts:205-208`, `:228`, `:298-300`); no-base/missing-snapshot/invalid-hash rejections are observable (`update.ts:117-143`; `paths.ts:65-71`); accepted applies write a rich journal record (`update.ts:281-295`); volatile exclusion is broadly consistent for ordinary regular files across map/hash/snapshot walks; the stateless re-derivation per invocation survives restart except for the crash windows named in SM-005/SM-006.

## Reconstructed state machine

### Guarded update

```mermaid
stateDiagram-v2
    [*] --> Preparing
    Preparing --> Rejected: local missing / no base / snapshot missing or invalid / fetch, map, or scan fails
    Preparing --> Checked: check event
    Preparing --> RefusedBlocked: apply with blocked=true
    Preparing --> RefusedHighRisk: apply with highRisk=true and no acknowledgement
    Preparing --> Applying: apply passes both gates
    Applying --> PartialFailed: copy/remove/mkdir throws or process dies
    Applying --> Snapshotting: Library loop completes
    Snapshotting --> PartialFailed: snapshot copy throws or process dies
    Snapshotting --> Journaling: snapshot exists as directory, or copy completes
    Journaling --> PartialFailed: journal append throws or process dies
    Journaling --> Applied: journal append completes
    PartialFailed --> Preparing: next invocation retries
    Applied --> Preparing: next invocation re-derives new base
    Checked --> [*]
    RefusedBlocked --> [*]
    RefusedHighRisk --> [*]
    Rejected --> [*]
    Applied --> [*]
```

`PartialFailed` is not a persisted status field; it is the observable condition of a mutated Library (and possibly a partial/missing snapshot) with no new journal base. `Checked`/`RefusedBlocked`/`RefusedHighRisk`/`Rejected`/`Applied` are per-invocation terminals; the next invocation re-enters `Preparing`.

| #   | State                       | Event             | Guard                                                          | Action / side effects                                                                                                        | Next state (or rejection)           | Evidence                                | Certainty                                                   |
| --- | --------------------------- | ----------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------- | ----------------------------------------------------------- |
| 1   | `[*]`                       | invocation starts | —                                                              | Re-derive local dir, base snapshot, journal base; fetch upstream to temp                                                     | `Preparing`                         | `update.ts:122-159`                     | confirmed                                                   |
| 2   | `Preparing`                 | prepare           | local missing or not a directory                               | throw; no mutation                                                                                                           | rejection: `Rejected`               | `update.ts:126-131`                     | confirmed                                                   |
| 3   | `Preparing`                 | prepare           | no explicit `baseHash` and no journal base entry for the name  | throw no-base error                                                                                                          | rejection: `Rejected`               | `update.ts:97-120`                      | confirmed                                                   |
| 4   | `Preparing`                 | prepare           | base hash not SHA-256 hex, or snapshot missing/not a directory | throw before classification                                                                                                  | rejection: `Rejected`               | `update.ts:134-143`; `paths.ts:65-73`   | confirmed                                                   |
| 5   | `Preparing`                 | fetch/map/scan    | any step throws                                                | temp root removed, rethrow                                                                                                   | rejection: `Rejected`               | `update.ts:145-189`, `:205-208`         | confirmed                                                   |
| 6   | `Preparing`                 | check             | —                                                              | return check incl. blocked/highRisk faithfully; read-only apart from temp fetch/cleanup                                      | `Checked` (terminal per invocation) | `update.ts:211-230`                     | confirmed                                                   |
| 7   | `Preparing`                 | apply             | `blocked=true` (`conflicts.length>0`)                          | throw naming conflicts; zero Library writes (before `ensureDataLayout`)                                                      | `RefusedBlocked`                    | `update.ts:186`, `:245-251`             | confirmed                                                   |
| 8   | `Preparing`                 | apply             | unblocked, `security.highRisk=true`, no acknowledgement        | throw listing flags; zero Library writes                                                                                     | `RefusedHighRisk`                   | `update.ts:252-259`                     | confirmed                                                   |
| 9   | `Preparing`                 | apply             | unblocked and risk gate passes                                 | `ensureDataLayout`, then apply sorted `upstreamChanges`                                                                      | `Applying`                          | `update.ts:261-270`                     | confirmed                                                   |
| 10  | `Applying`                  | per-path apply    | path in `upstreamMap`                                          | `mkdir(dirname(dest), recursive)` + `cp` overwrite                                                                           | `Applying` (self)                   | `update.ts:266-268`                     | confirmed                                                   |
| 11  | `Applying`                  | per-path apply    | path not in `upstreamMap` (upstream deletion)                  | `rm(dest, {force:true})`                                                                                                     | `Applying` (self)                   | `update.ts:264-265`                     | confirmed                                                   |
| 12  | `Applying`                  | per-path apply    | mkdir/cp/rm throws, or process dies mid-loop                   | earlier sorted paths may have landed; no journal yet                                                                         | `PartialFailed`                     | `update.ts:262-270`                     | confirmed (throw paths); inferred (kill timing)             |
| 13  | `Applying`                  | loop completes    | —                                                              | snapshot existence = `stat` + `isDirectory` only                                                                             | `Snapshotting`                      | `update.ts:272-279`                     | confirmed                                                   |
| 14  | `Snapshotting`              | snapshot copy     | `copyPristine` throws or process dies                          | Library already mutated; partial snapshot dir may remain at target name                                                      | `PartialFailed`                     | `update.ts:277-279`                     | confirmed (throw paths); inferred (kill timing)             |
| 15  | `Snapshotting`              | snapshot ready    | directory exists (trusted unverified) or copy completes        | no post-copy content-hash verification in update path                                                                        | `Journaling`                        | `update.ts:272-279`                     | confirmed                                                   |
| 16  | `Journaling`                | journal append    | append throws or process dies                                  | Library + snapshot may be mutated, but old journal base remains latest                                                       | `PartialFailed`                     | `update.ts:281-295`; `journal.ts:12-22` | confirmed (throw paths); inferred (kill timing)             |
| 17  | `Journaling`                | append completes  | —                                                              | `update` journal entry names `upstreamHash` as the new hash/base (with `ts`, `baseHash`, changes, `snapshotDir`)             | `Applied`                           | `update.ts:281-295`                     | confirmed                                                   |
| 18  | `PartialFailed` / `Applied` | next invocation   | —                                                              | re-derive from Library + snapshots + journal; retry converges only if upstream still resolves identical content (see SM-006) | `Preparing`                         | `update.ts:97-159`                      | confirmed (re-derivation); inferred (convergence condition) |

Classification during `Preparing` (sorted union of base/local/upstream paths, `update.ts:169-181`): `local === upstream` ⇒ no-change, including convergent identical edits and both-deleted (`:173`); `base === local` ⇒ `upstreamChanges` (upstream edit/add/delete, `:174-175`); `base === upstream` ⇒ `localChanges` (local edit/add/delete kept, `:176-177`); otherwise ⇒ conflict (both changed differently, add/add-different, edit-vs-delete, `:178-180`).

State×event completeness: every preparation failure has an observable rejection; both apply gates precede mutation; check is terminal per invocation; apply has explicit success and partial-failure exits. The unsafe incompleteness is not missing labels — filesystem type clashes, crash windows, concurrent writers, and stale local content all land in `PartialFailed` without a reliable in-code recovery transition (SM-001, SM-005, SM-006, SM-007).

## Layer verdicts

| Layer             | Verdict | Basis                                                  |
| ----------------- | ------- | ------------------------------------------------------ |
| Structural        | FAIL    | SM-001, SM-002, SM-003                                 |
| Semantic / safety | FAIL    | SM-004, SM-005, SM-006, SM-007, SM-008, SM-009, SM-010 |
| Verification      | FAIL    | SM-011, SM-012                                         |

Timer/callback check: N/A — no timer or callback transitions exist in `update.ts` (grep found none); recorded as not applicable rather than omitted.

## Findings

### Structural findings

#### SM-001: File↔directory type clash deterministically traps an update in PartialFailed

- Severity: high
- Confidence: confirmed — code inspection plus deterministic filesystem probe
- Evidence: `src/core/update.ts:169` (sorted paths), `:262-270` (apply loop). If upstream replaces directory `a/` with file `a`, classification can contain both `a` (add/copy) and `a/b.txt` (delete); sorted order reaches `a` first and `cp` onto the existing non-empty directory throws `ERR_FS_CP_NON_DIR_TO_DIR`. Conversely, a locally kept file `a` plus upstream-added `a/b.txt` reaches `mkdir(dirname(dest))` and throws `EEXIST`. Both cases reproduced with a temporary Node probe on this platform (script deleted after the run).
- Affected: `Applying → PartialFailed`; retry `PartialFailed → Preparing` (table rows 10, 12, 18)
- Impact: Earlier sorted paths may already have landed. Retry deterministically fails at the same clash for that upstream revision — a non-terminal dead end absent manual filesystem surgery.
- Recommendation: Detect file/directory type transitions during preparation as a distinct blocked/refused condition, or apply deletions/type replacements in a safe two-phase order with explicit type-conflict handling and tests.

#### SM-002: Classification, identity hashing, and snapshot copying use divergent tree definitions

- Severity: medium
- Confidence: confirmed — code inspection of all three walks
- Evidence: classification follows symlinks and silently skips broken links (`src/core/update.ts:35-63`, esp. `:49-50`); `hashTree` excludes escaping symlinks with warnings and guards ancestor loops (`src/core/hash.ts:140-181`, esp. `:149-152`, `:158-162`); snapshot copying dereferences symlinks (`src/sources/install.ts:150-169`, esp. `:157`); update discards hash warnings/volatile details (`update.ts:188-189`); `contentDigest` UTF-8-decodes non-NUL content (`update.ts:27-32`) while `hashTree` uses raw bytes.
- Affected: `Preparing` (rows 1, 5), `Snapshotting` (row 15), future base derivation
- Impact: An escaping symlink can be classified and copied by the update walks, excluded from the identity hash, and materialized into a snapshot whose directory name does not equal the hash of its contents — outside-root content enters Library/snapshot. A symlink cycle has no ancestor guard in `buildFileMap` (unbounded recursion). Broken links and some invalid-UTF-8 distinctions can be silently missed or collapsed.
- Recommendation: Use one tree-walk contract for classification, hashing, and snapshotting; surface symlink/escaping/cycle cases as warnings or refusals; verify copied snapshot identity before journaling it as a base.

#### SM-003: Reapplying the same upstream appends a duplicate journal entry

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/update.ts:262-295` — with empty `upstreamChanges` the loop is a no-op and the snapshot already exists, but apply still appends a new `update` journal entry.
- Affected: `Applied → Applied` self-transition (row 17)
- Impact: Repeated no-op applies accumulate identical base records. Base derivation stays correct, but journal history becomes noisy and less useful forensically.
- Recommendation: Treat empty `upstreamChanges` on an already-current base as an explicit no-op outcome, or journal it with a distinct no-op type/event.

### Semantic / safety findings

#### SM-004: Apply trusts prepared classification without re-inspection; local upstream sources can mutate after scanning

- Severity: high
- Confidence: confirmed for stale prepared data; spec-intent conflict for local sources
- Evidence: `PreparedUpdate` retains `upstreamMap` but discards `localMap`/`baseMap` (`src/core/update.ts:90-95`); classification, scan, and hashes occur at `:157-189`; the copy/remove loop at `:262-270` does not re-read destinations. For local specs, `fetchSkillSource` returns the live source directory in place rather than a temp copy (`src/sources/install.ts:119-131`). Apply does re-prepare at `update.ts:245`, closing ordinary CLI check→apply staleness but not changes during the apply invocation itself. Intent basis: FR-018 fetch-to-temp (`docs/specs/skills-manager-v1.md:202-204`), FR-019 block-on-both-sides (`spec:205-207`).
- Affected: `Preparing → Applying` (rows 9–11), especially local-spec updates
- Impact: A concurrent local edit to an upstream-changed file can be silently overwritten even though at write time it is a both-sides change. With a local upstream source, content can change after classification/security scanning and then be copied (`update.ts:268`) — the scanned artifact is not necessarily the applied artifact. Git-spec updates are safer (private temp clone, `install.ts:136-141`).
- Recommendation: Re-inspect each destination immediately before mutation and revalidate digest/type against prepared local state; for local sources, copy the source into the temp area before classification and scanning.

#### SM-005: A partial snapshot directory is later accepted as a complete base

- Severity: high
- Confidence: confirmed — code inspection
- Evidence: snapshot existence means only "stat succeeds and is a directory" (`src/core/update.ts:272-276`). If `copyPristine` (`:277-279`) is interrupted, retry finds the directory, skips copying, then journals `upstreamHash` as the new base (`:281-295`); the next preparation builds `baseMap` from the incomplete tree (`:157`). No post-copy `hashTree` verification exists in the update path. Contrast `src/core/forks.ts:85-90`, which verifies the copied snapshot hash; the same unverified guard pattern appears around `src/sources/install.ts:221-227`.
- Affected: `Snapshotting → PartialFailed → Journaling` (rows 14–15); subsequent `Preparing`
- Impact: A crash during snapshotting poisons the content-addressed base store. Later classification compares against an incomplete base, producing false conflicts or missed changes. Recovery requires manually deleting the partial snapshot directory.
- Recommendation: Copy to a temporary staging directory, verify `hashTree(staging).hash === upstreamHash`, then atomically rename into place; never trust mere directory existence.

#### SM-006: Apply is non-atomic and journals last, so crash recovery depends on upstream immobility

- Severity: medium
- Confidence: confirmed — code inspection of ordering; crash timing not fault-injected
- Evidence: order is Library mutation (`src/core/update.ts:262-270`) → snapshot (`:272-279`) → journal (`:281-295`), with no write-ahead apply intent for update. Journal append is plain `appendFile` without fsync (`src/state/journal.ts:12-22`).
- Affected: `Applying`, `Snapshotting`, `Journaling → PartialFailed` (rows 12, 14, 16)
- Impact: Kill/failure can leave a mixed Library revision, the old journal base, and possibly a missing/partial snapshot. Retry converges only if the upstream spec still resolves identical content (pinned commit or unchanged local source); if a branch/reference moved, already-applied files reclassify as conflicts (old base, Library intermediate, upstream newer) and the update blocks with no in-code reconciliation. Manual `--base-hash` (`update.ts:102`) cannot help if the needed snapshot was never completed (missing-snapshot rejection at `:135-139`). Mitigating factor: overwritten files' preimages normally exist in the old base snapshot, because applying requires `base === local` at classification time.
- Recommendation: Add a write-ahead intent/recovery record analogous to placement apply-started recovery, plus snapshot staging (SM-005); on retry, reconcile incomplete applies before ordinary three-way classification.

#### SM-007: Concurrent applies can fork Library/journal state with no single-writer guard

- Severity: medium
- Confidence: confirmed absence of locking in the audited path; interleaved outcome inferred
- Evidence: no mutex/lock-file guard was found around update mutation, snapshotting, or journal append in `src/core/update.ts`, the install helpers, or `src/state/journal.ts` (`locks.ts` concerns upstream lock parsing, not writer exclusion). Base selection is a latest-match backwards scan (`update.ts:104-115`).
- Affected: parallel `Applying` invocations; subsequent `Preparing` (rows 9–12, 18)
- Impact: Interleaved copies/removals and journal appends can produce a Library mixture matching no single snapshot. The latest journal entry may name a base that does not describe the actual final files, causing false conflicts or unsafe assumptions on the next update.
- Recommendation: Add a per-skill or data-layout writer lock around apply (ideally spanning snapshot + journal commit), or document/enforce a single-writer contract with an observable lock failure.

#### SM-008: Apply returns the pre-apply localHash as if it described post-apply state

- Severity: low
- Confidence: inferred — check/apply share `GuardedUpdateCheck`; no test pins apply-result semantics
- Evidence: `localHash` is computed during preparation (`src/core/update.ts:188-189`); Library mutation follows (`:262-270`); apply returns `toCheck(prepared)` (`:297`); CLI prints that value (`src/cli/commands/update.ts:88`). Shared type: `update.ts:76-88`, `:211-218`.
- Affected: `Journaling → Applied` return value (row 17); CLI apply output
- Impact: After a successful apply with local changes, the real Library hash is neither pre-apply `localHash` nor `upstreamHash`. Consumers can be misled about the resulting tree identity.
- Recommendation: Recompute the Library hash after mutation for apply results, or rename/label the field explicitly as the pre-apply local hash.

#### SM-009: One torn journal line can brick later base derivation; explicit base override has no provenance binding

- Severity: low
- Confidence: confirmed for journal parsing; provenance concern inferred from the code/spec boundary
- Evidence: `readJournalEntries` throws on any invalid line (`src/state/journal.ts:46-52`); append has no fsync (`journal.ts:21`); `findBaseHash` accepts any string hash from matching entries (`src/core/update.ts:104-115`), though snapshot use later validates SHA-256 hex (`src/state/paths.ts:65-71`); explicit `baseHash` wins (`update.ts:102`) over a global content-addressed snapshot store.
- Affected: `Preparing` rehydration (rows 3, 18); doctor/journal readers sharing the journal
- Impact: A crash-torn final JSONL line can make all later base derivation and doctor reads fail with no in-code repair path. An explicit base hash is not bound to the named skill or source, so operator error can select an unrelated snapshot whenever one exists.
- Recommendation: Tolerate/quarantine a torn tail line with a loud warning during journal reads, fsync commits where durability is claimed, and record/validate base provenance for explicit overrides.

#### SM-010: High-risk gate depends on a scanner that can silently truncate or miss content

- Severity: low
- Confidence: confirmed dependency behavior; unacknowledged-pass outcome inferred
- Evidence: update trusts `security.highRisk` (`src/core/update.ts:183`; gate `:252-259`). The scanner early-returns at `MAX_FLAGS=200` (`src/core/security-flags.ts:127`, `:136`; cap at `:52`), silently returns/skips on unreadable directories/files (`:129-133`, `:170-172`), skips >2 MB/binary text (`:173`), and does not walk symlinked directories as directories (`:139-145`), while update's `buildFileMap` follows symlink directories (`update.ts:35-63`). `SecurityScanResult` carries no completeness flag (`security-flags.ts:28-32`); the exported `requiresAcknowledgement` (`:195-197`) is unused in `src/` (grep found only its definition).
- Affected: `Preparing` scan feeding `RefusedHighRisk`/`Applying` (rows 8–9)
- Impact: High-risk content late in a large tree, unreadable, oversized/binary, or behind a symlinked directory may pass without acknowledgement. Boundary note: scanner internals are an excluded neighboring machine; this finding is scoped to the update gate's incomplete dependency contract.
- Recommendation: Expose scan completeness/truncation in the result and treat incomplete scans as requiring acknowledgement or refusal; align scanner symlink handling with classification walks.

### Verification findings

#### SM-011: Material guarded-update transitions are untested despite a green suite

- Severity: medium
- Confidence: confirmed — test inventory mapped against the transition table
- Evidence: `test/core/update.test.ts` contains only two core tests — upstream-only edit applies and local-only add is kept (`:58-93`), both-sides-changed blocks with zero writes (`:95-120`). CLI coverage exercises update check/blocked preview only (`test/cli/sources.test.ts:63-83`). Adjacent install high-risk acknowledgement coverage (`test/sources/install.test.ts:113-115`) exercises the install gate, not update's (`update.ts:252-259`). Evidence run: `npm test` → 95 pass, 0 fail, exit 0.
- Affected: verification of nearly every transition except basic apply and basic conflict block (rows 6–18)
- Impact: The green 95/95 result does not establish safety for deletion apply (`update.ts:264-265`), the update high-risk refuse/acknowledge gate (`:252-259`), convergent both-same (`:173`), local-deletion-kept, add/add and edit/delete conflict variants, no-base (`:117-120`) and missing-snapshot (`:135-143`) rejections, explicit/invalid `baseHash` (`:102`; `paths.ts:69-71`), empty-upstream reapply, partial failure in loop/snapshot/journal, concurrent edit, file↔dir clash, or symlink/volatile-only upstream changes.
- Recommendation: Add focused update tests for each unmapped transition, including fault injection at loop/snapshot/journal boundaries.

#### SM-012: Refused and rejected guarded updates leave no persistent audit record

- Severity: low
- Confidence: confirmed
- Evidence: accepted applies are journaled richly (`src/core/update.ts:281-295`); blocked/high-risk applies and preparation rejections are thrown errors surfaced as stderr + exit 1 (`src/cli.ts:66-70`); check is intentionally unjournaled (`update.ts:220` comment).
- Affected: `Rejected`, `RefusedBlocked`, `RefusedHighRisk` exits (rows 2–8)
- Impact: Once terminal output is gone, no persistent old-base/new-base/event/actor record exists from which to reconstruct why an update refused — weaker than the accepted-apply history.
- Recommendation: Journal refusal events (without mutating Library state), or explicitly document that refusals are ephemeral operator-facing outcomes only.

## Cross-machine interactions

- Shared journal bus: install (`src/sources/install.ts:304-320`), delegated import (`src/sources/delegated.ts:48-55`), and update (`src/core/update.ts:281-295`) write the base entries consumed by `findBaseHash`; placement receipts, fork-adopt, and doctor-drift entries share `journal.jsonl` but are ignored for base selection. Journal type strings are duplicated magic literals (`update.ts:108-110` vs the writers).
- Fork-adopt boundary: `fork-adopt` entries are not base sources (`update.ts:108-110`; writer `src/core/forks.ts:93-102`). A fork-only skill gets a no-base rejection or falls back to an older install/update base — blocked-safe in direction, but implicit.
- Snapshot trust contrast: fork adoption verifies post-copy snapshot hash (`src/core/forks.ts:85-90`); guarded update (and install) trust directory existence/copy completion (SM-005).
- Placement contrast: placement apply re-inspects targets before mutation (precedent from the 2026-12-15 placement remediation); guarded update discards local/base maps and does not re-inspect destinations (SM-004).
- Source switching: update accepts any `--from` spec while `findBaseHash` ignores source/provenance mismatch. No explicit spec requirement was found; treated as an inferred note, not a separate finding.
- Doctor boundary: doctor folds placement receipts for drift reporting; guarded-update journal entries are not its focus, so update refusals/partials are not reconciled there.

## Coverage and limitations

- Not verifiable: crash/kill timing, concurrent-writer interleavings, and local-source mid-apply mutation were assessed by code inspection and filesystem semantics, not by fault injection or concurrent reproduction runs. Scanner internals were audited only as a dependency of the update gate (SM-010), not as the excluded standalone machine. Timer/callback transitions: N/A (none exist in `update.ts`).
- Inferred intent: single-writer expectation (no lock found; absent contract); apply-result `localHash` semantics (SM-008); FR-020 acknowledgement scope as applied to the scanned upstream tree; source-provenance binding for explicit `--base-hash`. All are code-pattern rung inferences, not spec-confirmed requirements.
- Commands not run: lint, format, and standalone typecheck/build gates (the `npm test` compile step was exercised).
- Audit date: 2026-12-16
