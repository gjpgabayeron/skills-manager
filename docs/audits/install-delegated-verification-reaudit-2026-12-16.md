---
status: completed
date: 2026-12-16
---

# Install + delegated import — Verification Reaudit

**Overall: SOUND within audited scope and evidence** (original audit: UNSOUND) ·
Counts: 0 critical · 0 high · 0 medium · 4 low (R-001–R-004) · 0 info ·
Original findings: 9 closed · 1 partially closed (SM-008) · 1 mostly closed (SM-010)

## Scope and method

This is a scoped verification reaudit, not a fresh full audit. It covers
the same unit as the original audit — install + delegated import per
invocation (enum/status-driven plus persisted lifecycle across Library
folder, snapshot store, and `install`/`delegated-import` journal entries)
— evaluated against remediation commit `3ad71c7` (`fix(install): gate
delegated imports and harden writes`). The original report is
[install-delegated-state-machine-audit-2026-12-16.md](./install-delegated-state-machine-audit-2026-12-16.md);
its finding IDs (SM-001…SM-011) are reused here.

Source-of-truth hierarchy: spec FR-007 (`docs/specs/skills-manager-v1.md:172-173`),
FR-008 (`:174-176`), FR-009 (`:177-179`), FR-010 (`:180-182`), FR-020
(`:208-211`) > tests > code patterns (_inferred_).

Boundary — included: `src/sources/install.ts`, `src/sources/delegated.ts`,
CLI `src/cli/commands/install.ts` and `importDelegated.ts`, shared
`src/state/skill-lock.ts`, `src/core/scan.ts`, `src/state/journal.ts`,
`src/state/paths.ts`, Library folder and snapshot store. Excluded:
guarded update (audited separately; referenced as cross-machine),
placement lifecycle, import classification, locks parser, budget,
scanner internals as a standalone machine.

Evidence commands run for this reaudit:

- `npm test` → exit 0, **116 tests / 116 pass / 0 fail** (duration_ms 4895.1364)
- `npm run typecheck` → exit 0
- `npm run lint` → exit 0

No probes were run for this reaudit. Working tree clean at `3ad71c7`.

## Verdicts on the original findings

| ID     | Was    | Now                  | Evidence                                                                                                                                                                                                           |
| ------ | ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SM-001 | medium | **Closed**           | `copyLibraryStaged` (+hash verify, atomic rename) `src/sources/install.ts:321-345` called `:409`; existing path checks `:364-389`; test `test/sources/install.test.ts:280`.                                        |
| SM-002 | info   | **Closed**           | Redundant outer hash removed from `src/sources/delegated.ts`; single hash via `importFetchedSkill` `install.ts:359`; delegated tests `:164`, `:191`.                                                               |
| SM-003 | high   | **Closed**           | Delegated gate `delegated.ts:59-72` with `acknowledgeRisk` input `:25`; CLI option `src/cli/commands/importDelegated.ts:34-37`, pass-through `:55`; tests `install.test.ts:191`, `cli/sources.test.ts:106`.        |
| SM-004 | high   | **Closed**           | `assertValidSkillName` `install.ts:283-298`, called `install.ts:486`, `delegated.ts:49`, `importFetchedSkill:356`; tests `install.test.ts:221`, `cli/sources.test.ts:106`.                                         |
| SM-005 | high   | **Closed**           | Delegated stages placed dir into `mkdtemp(prismctl-delegated-)` via `copyPristine` `delegated.ts:51-56`; scans staged `:58`; imports staged `:76`; temp cleanup `:89-90`.                                          |
| SM-006 | medium | **Closed**           | `lstat(libraryPath)` ENOENT handling `install.ts:364-374`; non-directory throw `:376-379`; hash compare `:381-388`; test `install.test.ts:280`.                                                                    |
| SM-007 | medium | **Closed**           | Shared `acquireSkillLock` `src/state/skill-lock.ts:11-45`; held in `importFetchedSkill` `install.ts:357`/`:423`; `update.ts` imports `:25`, calls `:474`; tests `install.test.ts:314` + existing update lock test. |
| SM-008 | low    | **Partially closed** | High-risk refusals journaled via `journalInstallRefusal` `install.ts:458-468` at `:491`, `delegated.ts:60`; started intents `install.ts:399-408` before copy. Residual R-001.                                      |
| SM-009 | low    | **Closed**           | Local provenance adds `source`/`localPath` `install.ts:514-519`; test `install.test.ts:255`.                                                                                                                       |
| SM-010 | medium | **Mostly closed**    | New tests: `install.test.ts:191,221,255,280,314`, `cli/sources.test.ts:106`. Residual R-004.                                                                                                                       |
| SM-011 | low    | **Closed**           | CLI `import-delegated --acknowledge-risk` `src/cli/commands/importDelegated.ts:34-37`, pass-through `:55`; test `cli/sources.test.ts:106`.                                                                         |

## Transition diff

Post-remediation behaviour reconciled against every writer in
`install.ts`, `delegated.ts`, `skill-lock.ts`, and the CLI:

- Library copy is staged (`.name.staging-pid-time`), hash-verified, and
  atomically renamed; refusal/copy failures clean staging (`install.ts:321-345`).
- Snapshot store writes go through `ensureVerifiedSnapshot` (staging,
  verification, rename) shared with guarded update (`install.ts:236-266`).
- `install-started` / `delegated-import-started` intents precede Library
  copy; completion entries unchanged (`install.ts:394-408`).
- Delegated import stages placed directory into a temp root before scan
  and import (`delegated.ts:51-56`, cleanup `:89-90`).
- Name validation rejects path traversal and unsafe segments
  (`install.ts:283-298`).
- Shared per-skill lock (`skill-lock.ts:11-45`) serializes install,
  delegated import, and guarded update for the same skill name.
- Delegated high-risk/incomplete scan gate mirrors install and journals
  `install-refused` (`delegated.ts:59-72`).
- Local install journal entry records `source` and `localPath`
  (`install.ts:514-519`).

## Residual findings

### R-001 — Started intents are journaled but never reconciled; some refusals unjournaled (low, semantic)

- Evidence: `install.ts:399-408` appends `install-started` / `delegated-import-started`; nothing reads them on retry, so each retry appends another. Conflict/copy refusals (`install.ts:364-389`, `:321-345`) throw without `journalInstallRefusal`; `journalInstallRefusal` is used only at the high-risk gates (`install.ts:491`, `delegated.ts:60`).
- Impact: journal can contain multiple unmatched started intents after retries; conflict and copy failures lack a persistent refusal record for reconstruction.
- Recommendation: reconcile dangling started intents on retry and journal conflict/copy refusals via `journalInstallRefusal`.

### R-002 — Interrupted process can leave staging directories in Library/snapshot stores (low, structural)

- Evidence: cleanup of `.name.staging-*` and `<hash>.staging-*` directories happens only in catch blocks (`install.ts:328-343`, `:252-265`), not when a process is killed; `scanLibrary` (`src/core/scan.ts:54-61`) lists every directory child.
- Impact: orphan staging dirs after a kill appear as Library entries/warnings and linger until manual cleanup.
- Recommendation: prune stale staging directories (dead owning pid) at mutation entry points and ignore staging names during Library scans.

### R-003 — Stale lock from a crashed process permanently blocks installs/updates for that skill (low, semantic)

- Evidence: `src/state/skill-lock.ts:17-41` writes `owner.json` but never reads it; no PID liveness or expiry; release happens in `finally` (`install.ts:423`, `update.ts`). A crashed process leaves `.update-<key>.lock` behind; subsequent operations refuse until manual lock deletion. Shared by guarded update (`update.ts:474`).
- Impact: a crash can brick future install/update/import for one skill name with no in-code recovery.
- Recommendation: reclaim locks whose owner PID is dead while keeping conservative refusal for ownerless/unreadable locks.

### R-004 — No direct tests for live-mutation staging isolation or refusal journal entries (low, verification)

- Evidence: current tests cover happy paths, gates, names, conflicts, lock contention, provenance, and started-intent ordering (`test/sources/install.test.ts:46-337`; `test/cli/sources.test.ts:49,106`), but not a source mutating during import nor `install-refused` journal entries.
- Impact: regressions in those behaviours would not be caught by the suite.
- Recommendation: add focused tests for refusal journal entries and staging-isolation/reconciliation behaviour.

## Layer verdicts

- **Structural: PASS** — residual R-002 is low-grade only.
- **Semantic / safety: PASS** — residuals R-001, R-003 are low-grade only.
- **Verification: PASS** — residual R-004 is low-grade only.

## Cross-machine interactions

- Journal base bus: `install` / `delegated-import` entries seed guarded-update `findBaseHash` (`src/core/update.ts:161-163`); started/intent entries do not match the base filter.
- Shared snapshot machinery: `ensureVerifiedSnapshot` and aligned `copyPristine` walk are shared between install and guarded update; prior guarded re-audit residuals R-003/R-004 remain applicable.
- Shared lock: install, delegated import, and guarded update now share `.update-<sha256-prefix>.lock` under the data dir, so same-skill install/update/delegated operations are mutually excluded.
- Delegated provenance remains `confidence: "lower"` with `flagCounts` journaled; refusal records use shared `install-refused` type.
- `copyPristine`/`hashTree` share volatile/escaping/cycle rules; Library copies are staged and verified in install; `scanLibrary` treats staging-prefixed directories specially only insofar as filtering is added (see post-reaudit hardening).

## Coverage and limitations

- Not verifiable: concurrent/TOCTOU interleavings (SM-005/R-003) assessed by inspection and shared-lock semantics, not concurrent reproduction; crash timing assessed by code inspection, not fault injection.
- Inferred intent: single-writer expectation; FR-009 local provenance source expectation as applied to local folders.
- Commands not run: none beyond the listed gates for this reaudit; probes not run.
- Audit date: 2026-12-16; evaluated against commit `3ad71c7`.

## Post-reaudit hardening

After this reaudit, the four low residuals were addressed in the working tree
(not committed at document-writing time):

- R-001: `importFetchedSkill` reconciles dangling `<operation>-started`
  intents (reuses a matching intent instead of appending another; records a
  `*-reconciled` entry when a different target supersedes it) and journals
  conflict, snapshot, and copy refusals via `journalInstallRefusal`
  (`install.ts` around the conflict/verify/copy branches).
- R-002: `cleanupStaleStaging` removes `.name.staging-*` Library staging
  directories and `<hash>.staging-*` snapshot staging directories whose
  encoded owning pid is no longer alive; `scanLibrary` ignores staging-named
  directories (`src/core/scan.ts`).
- R-003: stale locks are reclaimed when `owner.json` names a dead pid;
  ownerless/unreadable locks remain conservative refusals
  (`src/state/skill-lock.ts`).
- R-004: added tests for conflict-refusal journal entries, dangling-intent
  reconciliation with stale staging cleanup, and stale-lock reclaim
  (`test/sources/install.test.ts`, 3 new tests).

Validation for the hardening changes: `npm test` → **119 tests / 119 pass /
0 fail**, exit 0; `npm run typecheck` → exit 0; `npm run lint` → exit 0;
Prettier check on changed files → clean.
