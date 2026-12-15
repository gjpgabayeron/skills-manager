---
status: active
date: 2026-12-15
---

# Skills Manager v1 implementation plan

## Objective

Deliver the system defined in the [Skills Manager v1
specification](skills-manager-v1.md): a local control plane that scans and
imports an existing skill collection, identifies revisions by content hash,
searches and installs skills into the Library, places them per project and
per agent host from approved plans with receipts and rollback, guards
upstream updates with diffs and risk flags, and reports drift, stale copies,
broken links, and listing-budget overruns. Governing decision:
[ADR-0001](../adr/0001-adopt-agents-skills-as-library.md). Domain terms:
[glossary](../../GLOSSARY.md).

## Scope and non-scope

- In scope: TypeScript CLI engine + local web UI in one `npx` package;
  five-host adapter registry (deep support for Claude Code, Codex, OpenCode);
  hash identity and dedupe; preview-first import; thin manifest over
  upstream locks; plan/apply/receipt/rollback; search/install (skills.sh,
  GitHub, local folder, git URL) with provenance and base snapshots;
  guarded update diffs with built-in security flags; advisory budget
  doctor; plain JSON/JSONL machine state, no database.
- Non-scope: marketplace hosting or publishing; direct ZIP/npm/plugin
  installs; built-in editor; automatic merge; fleet evals; team sync;
  desktop app; any code written before this plan is accepted.

## Approach summary

Delivery order is fixed: **the first deliverable is the standalone CLI**
(Phases 0–5, usable and complete without any UI), and **the web UI is a
second-phase wrapper** (Phase 6) that calls the same engine services the
CLI commands use — no domain logic duplicated in the web layer. Build the
engine first (scan → hash → plan → apply → receipt), then the sources that
feed it (search/install clients producing a fetched folder + provenance),
then the read-only doctor completing the CLI, and the web wrapper last. The
Library stays in place at `.agents/skills`
(ADR-0001); a manager data directory holds snapshots, receipts, and the
journal. Upstream lock files are read (and, for installs we perform, written
through the same shapes) but never forked.

## Phases and tasks

### Phase 0: Verify the facts the spec leaves open

Entry criteria: This plan is accepted.

Exit criteria: `docs/research/host-adapters.md` exists and is cited by the
adapter and hash tasks; both NEEDS CLARIFICATION items in the spec are
resolved or carried as explicit spec amendments.

- [ ] T001 Verify per-host placement paths and listing budgets for Claude Code, Codex, OpenCode, Cursor, Gemini — `docs/research/host-adapters.md`
- [ ] T002 Verify the skills.sh catalogue/search surface and the `npx skills` / `gh skill` install side effects worth importing after — `docs/research/host-adapters.md`
- [x] T003 Finalize the canonical tree-hash rules, including the volatile-file exclusion list and CRLF/LF normalization — `docs/research/host-adapters.md`
- [x] T004 Check npm package-name availability for the working title and record the chosen binary name — `docs/research/host-adapters.md`

### Phase 1: Engine skeleton and machine state

Entry criteria: Phase 0 exit criteria met.

Exit criteria: The CLI runs `scan` against a fixture Library and prints the
hash inventory; unit tests pass; no placement code exists yet.

- [x] T005 Scaffold the TypeScript package (CLI entry, test runner, build) — `package.json`, `tsconfig.json`, `src/cli.ts`
- [x] T006 Add machine-state layout: data dir resolution, JSON/JSONL journal, snapshot store paths — `src/state/paths.ts`, `src/state/journal.ts`
- [x] T007 Implement canonical tree hashing per T003 — `src/core/hash.ts`
- [x] T008 Implement read-only Library scan producing the revision inventory (hash, name, provenance, host placements found) — `src/core/scan.ts`

### Phase 2: Adapters and preview-first import

Entry criteria: Phase 1 exit criteria met.

Exit criteria: First-run import on a fixture mirroring the reference machine
(80 skills, 5 manual, duplicated real copies) produces a correct preview
plan with zero writes before approval (spec SC-001).

- [x] T009 Implement the Agent Host adapter registry with path resolution, shared-root labelling, and budget constants from T001 — `src/hosts/registry.ts`, `src/hosts/claude.ts`, `src/hosts/codex.ts`, `src/hosts/opencode.ts`, `src/hosts/cursor.ts`, `src/hosts/gemini.ts`
- [x] T010 Implement dedupe/grouping by content hash, with diverged same-name folders presented as distinct revisions — `src/core/identity.ts`
- [x] T011 Implement the import preview plan (adopt / already-managed / conflict) with no writes — `src/core/import-plan.ts`
- [x] T012 Parse upstream locks (`.agents/.skill-lock.json`, project `skills-lock.json`) and the thin manifest shape — `src/core/locks.ts`, `src/core/manifest.ts`

### Phase 3: Placements, receipts, and rollback

Entry criteria: Phase 2 exit criteria met.

Exit criteria: Seeded-conflict and drifted-rollback acceptance tests pass
(spec SC-002, SC-004); an apply followed by rollback restores the fixture
tree exactly for owned paths.

- [x] T013 Implement plan-before-apply generation: create/link/copy/no-op/conflict per path — `src/core/plan.ts`
- [x] T014 Implement placement execution: symlink → Windows junction → labelled copy fallback — `src/core/placements.ts`
- [x] T015 Implement receipts (owned paths, before/after state, warnings) and rollback that stops on drift — `src/core/receipts.ts`
- [x] T016 Implement adopt-as-Fork for Unmanaged conflicts — `src/core/forks.ts`
- [x] T017 Wire CLI commands: `scan`, `import`, `plan`, `apply`, `rollback`, `status` — `src/cli.ts`

### Phase 4: Search, install, and guarded updates

Entry criteria: Phase 3 exit criteria met; base-snapshot storage from T006
in use by T013–T015.

Exit criteria: Fixture install lands in the Library unplaced with
provenance and base snapshot (spec SC-003); both-sides-changed update is
blocked with a conflict list and zero writes.

- [x] T018 Implement skills.sh and GitHub search clients, annotated with Library state — `src/sources/skills-sh.ts`, `src/sources/github.ts`
- [x] T019 Implement thin installer: fetch pinned source to temp, snapshot base, import to Library, record provenance; local folder and git URL via the same fetch path — `src/sources/install.ts`
- [x] T020 Implement post-install import for delegated CLI installs, marked lower-confidence — `src/sources/delegated.ts` (depends: T019)
- [x] T021 Implement security flag heuristics (`!` execution, `Bash(*)`, scripts, network URLs, external refs) with acknowledgement gating — `src/core/security-flags.ts`
- [x] T022 Implement guarded update check: temp fetch, diff vs base snapshot, conflict blocking, no auto-merge — `src/core/update.ts` (depends: T019, T021)

### Phase 5: Doctor

Entry criteria: Phase 4 exit criteria met.

Exit criteria: One doctor run on a fixture reports a broken junction, a
stale copy, a drifted linked placement, and a budget overrun together
(spec SC-005). With this phase the first deliverable is complete: the CLI
alone performs the full v1 workflow (scan/import, search/install,
place/rollback, guarded updates, doctor) with no web UI involved.

- [x] T023 Implement drift detection: re-hash placements, snapshot drifted linked edits as new revisions — `src/core/doctor.ts` (depends: T007, T014)
- [x] T024 Implement per-host listing-cost estimation and advisory budget warnings — `src/core/budget.ts` (depends: T009)
- [x] T025 Add `doctor` CLI command and surface snapshot-store size — `src/cli.ts` (depends: T023, T024)

### Phase 6: Local web UI

Entry criteria: Phases 1–5 exit criteria met and the CLI deliverable
accepted as standalone; engine services are UI-independent. The web UI is a
wrapper over those services only — it MUST NOT reimplement engine logic.

Exit criteria: The projects × hosts matrix performs scan/plan/apply/doctor
over the same engine services; an unauthenticated request changes no state
(spec SC-006).

- [ ] T026 Add the loopback-only HTTP server with per-launch token and CSRF checks — `src/web/server.ts`
- [ ] T027 Build the Library view: revisions by hash, provenance, placements, search/install entry points from T018–T019 — `src/web/ui/library.ts` (depends: T026)
- [ ] T028 Build the projection matrix: per-project × per-host toggles, tag bulk actions, plan review with conflicts and adopt-as-Fork — `src/web/ui/matrix.ts` (depends: T026)
- [ ] T029 Build the doctor/updates view: drift, stale copies, broken links, budget warnings, guarded-update diffs with risk flags — `src/web/ui/doctor.ts` (depends: T026)

### Phase 6b: Optional terminal UI (stretch)

Entry criteria: The CLI deliverable (Phase 5) is accepted and the engine
services are UI-independent. This phase is optional stretch scope: it MUST
NOT block the CLI or web deliverables, and whether it activates (or is
promoted ahead of the web wrapper) is decided from CLI feedback.

Exit criteria (if activated): A `tui` command launches a filtered,
keyboard-operable terminal view over the same engine services as the CLI
and web UI, with no domain logic duplicated in the terminal layer.

- [ ] T033 Evaluate terminal-UI libraries and their testability, and record the choice — `docs/research/tui-options.md`
- [ ] T034 Add the optional `tui` command: skill list, project × host matrix, plan review, and doctor panes, accepting the same initial filters as the web wrapper (`--project`, `--host`, `--query`) — `src/tui/app.ts` (depends: T033)

### Phase 7: Package and verify

Entry criteria: Phase 6 exit criteria met.

Exit criteria: `npx` runs the CLI and UI from the packed artifact; the
spec's acceptance scenarios pass as automated tests; README documents the
workflow. This plan moves to `completed` only when every gate below ran.

- [ ] T030 Add end-to-end tests for every acceptance scenario in the spec — `test/acceptance/`
- [ ] T031 Finalize packaging (bin entry, files list) using the name from T004 — `package.json`
- [ ] T032 Write the README: quickstart, safety model, manifest/lock relationship — `README.md`

## Dependencies and blockers

- Phase 0 blocks everything: adapter paths, budget constants, and hash
  rules are lookup tasks, not guesses (T001–T003).
- Phase 3 depends on Phase 2's plan types; Phase 4's guarded update depends
  on Phase 3's snapshot/receipt machinery; Phase 6 depends on the engine
  being UI-independent (Phases 1–5).
- External surfaces (skills.sh catalogue, GitHub API, upstream lock
  formats) may change; T002 records the versions/shapes relied on, and a
  change there amends the spec rather than silently breaking the clients.
- Windows junction behaviour is assumed proven on the reference machine;
  symlink support elsewhere is verified in T014's tests.

## Risks

| Risk                                                 | Likelihood | Impact | Mitigation                                                                               | Owner |
| ---------------------------------------------------- | ---------- | ------ | ---------------------------------------------------------------------------------------- | ----- |
| A host changes its skills directory or listing rules | Medium     | High   | Adapter registry isolates paths/budgets; T001 re-verifiable per host                     | —     |
| Upstream lock formats change under us                | Medium     | Medium | Locks are read through one module (T012); manifest holds only the delta                  | —     |
| An apply corrupts an Unmanaged skill                 | Low        | High   | Plan-block on conflicts (FR-013), receipts, owned-paths-only rollback; acceptance-tested | —     |
| Local server exposed beyond loopback                 | Low        | High   | Loopback bind, per-launch token, CSRF (FR-001); SC-006 test                              | —     |
| Snapshot archive grows unbounded                     | Medium     | Low    | Doctor reports size (T025); pruning is a later explicit feature, never silent            | —     |
| Hash canonicalization misidentifies revisions        | Medium     | High   | T003 finalizes rules before identity is trusted; CRLF fixture tests                      | —     |

## Rollout and rollback

Rollout is local and incremental: each phase is usable/throwaway-safe on
fixture Libraries before touching the real `.agents/skills`; the package is
consumed via `npx` with no machine-wide install. Rollback at the document
level: this plan returns to `draft` with a dated Progress entry rather than
being rewritten. Rollback at the product level is the receipt mechanism
(FR-015) — and, while unimplemented, the strongest guarantee is that no
phase before Phase 3 writes anything outside fixture directories.

## Verification and definition of done

- Phase gates: the exit criteria above, each backed by named tests (hash
  fixtures, seeded conflicts, tree comparisons), not by manual inspection.
- Whole-plan gate: every spec acceptance scenario automated (T030), the
  packed `npx` artifact exercised end-to-end (T031), and the local-server
  authentication test passing (SC-006).
- Done means these gates ran and their results are recorded in Progress;
  code existing without gate evidence does not count as done.

## Progress

- 2026-12-15: Plan drafted from the settled design (grilling rounds 1–3);
  no implementation started, per user instruction. Phase 0 is the entry
  point when work resumes.
- 2026-12-15: Delivery order clarified by the user: first deliverable is
  the CLI version (Phases 0–5 standalone); the web UI follows as a wrapper
  over the CLI's engine services (Phase 6).
- 2026-12-15: Optional terminal UI recorded as stretch Phase 6b (T033–T034),
  activatable after CLI acceptance without blocking CLI/web deliverables.
- 2026-12-15: User approved the implementation sequence. Spec accepted;
  this plan active. Revision policy while active: phases and tasks MAY be
  revised as development learning requires, recorded as dated Progress
  entries here (never silently rewritten history); material spec changes
  are recorded as visible amendment notes in the spec per its lifecycle.
- 2026-12-15: Revision: T005 package/CLI skeleton started in parallel with
  Phase 0 research. Only research-independent scaffolding moved early; the
  package/binary name stays a placeholder until T004 rules on availability,
  and Phases 1–5 engine work still waits for the Phase 0 exit criteria.
- 2026-12-15: Phase 0 research delivered in `docs/research/host-adapters.md`
  (T001–T004 evidence). Claude (1% / 1,536-char cap) and Codex (2% / 8,000-char
  fallback) budgets verified; Cursor, Gemini, and OpenCode budgets remain
  unpublished and are carried as explicit unknowns. Volatile-exclusion hash
  rules are proposed there, pending acceptance before T007 relies on them.
  `skills-manager` is taken unscoped on npm; free candidates recorded —
  binary/package name choice still pending. Codex `.codex/skills` roots are
  source-verified but deprecated/undocumented; use needs a runtime probe.
- 2026-12-15: Project baseline scaffolded (init-scaffold): ESLint flat
  config, Prettier, Husky + commitlint, editorconfig/gitattributes, `.nvmrc`
  (Node 24), GitHub Actions CI workflow (inert until a GitHub remote exists),
  and PR template. TypeScript strictest flags enabled. Verified locally:
  `format:check`, `lint`, `typecheck`, and `build` all pass; 169 packages
  installed, 0 vulnerabilities. No test script/runner yet (gap, Phase 1).
  Files staged (20) but not committed — first commit awaits explicit opt-in.
- 2026-12-15: Name adopted (T004 satisfied). Brand name is **Prism** — one
  canonical Library beam split into a distinct, tailored spectrum per Agent
  Host. Package and binary name is `prismctl` (checked free on npm
  2026-12-15; registration not yet claimed, publish remains Phase 7/T031).
  `package.json`, CLI help text, README, and glossary title updated; spec
  and plan filenames keep the `skills-manager` slug for link stability.
- 2026-12-15: Volatile-file exclusions accepted as proposed (T003 satisfied).
  The `sm-tree-sha256-v1` list in `docs/research/host-adapters.md` §3.2 is
  adopted, including the two-hash rule; the spec's matching
  NEEDS CLARIFICATION is resolved and FR-005 amended accordingly. T007 may
  now implement against these rules.
- 2026-12-15: Phase 1 complete (T005–T008). Test runner is Node's built-in
  `node:test` over compiled tests (`npm test`, 12 tests, no new dependency);
  CI gained a Test step. Machine state resolves per-OS with a `PRISMCTL_HOME`
  override (`src/state/paths.ts`) plus an append-only JSONL journal
  (`src/state/journal.ts`); resolution alone never writes. Canonical hashing
  (`src/core/hash.ts`) matches both upstream `computedHash` test vectors,
  normalizes CRLF for text only, excludes volatile paths at any depth while
  listing them, and keeps escaping/looping links out with warnings. The CLI
  `scan` command (`--library`, `--json`) is read-only and verified against a
  fixture Library. No placement code exists yet. Gates: `format:check`,
  `lint`, `typecheck`, `build`, and `test` all pass.
- 2026-12-15: Phase 2 complete (T009–T012). The five-host adapter registry
  (`src/hosts/`) encodes native write roots per the T001 research, with
  compatibility/shared roots observation-only and labelled all-or-nothing
  (Codex `.agents` roots shared; deprecated `.codex` roots observed pending
  the Phase 3 runtime probe; Gemini's `.agents` alias observed, never
  written). Verified budget constants for Claude/Codex; the other three hosts
  carry `verified: false`. Identity grouping (`src/core/identity.ts`) dedupes
  by content hash and presents diverged same-name folders as distinct
  revisions. Upstream locks parse tolerantly (`src/core/locks.ts`): global
  `skillFolderHash` is a GitHub tree SHA, project `computedHash` is our
  hash kind; the thin manifest (`src/core/manifest.ts`) models only
  per-host assignments, link/copy mode, Forks, and manual skills. The CLI
  `import` preview is read-only (`--apply` refuses until Phase 3): verified
  on a fixture mirroring the reference machine (zero writes proven by tree
  digest) and by a real-machine smoke run — 97 names (96 adopt, 1 conflict:
  `figma-design-to-code` diverged copies; `use-railway` copies hash
  identical), 22 provenance-manual names (the 5 unlocked Library skills plus
  host-only installs), exactly 75 lock-matched names. 31 tests pass; all
  gates pass. No placement execution yet (Phase 3).
- 2026-12-15: Phase 3 complete (T013–T017). Plan-before-apply
  (`src/core/plan.ts`) classifies each manifest assignment as
  link/copy/no-op/conflict against the Library and the snapshot store,
  resolving sources by content hash; an occupied target with different
  content — or a missing revision — blocks the whole plan. Placement
  execution (`src/core/placements.ts`) tries symlink, then Windows
  junction, then a labelled copy fallback; every create is hash-verified.
  Receipts (`src/core/receipts.ts`) record owned paths with before/after
  state and are journaled locally; rollback removes only owned placements
  still matching their recorded after-state — drifted placements are left
  untouched and reported, others are still removed. Adopt-as-Fork
  (`src/core/forks.ts`) snapshots Unmanaged occupied content (volatile
  files excluded) into the content-addressed store and rewrites the
  manifest entry to the Fork revision with `forkOf`, via
  `plan --adopt-conflicts`. CLI `plan`/`apply`/`rollback`/`status` are
  wired (`src/cli.ts`); blocked apply exits 1 with zero writes, including
  no data-directory creation (SC-002). Apply followed by rollback restores
  the fixture tree exactly (SC-004). 42 tests pass; all gates pass. Codex
  `.codex` write roots remain observation-only — the runtime probe is
  deferred and non-blocking for Phase 4.
- 2026-12-15: Phase 4 complete (T018–T022). Search clients
  (`src/sources/skills-sh.ts` via the legacy unauthenticated endpoint,
  `src/sources/github.ts` via the GitHub API) return results annotated with
  Library state — installed revision, placements, update availability
  (FR-024). The thin installer (`src/sources/install.ts`) fetches skills.sh,
  GitHub, local-folder, and git-URL sources to a temp dir, runs the security
  flag scan (`src/core/security-flags.ts`: dynamic `!` execution,
  `Bash(*)`, bundled scripts, network URLs, external instruction refs), and
  requires explicit acknowledgement for high-risk results before any write
  (FR-020); it then stores a pristine base snapshot and imports into the
  Library unplaced, refusing to overwrite a different-content same-name
  folder, with provenance journaled (FR-008/FR-009). Delegated-CLI installs
  are imported from their placed result and marked lower-confidence
  (`src/sources/delegated.ts`, FR-010). Guarded updates
  (`src/core/update.ts`) fetch upstream to temp and three-way-diff against
  the base snapshot: upstream-only changes apply, local-only changes are
  kept, and both-sides-changed files block the update with a conflict list
  and zero writes — no auto-merge (FR-018/FR-019, SC-003). CLI
  `search`/`install`/`update`/`import-delegated` are wired (`src/cli.ts`).
  56 tests pass; all gates pass.
- 2026-12-15: Phase 5 complete (T023–T025) — the first deliverable is
  complete: the CLI alone performs the full v1 workflow. Doctor
  (`src/core/doctor.ts`) re-hashes host placements in one run and reports
  drifted linked placements, stale copy placements (managed copies whose
  Library revision moved on, distinguished via receipts), diverged duplicate
  copies, broken links, and budget overruns (FR-022, SC-005); external edits
  to linked placements are snapshotted as new revisions on detection, and
  placements themselves are never altered (FR-023). Listing-cost estimation
  (`src/core/budget.ts`) extracts each skill's frontmatter description,
  estimates per-host listing characters against the adapter budgets
  (verified hosts warn, unverified hosts report cost only), and flags
  descriptions over the per-entry cap — warnings never block an apply
  (FR-021). The `doctor` CLI command exits 1 when findings exist and always
  surfaces snapshot-store size (revision count and bytes; no silent
  pruning). 63 tests pass; all gates pass.
- 2026-12-15: Placement-lifecycle state-machine audit remediated
  (`docs/audits/placement-lifecycle-state-machine-audit-2026-12-15.md`,
  findings SM-001–SM-010). Partial applies now record the failed
  placement in the receipt (marked created only when our create actually
  landed the intended revision), the receipt file is flushed after every
  placement with an `apply-started` journal entry up front (crash window
  closed), and each target is re-inspected immediately before creation —
  content that arrived after planning aborts the apply instead of being
  overwritten, with a matching guard in `createPlacement`. Rollback
  journal entries now record `removedTargets` and doctor's receipt fold
  honors them (legacy entries without the field exclude their whole
  receipt), so rolled-back copies classify as diverged rather than
  stale. Doctor drift snapshots are idempotent across runs, fork
  adoptions are journaled (`fork-adopt`, new snapshots only), and
  `readReceipt` validates every entry's name/targetPath/created fields.
  Six new tests cover partial apply, changed-since-planning abort,
  repeat rollback, broken-link adoption, drift idempotency, and the
  rollback fold. 69 tests pass; all gates pass.
- 2026-12-15: CLI built on commander 15.1.0 (the only runtime
  dependency): one module per command under `src/cli/commands/`, shared
  context/formatting/projection helpers under `src/cli/`, and a thin
  entrypoint (`src/cli.ts`) owning the 0/1/2 exit contract — bare
  invocation prints help on stdout exit 0, unknown subcommands are usage
  errors even with `--help`, and `copyInheritedSettings` makes
  subcommand parse errors exit 2. Requires Node >=22.12.0 (commander's
  floor); `--version` prints the bare version number and `--opt=value`
  syntax is accepted. Human output follows the skills.sh installer
  feel: bar-framed intro/outro sections, semantic color (green ok,
  yellow warning, red blocked/error, dim hashes/paths), aligned tables
  for scan/import/plan/doctor, glyph log lines, and stderr spinners for
  the heavier commands — all via `src/cli/style.ts` and
  `src/cli/format.ts`. Per-command `--help` prints real usage for every
  command and documents the exit-code contract; missing manifest and
  Library errors name the path searched and the remedy instead of raw
  ENOENT. Framing and color engage only on an interactive TTY
  (`NO_COLOR`/`TERM=dumb` respected; color via `util.styleText`
  feature-detected), so piped output and every `--json` payload stay
  byte-identical. 95 tests pass; all gates pass; demo lifecycle
  verified end to end.
- 2026-12-15: Gradient ASCII "PRISM" banner on root help
  > (`renderBanner` in `src/cli/style.ts`, wired via commander
  > `addHelpText("before", ...)` in `src/cli.ts`): white → deep prism blue
  > (#0B16C9) truecolor gradient top-to-bottom, gated on TTY framing plus
  > `COLORTERM=truecolor|24bit` (cyan fallback when colored without
  > truecolor, plain block art under NO_COLOR, no lines when piped so
  > `--json` and piped output stay byte-identical). Five new tests in
  > `test/cli/banner.test.ts`; 95 tests pass; all gates pass.
