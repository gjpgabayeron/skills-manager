---
status: completed
date: 2026-12-16
---

# CLI projection workflow state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 5 medium · 4 low · 1 info

## Audit scope and method

- Machine(s) audited: CLI projection workflow orchestration — an implicit
  control-flow / flag-cluster workflow (no explicit FSM or persisted phase
  field; phases are encoded by control flow and the local `adopted` boolean
  in `src/cli/projection.ts`). The manifest adopt-as-Fork persistence
  lifecycle it drives (`src/core/manifest.ts`, `src/core/forks.ts`) is a
  referenced contract, not re-audited.
- Audit unit: the named projection workflow (`toProjectionOptions`,
  `buildPlanForProjection`, and their `plan` / `apply` command consumption),
  which is tightly coupled to manifest, snapshot, and journal side effects.
  Finding IDs `SM-NNN` in this document are local to this audit and do not
  extend the separate `SM-NNN` series of the placement lifecycle audit.
- Prior coverage credited: the placement core modules — placement target
  classification (`core/plan.ts`), apply receipt/rollback (`core/receipts.ts`,
  `core/placements.ts`), and manifest assignment / adopt-as-Fork
  (`core/manifest.ts`, `core/forks.ts`) — were audited in
  `docs/audits/placement-lifecycle-state-machine-audit-2026-12-15.md` and
  re-audited in
  `docs/audits/placement-lifecycle-verification-reaudit-2026-12-15.md`.
  Those findings and residuals (including SM-010's residual CLI broken-link
  note coverage gap and R-001–R-003) remain owned by those documents. This
  audit uses those modules only as referenced contract and scopes its
  findings to the orchestration state machine in `src/cli/projection.ts` and
  the `plan` / `apply` command boundary.
- Boundary — included: `src/cli/projection.ts` (option normalization, manifest
  read, library scan invocation, plan build, `--adopt-conflicts` fork loop,
  manifest rewrite, re-plan); `src/cli/commands/plan.ts` and
  `src/cli/commands/apply.ts` (consumer/output/exit behaviour); `src/cli.ts`
  (error-to-exit-code mapping and help contract); calls into
  `core/manifest.ts` (`parseManifest` / `serializeManifest`),
  `core/plan.ts` (`buildPlacementPlan`), `core/scan.ts` (`scanLibrary`),
  `core/forks.ts` (`adoptUnmanagedAsFork`), `core/receipts.ts`
  (`applyPlacementPlan`) and `state/paths.ts` / `state/journal.ts` as
  referenced contract for side effects.
- Boundary — excluded: internal transitions of the placement lifecycle core
  (priority audited), `rollback` / `doctor` / `status` internal state machines
  (neighbours; manifest readers only), import/install/update/search streams,
  host adapter internals, and planned `ui` / `tui` surfaces.
- External dependencies: the manifest file on disk (project
  `.skill-manager.json` or global `<dataDir>/manifest.json`), the Library
  folder scanned read-only, the snapshot store and journal under the data
  directory, host root targets inspected by `buildPlacementPlan`, operator
  edits to the manifest and target paths, and CLI stdout/stderr/exit codes.
- Source-of-truth hierarchy used: v1 spec FR-012 / FR-013 / FR-016
  (`docs/specs/skills-manager-v1.md:185-198`, scenario `:97-104`) > CLI help
  and command descriptions plus prior audit documents > tests > code patterns
  (_inferred_ where no higher rung supplies intent).
- Evidence commands run: `npm test` → exit 0, **162 tests, 162 pass, 0 fail
  (duration_ms 6314.3956)**. This run was executed by the orchestrating
  session at the exact audited tree (branch `feat/cli`, clean tree at commit
  `97ae8e7`) immediately before spawning this audit. This audit did not
  re-run `npm test`, `tsc`, `eslint`, or build (concurrent runs collide on
  `dist-test`); it performed read-only file, grep, `git status --short`, and
  `git log -1` inspection only.
- Searched: `src/cli/projection.ts`, `src/cli/commands/{plan,apply,rollback,
doctor}.ts`, `src/cli.ts`, `src/cli/context.ts`, `src/cli/format.ts`,
  `src/core/{manifest,plan,forks,receipts,scan,doctor}.ts`,
  `src/state/{paths,journal}.ts`, `docs/specs/skills-manager-v1.md`,
  `docs/audits/placement-lifecycle-state-machine-audit-2026-12-15.md`,
  `docs/audits/placement-lifecycle-verification-reaudit-2026-12-15.md`, and
  tests referencing projection / plan / apply / adopt
  (`test/cli/placements.test.ts`, `test/cli/help.test.ts`,
  `test/core/plan.test.ts`, `test/core/forks.test.ts`, plus grep over
  `test/`).
- Not searched: `node_modules/`, `dist/`, `dist-test/`, third-party
  internals, network/source installers, and unrelated command modules beyond
  their manifest/journal read links.

## Reconstructed state machine

### CLI projection workflow orchestration

State names below are reconstruction labels for observable phases of one
`buildPlanForProjection` invocation plus its command boundary; they are not
persisted enum values. All elements are `confirmed` by direct control-flow
evidence unless marked otherwise. The transition table is authoritative for
reading order.

```mermaid
stateDiagram-v2
    [*] --> RawOptions
    RawOptions --> Validated: validate scope [valid]
    RawOptions --> Rejected: validate scope [both or neither] / UsageError
    Validated --> Prepared: read+parse manifest, scan library [ok]
    Validated --> Rejected: manifest read/parse or scan fails
    Prepared --> PlanClean: build plan [blocked=false]
    Prepared --> PlanBlocked: build plan [blocked=true, no adopt flag]
    Prepared --> Adopting: build plan [blocked=true, adopt flag]
    Prepared --> Rejected: build plan throws (inferred)
    Adopting --> Adopting: item skipped [non-conflict or existing absent]
    Adopting --> Adopting: broken-link skipped / note only
    Adopting --> Adopting: conflict dir/link [adopt ok] / snapshot+journal+manifest entry in memory
    Adopting --> Rejected: adopt throws [existing file/other] / prior effects kept, manifest unwritten
    Adopting --> Rejected: adopt IO/verify fails (inferred) / prior effects kept
    Adopting --> ManifestWritten: loop ends [adopted=true] / write manifest
    Adopting --> PlanBlocked: loop ends [adopted=false] / notes only
    Adopting --> Rejected: manifest write fails (inferred)
    ManifestWritten --> RewrittenClean: re-plan [blocked=false]
    ManifestWritten --> RewrittenBlocked: re-plan [blocked=true]
    ManifestWritten --> Rejected: re-plan throws (inferred)
    PlanClean --> PlanOutput: plan command / print plan
    PlanClean --> ApplyExecuted: apply command / applyPlacementPlan
    PlanBlocked --> PlanOutput: plan command / print blocked plan
    PlanBlocked --> ApplyRefused: apply command / exit 1
    RewrittenClean --> PlanOutput: plan command / print plan+notes
    RewrittenClean --> ApplyExecuted: apply command / applyPlacementPlan
    RewrittenBlocked --> PlanOutput: plan command / print blocked plan+notes
    RewrittenBlocked --> ApplyRefused: apply command / exit 1, manifest already rewritten
    PlanOutput --> [*]
    ApplyExecuted --> [*]
    ApplyRefused --> [*]
    Rejected --> [*]
```

Labels marked `(inferred)` are exception transitions whose propagation path
is confirmed but whose triggering filesystem/hash failure was not exercised;
see table Certainty column.

| #   | State            | Event               | Guard                                                               | Action / side effects                                                                                                                                                  | Next state (or rejection)    | Evidence                                                                | Certainty                        |
| --- | ---------------- | ------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------- | -------------------------------- |
| 1   | RawOptions       | invoke              | scope valid (`--project` xor `--global`)                            | Normalize home/library/scope/manifest defaults; resolve data paths                                                                                                     | Validated                    | `src/cli/projection.ts:70-93`, `:107-114`                               | confirmed                        |
| 2   | RawOptions       | invoke              | both `--global` + `--project`, or neither                           | None; throw `UsageError`                                                                                                                                               | Rejected: UsageError, exit 2 | `src/cli/projection.ts:76-83`, `src/cli.ts:63-65`                       | confirmed                        |
| 3   | Validated        | load                | manifest read + `parseManifest` + `scanLibrary` succeed             | Read manifest text, validate/sort entries, scan Library read-only                                                                                                      | Prepared                     | `src/cli/projection.ts:110-128`, `src/core/manifest.ts:142-150`         | confirmed                        |
| 4   | Validated        | manifest read       | `ENOENT`                                                            | Throw hint error "no manifest found at …"                                                                                                                              | Rejected: Error, exit 1      | `src/cli/projection.ts:116-124`                                         | confirmed                        |
| 5   | Validated        | manifest read/parse | non-ENOENT IO error, or invalid JSON / schema / duplicate           | Throw validation or IO error                                                                                                                                           | Rejected: Error, exit 1      | `src/cli/projection.ts:125-127`, `src/core/manifest.ts:116-150`         | confirmed                        |
| 6   | Validated        | scan library        | missing root, non-directory, read/hash failure                      | Throw Library error                                                                                                                                                    | Rejected: Error, exit 1      | `src/cli/projection.ts:128`, `src/core/scan.ts:51-91`                   | confirmed                        |
| 7   | Prepared         | build plan          | `blocked === false`                                                 | Classify each manifest entry as link/copy/no-op/conflict                                                                                                               | PlanClean                    | `src/cli/projection.ts:130-143`, `src/core/plan.ts:157-250`             | confirmed                        |
| 8   | Prepared         | build plan          | `blocked === true` and `adoptConflicts === false`                   | None (`notes = []`)                                                                                                                                                    | PlanBlocked                  | `src/cli/projection.ts:143-146`                                         | confirmed                        |
| 9   | Prepared         | build plan          | plan build throws (target inspect/hash/adapter error)               | None                                                                                                                                                                   | Rejected: Error, exit 1      | `src/cli/projection.ts:130-143`, `src/core/plan.ts:81-115,157-250`      | inferred — propagation path      |
| 10  | Prepared         | build plan          | `blocked === true` and `adoptConflicts === true`                    | Enter adoption loop over plan items                                                                                                                                    | Adopting                     | `src/cli/projection.ts:146-148`                                         | confirmed                        |
| 11  | Adopting         | item                | `action !== "conflict"` or `existing === "absent"`                  | `continue`; no side effect                                                                                                                                             | Adopting                     | `src/cli/projection.ts:148-151`                                         | confirmed                        |
| 12  | Adopting         | item                | `existing === "broken-link"`                                        | Push manual-removal note; `continue`; no manifest/snapshot change                                                                                                      | Adopting                     | `src/cli/projection.ts:152-158`                                         | confirmed                        |
| 13  | Adopting         | item                | conflict on dir/link; `adoptUnmanagedAsFork` succeeds; new snapshot | Create snapshot dir, verify hash, append `fork-adopt` journal; mutate manifest entry `revisionHash` (and `forkOf` when defined) in memory; push note; `adopted = true` | Adopting                     | `src/cli/projection.ts:159-176`, `src/core/forks.ts:53-111`             | confirmed                        |
| 14  | Adopting         | item                | conflict on dir/link; snapshot dir already exists                   | No snapshot/journal write; mutate manifest entry in memory; push note; `adopted = true`                                                                                | Adopting                     | `src/core/forks.ts:66-70,105-111`, `src/cli/projection.ts:159-176`      | confirmed                        |
| 15  | Adopting         | item                | `existing === "file"` or `"other"`                                  | `adoptUnmanagedAsFork` throws "not a directory"; prior loop iterations' snapshots/journal/manifest mutations retained; manifest file not written                       | Rejected: Error, exit 1      | `src/cli/projection.ts:149-164`, `src/core/forks.ts:53-61`              | confirmed                        |
| 16  | Adopting         | item                | dir/link; snapshot copy/hash verify/IO error                        | Throw; prior side effects retained; manifest file not written                                                                                                          | Rejected: Error, exit 1      | `src/cli/projection.ts:159-164`, `src/core/forks.ts:70-102`             | inferred — error trigger         |
| 17  | Adopting         | loop end            | `adopted === true`; manifest write succeeds                         | `mkdir(dirname(manifestPath), {recursive:true})`; `writeFile(serializeManifest(manifest))` (no temp/rename)                                                            | ManifestWritten              | `src/cli/projection.ts:178-181`, `src/core/manifest.ts:153-155`         | confirmed                        |
| 18  | Adopting         | loop end            | `adopted === true`; manifest write fails                            | Throw; snapshots/journal retained; manifest file unchanged or partially written                                                                                        | Rejected: Error, exit 1      | `src/cli/projection.ts:178-180`                                         | inferred — write-failure trigger |
| 19  | Adopting         | loop end            | `adopted === false` (all conflicts skipped)                         | No manifest write; return blocked plan with notes                                                                                                                      | PlanBlocked (with notes)     | `src/cli/projection.ts:178,183-185`                                     | confirmed                        |
| 20  | ManifestWritten  | re-plan             | re-plan returns `blocked === false`                                 | Build plan from in-memory mutated manifest (no manifest re-read)                                                                                                       | RewrittenClean               | `src/cli/projection.ts:181-185`                                         | confirmed                        |
| 21  | ManifestWritten  | re-plan             | re-plan returns `blocked === true` (skipped conflicts remain)       | None; manifest rewrite remains committed                                                                                                                               | RewrittenBlocked             | `src/cli/projection.ts:181-185`                                         | confirmed                        |
| 22  | ManifestWritten  | re-plan             | re-plan throws                                                      | None; manifest rewrite remains committed                                                                                                                               | Rejected: Error, exit 1      | `src/cli/projection.ts:181`                                             | inferred — error trigger         |
| 23  | PlanClean        | plan command        | —                                                                   | Print plan (JSON drops notes; human prints notes + plan); exit 0                                                                                                       | PlanOutput                   | `src/cli/commands/plan.ts:20-33`                                        | confirmed                        |
| 24  | PlanClean        | apply command       | `blocked === false`                                                 | Execute core `applyPlacementPlan` (prior Machine B contract); print receipt (JSON) or plan+receipt (human); exit 0                                                     | ApplyExecuted                | `src/cli/commands/apply.ts:22,37-48`, `src/core/receipts.ts:120-280`    | confirmed                        |
| 25  | PlanBlocked      | plan command        | —                                                                   | Print plan + notes (notes dropped in JSON); exit 0 (no `process.exitCode` set)                                                                                         | PlanOutput                   | `src/cli/commands/plan.ts:20-33`, `src/cli/projection.ts:24-25,183-185` | confirmed                        |
| 26  | PlanBlocked      | apply command       | `plan.blocked === true`                                             | Print plan (JSON) or plan+notes (human) to stdout; stderr "plan blocked by N conflict(s); nothing applied"; exit 1; no receipt written                                 | ApplyRefused                 | `src/cli/commands/apply.ts:23-36`                                       | confirmed                        |
| 27  | RewrittenClean   | plan command        | —                                                                   | Print rewritten plan + adoption notes (notes dropped in JSON); exit 0                                                                                                  | PlanOutput                   | `src/cli/commands/plan.ts:20-33`                                        | confirmed                        |
| 28  | RewrittenClean   | apply command       | `blocked === false`                                                 | Core `applyPlacementPlan` on rewritten plan; print receipt / plan+receipt; exit 0                                                                                      | ApplyExecuted                | `src/cli/commands/apply.ts:37-48`                                       | confirmed                        |
| 29  | RewrittenBlocked | plan command        | —                                                                   | Print blocked plan + notes; exit 0                                                                                                                                     | PlanOutput                   | `src/cli/commands/plan.ts:20-33`                                        | confirmed                        |
| 30  | RewrittenBlocked | apply command       | `plan.blocked === true` (manifest already rewritten)                | Print plan; stderr "nothing applied"; exit 1; manifest/snapshot/journal changes remain                                                                                 | ApplyRefused                 | `src/cli/commands/apply.ts:23-36`, `src/cli/projection.ts:178-181`      | confirmed                        |

Writer reconciliation: the only orchestration writers are manifest in-memory
mutation (`src/cli/projection.ts:165-171`), manifest file rewrite
(`src/cli/projection.ts:178-180`), and — via the adoption core —
snapshot store + `fork-adopt` journal (`src/core/forks.ts:63-102`, mapped to
rows 13/14 and credited to the prior audit's SM-006 remediation). CLI exit
code writers are `apply.ts:34` (blocked exit 1) and `cli.ts:57-70` (error
mapping); `plan.ts` never sets `exitCode`. No writer is unmapped. A
defensive `entry !== undefined` branch (`projection.ts:165-171`) is
unreachable because each manifest entry produces exactly one plan item
(`core/plan.ts:164-235`); it is a no-op guard, not a machine state, and is
recorded here as a reconciliation note.

## Layer verdicts

| Layer             | Verdict | Basis                                                        |
| ----------------- | ------- | ------------------------------------------------------------ |
| Structural        | PASS    | Every applicable check evidenced; only SM-001 (info) remains |
| Semantic / safety | FAIL    | SM-002, SM-003, SM-004, SM-005 (all medium)                  |
| Verification      | FAIL    | SM-006 (medium); SM-007–SM-010 (low)                         |

Check-by-check accounting:

- **Structural** — 1 State inventory completeness: PASS (phases enumerated in
  rows 1–30; no undeclared runtime phase). 2 Initial state: PASS (single
  `RawOptions` entry; scope validation rows 1–2). 3 Reachability: PASS (all
  rows reachable by selectable options, conflicts, or error conditions;
  unreachable defensive `entry !== undefined` guard noted above is not a
  state/transition). 4 State×event completeness: PASS (every phase/item event
  is a transition, explicit skip, explicit error rejection, or
  invariant-skipped; no silent fall-through; non-directory abort is an
  observable rejection analysed in SM-002). 5 Determinism: PASS (manifest
  entries sorted at parse `manifest.ts:138`; loop order manifest-driven;
  broken-link checked before dir/link; file/other terminates in error rather
  than an alternate next state). 6 Dead ends and terminality: PASS (all
  branches terminate in command outcome or rejection; `PlanBlocked` is an
  intended operator-action pause per FR-013, not an unintended dead end).
  7 Traps and cycles: PASS (loop bounded by `plan.items`; re-running
  `--adopt-conflicts` on an already rewritten manifest is idempotent because
  plan is no longer blocked; snapshot adoption is content-addressed). 8
  Self-transitions and duplicate states: PASS (self-rows are per-item
  progression, not no-change side-effecting loops; implicit representation
  noted as info SM-001).
- **Semantic / safety** — 1 Guard correctness: FAIL (SM-002; scope guards
  rows 1–2 correct; local CLI has no authorization surface). 2 Invalid-event
  handling: PASS with caveat (scope errors `UsageError` exit 2; missing
  manifest hint; blocked apply exit 1; broken-link deliberate rejection note
  in human output; JSON note gap tracked under SM-008, not silent
  acceptance). 3 Side-effect integrity: FAIL (SM-003). 4 Atomicity and
  concurrency: FAIL (SM-004, SM-005). 5 Persistence and rehydration: FAIL
  (SM-005 crash window; no run resumption mid-loop; manifest schema
  rehydration itself is prior-audited C1/C2). 6 Invariant preservation: PASS
  (in-memory manifest update targets the matching name+host entry; `forkOf`
  only set when content diverges, `forks.ts:105-110`, `projection.ts:170`;
  snapshot exists before manifest references it at `projection.ts:159-181`).
  7 Timers/callbacks/zombies: N/A (no timers or unawaited callbacks; all
  side effects awaited). 8 Partial failure and compensation: FAIL (SM-003,
  SM-004, SM-005).
- **Verification** — 1 Test mapping: FAIL (SM-006). 2 Negative tests: FAIL
  (SM-006; broken-link CLI note residual already credited to prior reaudit
  SM-010). 3 Evidence commands: PASS for baseline suite only —
  orchestrator-run `npm test` → exit 0, 162/162 pass, 0 fail
  (duration_ms 6314.3956); auditor did not re-run it or static gates
  (limitation). 4 Observability: FAIL (SM-008, low). 5 Artefact drift: FAIL
  (SM-007, SM-009, SM-010, all low).

## Findings

### Structural findings

#### SM-001: Projection workflow phases are implicit control flow with no explicit adoption outcome

- Severity: info
- Confidence: confirmed
- Evidence: `src/cli/projection.ts:104-186` (phases encoded by `plan.blocked`,
  `options.adoptConflicts`, and local `adopted` at `:147,176,178`);
  `BuiltProjection` exposes only free-form `notes: string[]` (`:95-102,185`)
  and no structured record of adopted/skipped items or manifest rewrite.
- Affected: rows 10–22; states `Adopting`, `ManifestWritten`,
  `RewrittenClean`, `RewrittenBlocked`.
- Impact: partial states (adopted rows not yet persisted, or rewritten
  manifest with a still-blocked re-plan) are invisible to callers, JSON
  consumers, and tests; contributes to SM-003 and SM-008. No behavioural
  defect by itself.
- Recommendation: return an explicit outcome structure from
  `buildPlanForProjection` (e.g. adopted items with hashes/snapshot paths,
  skipped conflicts with reasons, and a manifest-rewritten flag) and render
  it in both human and JSON outputs.

### Semantic / safety findings

#### SM-002: Non-directory occupied conflicts enter the adoption path and abort the workflow

- Severity: medium
- Confidence: confirmed
- Evidence: adoption candidate guard excludes only `existing === "absent"`
  and `existing === "broken-link"` (`src/cli/projection.ts:149-158`), so
  `existing === "file"` or `"other"` proceeds to `adoptUnmanagedAsFork`
  (`:159-164`); that function rejects non-directories by throwing
  (`src/core/forks.ts:53-61`). Plan classification labels every occupied
  target conflict with "resolve it or adopt as Fork"
  (`src/core/plan.ts:224-234`).
- Affected: rows 15; `Adopting` state, conflict item event.
- Impact: a single target occupied by a regular file or special node
  deterministically aborts `--adopt-conflicts` with exit 1 instead of an
  observable per-item rejection note (as broken links get). When other
  adoptable conflicts precede it, the abort also leaves their side effects
  committed (SM-003); the user must resolve the target manually before the
  workflow can complete. Recoverable, hence medium.
- Recommendation: treat non-directory occupied targets like broken links —
  detect them in the orchestration guard (or return a structured rejection
  from adoption) and emit a per-item skip note so one item cannot abort the
  run.

#### SM-003: Multi-conflict adoption is not atomic — snapshot and journal effects commit before the manifest write

- Severity: medium
- Confidence: confirmed
- Evidence: the loop awaits `adoptUnmanagedAsFork` per item
  (`src/cli/projection.ts:148-177`), which creates the snapshot directory and
  appends a `fork-adopt` journal entry before returning
  (`src/core/forks.ts:63-102`); manifest in-memory mutation and
  `adopted = true` happen at `projection.ts:165-176`; the manifest file is
  written once only after the entire loop (`projection.ts:178-181`). The
  loop has no per-item `try`/`catch` and no compensation for already
  completed adoptions.
- Affected: rows 13–18; `Adopting` state, loop-failure exits.
- Impact: if a later conflict fails (non-directory SM-002, snapshot
  verification failure `forks.ts:85-90`, or IO error), earlier items have
  committed snapshots and `fork-adopt` journal entries while the manifest
  still points to the old revision; the command throws with no record of
  what was adopted. Snapshots are content-addressed and re-running is
  idempotent (re-adoption skips existing snapshot and journal), so recovery
  is possible, but journal state temporarily claims adoptions absent from
  the manifest and storage is left orphaned. Medium per recoverability.
- Recommendation: isolate each item's adoption failure into a skip note (or
  pre-validate all candidate targets before adopting any), and order
  persistence so the manifest commit is the last step after all adoptions
  succeed, optionally rolling back newly created snapshots/journal entries
  on abort.

#### SM-004: `apply --adopt-conflicts` commits the manifest rewrite before re-plan and apply validation

- Severity: medium
- Confidence: confirmed
- Evidence: `buildPlanForProjection` writes the rewritten manifest at
  `src/cli/projection.ts:178-181` and only then re-plans at `:181`; the
  result may still be blocked (row 21, e.g. a broken-link conflict skipped at
  `:152-158`, or a missing-revision conflict with `existing === "absent"`
  skipped at `:149-151`). `apply.ts:23-36` then prints the blocked plan,
  writes "plan blocked by N conflict(s); nothing applied" to stderr, sets
  exit 1, and returns without invoking `applyPlacementPlan`. If re-plan
  throws (row 22), the rewrite is also already committed.
- Affected: rows 21–22, 30; `ManifestWritten` → `RewrittenBlocked`,
  `ApplyRefused`.
- Impact: a user invoking `apply --adopt-conflicts` receives an explicit
  "nothing applied" refusal after the committed project manifest (or
  machine-local global manifest), snapshot store, and journal were already
  mutated. The manifest contains Fork revisions for adopted items while the
  remaining conflict blocks all placements. No rollback path in the CLI
  reverses manifest adoption (rollback operates on receipts only,
  `src/core/receipts.ts:373-454`); project manifests need manual VCS revert
  and the non-committed global manifest has no undo. Medium — recoverable
  but committed state changed on a path reported as zero-mutation.
- Recommendation: separate adoption from apply validation, or re-plan
  against the prospective in-memory manifest and only persist the rewrite
  when the resulting plan is unblocked; at minimum, surface the adopted
  subset and rewritten manifest in the blocked-apply message and JSON output
  rather than "nothing applied".

#### SM-005: Manifest rewrite is a non-atomic blind write over a stale read

- Severity: medium
- Confidence: confirmed — mechanism confirmed at `projection.ts:117,180`;
  crash and competing-writer timing inferred from code inspection
- Evidence: manifest text is read once at `src/cli/projection.ts:117`, then
  the whole manifest is serialized and written with direct
  `writeFile(manifestPath, serializeManifest(manifest))` after `mkdir` at
  `:178-180`; there is no temp-file+rename, no re-read/compare before write,
  and no file lock. Global scope defaults to `<dataDir>/manifest.json`
  (`:110-114`), which is machine-local and not committed
  (`src/state/paths.ts:6-9`); project scope defaults to committed
  `<project>/.skill-manager.json`.
- Affected: row 17 (and row 18 failure window); `ManifestWritten` state,
  manifest rewrite persistence.
- Impact: a crash or full disk mid-`writeFile` can truncate the manifest;
  for the global machine-local manifest this is unrecoverable assignment
  loss (next `plan`/`apply` fails manifest parsing), while the committed
  project manifest is recoverable only through VCS. Because the write
  overwrites from an earlier read, a concurrent hand edit or second
  `plan`/`apply --adopt-conflicts` process between read and write is
  silently lost (lost update). Medium under the single-user CLI assumption.
- Recommendation: write to a temporary file in the same directory and
  rename into place; optionally re-read/validate the manifest before commit
  (or document/guard single-writer operation with a lockfile) to reject
  concurrent modification.

### Verification findings

#### SM-006: Orchestration error and multi-conflict branches lack test coverage

- Severity: medium
- Confidence: confirmed
- Evidence: CLI tests reference projection behaviour only in
  `test/cli/placements.test.ts:96-136` (clean plan/apply/rollback),
  `:138-171` (apply blocked without adoption), and `:173-217`
  (single-conflict `plan --adopt-conflicts` success); `test/cli/help.test.ts:67-74`
  (option listed) and `:108-121` (missing manifest hint). Grep over `test/`
  finds no `buildPlanForProjection` / `adoptConflicts` coverage elsewhere.
  Orchestrator-run suite: `npm test` → 162/162 pass, exit 0
  (duration_ms 6314.3956) at this tree; the untested branches are exactly
  rows 2 (`toProjectionOptions` both/neither errors), 5, 6, 9, 12, 14, 15,
  16, 18, 19, 21, 22, 29, 30 (including `apply --adopt-conflicts` and
  manifest-rewritten-then-blocked), and JSON notes assertions. The prior
  placement reaudit already recorded the residual untested CLI broken-link
  skip note (SM-010); it is credited here, not counted anew.
- Affected: rows 2, 5–6, 9, 12, 14–16, 18–19, 21–22, 29–30; all three
  medium semantic findings (SM-002–SM-004).
- Impact: regressions in non-happy-path orchestration — non-directory abort,
  partial adoption, apply rewriting the manifest then refusing, scope usage
  errors — would pass the suite silently; the single happy-path adoption test
  checks the manifest and snapshot but not notes or JSON output. Severity
  medium because untested rows include medium-impact defective paths.
- Recommendation: add CLI tests for scope usage errors, manifest parse error,
  library missing, file/other conflict abort, mixed adoptable + broken-link
  conflicts under both `plan` and `apply --adopt-conflicts` (asserting
  manifest state, snapshot/journal state, exit code, and stderr text),
  re-adoption idempotency, and JSON note presence.

#### SM-007: `plan` is documented as read-only while `--adopt-conflicts` mutates committed and data-dir state

- Severity: low
- Confidence: confirmed
- Evidence: `src/cli/commands/plan.ts:1` ("show the placement plan for a
  projection (read-only)") and `:15-17` description "(itemized, read-only)";
  but `buildPlanForProjection` under `adoptConflicts && plan.blocked` creates
  snapshots and `fork-adopt` journal entries (`src/cli/projection.ts:146-176`,
  `src/core/forks.ts:63-102`) and rewrites the manifest file
  (`src/cli/projection.ts:178-181`). `test/cli/placements.test.ts:173-217`
  demonstrates `plan --adopt-conflicts` changing `.skill-manager.json`. The
  flag help at `src/cli/projection.ts:57-60` says "Adopt occupied targets as
  Fork revisions, then re-plan" without stating it writes state.
- Affected: rows 10–19, 27; `PlanOutput` from rewritten states.
- Impact: users or wrappers relying on the stated read-only contract can
  trigger persistent changes to the committed manifest and machine state via
  `plan --adopt-conflicts`; recovery for the global manifest is manual.
  Flag help gives partial warning, so severity low.
- Recommendation: reword the command description and flag help to state that
  `--adopt-conflicts` creates Fork snapshots and rewrites the manifest
  (making `plan` read-only only without the flag), or move adoption behind an
  explicit mutating command/option name.

#### SM-008: JSON outputs drop adoption and broken-link notes

- Severity: low
- Confidence: confirmed
- Evidence: `BuiltProjection.notes` is populated for broken-link skips and
  successful adoptions (`src/cli/projection.ts:144,152-156,172-175,185`);
  human formatting prints notes first (`src/cli/format.ts:99-102`) and both
  commands pass them in human mode (`src/cli/commands/plan.ts:26`,
  `src/cli/commands/apply.ts:28,42`). JSON mode prints only
  `built.plan` (`plan.ts:22-23`, `apply.ts:24-25`) or only the receipt
  (`apply.ts:38-39`); `notes` is never serialized.
- Affected: rows 23–30; `PlanOutput` and `ApplyExecuted` in JSON mode.
- Impact: machine-readable consumers see a rewritten plan (adopted item now
  `no-op`) or a blocked plan with no structured indication that the manifest
  was rewritten, which forks were adopted, where snapshots live, or why a
  broken-link conflict was skipped. Low per observability guidance.
- Recommendation: include structured notes/adoption outcomes in JSON output
  (or emit them to stderr) so automation can reconstruct the workflow
  transitions.

#### SM-009: CLI help lists "blocked plan" under exit 1, but `prismctl plan` exits 0 on a blocked plan

- Severity: low
- Confidence: inferred — mismatch confirmed, but which side is authoritative
  is not fixed by the spec (FR-012 is silent on exit codes); basis rung 4
- Evidence: `src/cli.ts:5` and `:33` plus help text `:31-35` define exit 1 as
  "runtime failure (blocked plan, doctor findings, drifted rollback)";
  `src/cli/commands/plan.ts:18-33` prints the blocked plan and never sets
  `process.exitCode` (exit 0), while `apply.ts:34` sets exit 1 on a blocked
  plan.
- Affected: row 25 (`PlanBlocked` → `PlanOutput`).
- Impact: scripts following the documented exit-code contract treat a
  blocked `plan` as success; conversely changing `plan` to exit 1 would
  break callers expecting a rendered plan to succeed. Low documentation /
  contract drift.
- Recommendation: choose and document one contract — either set exit 1 for a
  blocked `plan` or scope the help wording to `apply` and state that `plan`
  exits 0 while reporting `blocked: true`.

#### SM-010: Broken-link conflict guidance contradicts the adoption rejection

- Severity: low
- Confidence: confirmed
- Evidence: plan classification reason for broken links says "target is a
  broken link; resolve it or adopt as Fork" (`src/core/plan.ts:230-231`),
  while the orchestration adoption loop refuses broken links with "cannot
  adopt … remove it manually, then re-plan"
  (`src/cli/projection.ts:152-158`) and the adoption core fails `stat` on
  them (`src/core/forks.ts:53-61`; core test
  `test/core/forks.test.ts:78-96`).
- Affected: row 12; broken-link conflict item in `Adopting`.
- Impact: output from `plan` tells the user adoption is an available remedy
  for a broken link, then `--adopt-conflicts` refuses it and requires manual
  removal; operator confusion and wasted retry. Low artefact/guidance drift.
- Recommendation: align the plan reason with the adoption capability (offer
  only manual resolution for broken links) or support an explicit broken-link
  resolution path in adoption.

## Cross-machine interactions

- **Manifest read/write ↔ doctor:** doctor reads the same project manifest
  (`<project>/.skill-manager.json`) and the global manifest at
  `<dataDir>/manifest.json` (`src/core/doctor.ts:90-99,303-314`), matching the
  projection default paths (`src/cli/projection.ts:110-114`). After adoption,
  rewritten fork revision hashes flow into doctor budget estimation; doctor's
  drift classification itself is receipt-driven (prior audit).
- **Adoption snapshot ↔ plan source resolution:** re-plan resolves the
  rewritten `revisionHash` from the Library or from the snapshot store via
  `snapshotDirForHash` (`src/core/plan.ts:117-141`). This depends on the
  adoption core writing the snapshot before the manifest rewrite
  (`src/core/forks.ts:70-102` before `src/cli/projection.ts:180`); the current
  ordering satisfies it, making the rewritten item a no-op.
- **Projection workflow ↔ apply receipt machine (prior Machine B):** the
  workflow hands a clean plan to `applyPlacementPlan`
  (`src/cli/commands/apply.ts:37`, `src/core/receipts.ts:120-280`). The
  receipt machine's blocked-plan guard only sees `plan.blocked`; it has no
  knowledge of manifest adoption already committed (SM-004). Rollback only
  acts on receipt-owned placements (`src/core/receipts.ts:373-454`) and never
  reverses a manifest Fork rewrite; an apply that adopts forks and then fails
  partway leaves the adopted manifest in place (prior audit's partial-apply
  findings remain owned there).
- **Adoption journal ↔ guarded update:** `fork-adopt` journal entries written
  through the workflow (`src/core/forks.ts:93-102`) are advisory for doctor
  and are not consumed as update bases by the guarded update journal reader
  (prior audit cross-machine note: it reads `install|delegated-import|update`
  entries); adoption does not seed update bases. Journal entry lacks host
  scope (prior SM-006 territory), noted as observation only.
- **Manifest single-writer boundary:** within code, the projection workflow's
  rewrite is the only manifest file writer (grep over `src/`); all other
  assignment changes enter by hand-editing the committed manifest, which is
  why the blind rewrite in SM-005 can lose concurrent manual edits.

## Coverage and limitations

- Not verifiable: branch coverage percentage (no coverage tooling was run);
  runtime behaviour under mid-loop adoption failure, manifest-write failure,
  crash truncation, and concurrent writers was assessed by code inspection
  only — no fault injection or concurrency reproduction was performed. The
  baseline test pass was reported by the orchestrator and not re-executed by
  this audit due to the concurrent `dist-test` collision constraint.
- Inferred intent: rows 9, 16, 18, and 22 are exception transitions inferred
  from exception propagation and underlying filesystem/hash operations;
  SM-009's authoritative exit-code contract is inferred (spec silent);
  single-user CLI operation is carried over as an assumption from the prior
  placement audit. All other intent is backed by spec FR-012 / FR-013 /
  FR-016 and the acceptance scenario (rung 1), CLI help/prior audits (rung
  2), or tests (rung 3).
- Prior audit residual credited and not duplicated: untested CLI broken-link
  skip note (placement reaudit SM-010 residual); core placement lifecycle
  findings SM-001–SM-010 and R-001–R-003 remain owned by the placement audit
  and verification reaudit documents.
- Commands not run: `npm test`, `tsc`, `eslint`, format, and build were not
  executed by this audit (orchestrator-run `npm test` → 162/162 pass, exit 0,
  duration_ms 6314.3956 is cited instead); only read-only file/grep and
  `git status --short` / `git log -1` were run, showing a clean tree at
  commit `97ae8e7`.
- Audit date: 2026-12-16.
