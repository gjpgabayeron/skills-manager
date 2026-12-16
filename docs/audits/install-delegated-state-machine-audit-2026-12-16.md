---
status: completed
date: 2026-12-16
---

# Install + delegated import state machine audit

> **Overall result: UNSOUND**
> Findings: 0 critical · 3 high · 4 medium · 3 low · 1 info

## Audit scope and method

- Machine(s) audited: install + delegated import per invocation — enum/status-driven + persisted lifecycle. State lives in the Library folder, the content-addressed snapshot store, and `install`/`delegated-import` journal entries that also seed guarded-update base resolution (`src/core/update.ts:161-163`); each invocation re-derives state, and no stored status field exists.
- Audit unit: install + delegated import (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/sources/install.ts`, `src/sources/delegated.ts`, CLI `src/cli/commands/install.ts` and `src/cli/commands/importDelegated.ts`, shared helpers (`src/core/hash.ts`, `src/core/security-flags.ts`, `src/state/journal.ts`, `src/state/paths.ts`), Library folder and snapshot store.
- Boundary — excluded: guarded update (audited; cross-machine links only), placement lifecycle, import classification, locks, budget, scanner internals as a standalone machine.
- External dependencies: local/git upstream sources, placed host directories, Library/snapshot/journal stores, operator CLI actions; no timers or callbacks.
- Source-of-truth hierarchy used: spec FR-007 (`docs/specs/skills-manager-v1.md:172-173`), FR-008 (`:174-176`), FR-009 (`:177-179`), FR-010 (`:180-182`), FR-020 (`:208-211`), Library-only scenario (`:106-113`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → 110 tests, 110 pass, 0 fail, exit 0 (duration_ms 4610.4587); typecheck/lint/format NOT run for this audit. Temporary probe script created in repo root, run, then deleted (`git status --short` clean afterwards):
  - Probe A (delegated high-risk): `importDelegatedInstall` on a skill with `allowed-tools: Bash(*)` and ``!`id` `` succeeded with `security.highRisk === true` and a Library folder created — no acknowledgement gate.
  - Probe B (name traversal): `installSkill({name: "../escaped"})` wrote outside `libraryDir` to `<root>/escaped/SKILL.md`.
  - Probe C (partial Library copy): pre-created `library/beta/SKILL.md` only; re-running install threw `library already contains "beta" with different content; refusing to overwrite` — stuck, requiring manual cleanup.
  - Probe D (local provenance): local install journal keys `[ts, type, sourceKind, confidence, flagCounts, name, hash, snapshotDir, libraryPath, alreadyInstalled]`; no source spec/path.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Verified passes credited: Library-only outcome with no placements (FR-008 — test `test/sources/install.test.ts:62-64`); idempotent same-hash reinstall (`alreadyInstalled`); git URL install resolves and records commit and source URL; high-risk install refusal with zero writes (`install.ts:383-389`; test `:92-120`); snapshot staged and verified via `ensureVerifiedSnapshot` (`install.ts:235-265`); local source staged into temp before scan (`install.ts:145-149`); delegated import records `confidence: "lower"` and `flagCounts`; volatile/escaping/cycle rules aligned with `hashTree` in `copyPristine`.

## Reconstructed state machine

### Install + delegated import

```mermaid
stateDiagram-v2
    [*] --> Preparing
    Preparing --> Rejected: local source missing / git failure / placed path invalid
    Preparing --> RefusedHighRisk: install & requiresAcknowledgement & no ack
    Preparing --> RefusedExisting: Library hash differs / snapshot verify fails
    Preparing --> Snapshotting: hash computed, no Library conflict
    Preparing --> Journaling: same hash already installed (alreadyInstalled)
    Preparing --> Snapshotting: delegated import — high-risk scan not gated (SM-003)
    Snapshotting --> Journaling: snapshot verified
    Snapshotting --> Rejected: verification failed, staging removed
    Snapshotting --> CopyingLibrary: verified and not alreadyInstalled
    Journaling --> Journaling: skip
    CopyingLibrary --> Journaling: copy completes
    CopyingLibrary --> PartialFailed: copy throws or process dies
    Journaling --> Installed: journal append completes
    Journaling --> PartialFailed: journal append throws or process dies
    PartialFailed --> Preparing: retry converges after full copy; stuck if partial
    Installed --> [*]
    Rejected --> [*]
    RefusedHighRisk --> [*]
    RefusedExisting --> [*]
```

| #   | State            | Event                                             | Guard                                                                                | Action / side effects                                                                       | Next state (or rejection)       | Evidence                                               | Certainty                                |
| --- | ---------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| 1   | `[*]`            | install / import-delegated invoked                | —                                                                                    | create temp root, resolve source                                                            | `Preparing`                     | `install.ts:367-370`; `delegated.ts:34-39`             | confirmed                                |
| 2   | `Preparing`      | resolve/fetch                                     | local path missing or not dir; git clone/checkout fails; placed path missing/not dir | throw, zero writes                                                                          | `Rejected`                      | `install.ts:137-149`, `:154-159`; `delegated.ts:34-38` | confirmed                                |
| 3   | `Preparing`      | install                                           | `requiresAcknowledgement(security)` and no `acknowledgeRisk`                         | throw before any write                                                                      | `RefusedHighRisk`               | `install.ts:382-389`                                   | confirmed                                |
| 4   | `Preparing`      | import-delegated                                  | high-risk or incomplete scan                                                         | **no gate exists**; scan result discarded except return/journal                             | proceeds to `Snapshotting`      | `delegated.ts:41-56`                                   | confirmed (SM-003)                       |
| 5   | `Preparing`      | compute hash                                      | Library folder absent                                                                | `alreadyInstalled=false`                                                                    | `Snapshotting`                  | `install.ts:292-316`                                   | confirmed                                |
| 6   | `Preparing`      | compare Library hash                              | existing hash differs                                                                | throw `refusing to overwrite`                                                               | `RefusedExisting`               | `install.ts:298-305`                                   | confirmed                                |
| 7   | `Preparing`      | compare Library hash                              | hash equal                                                                           | `alreadyInstalled=true`                                                                     | `Journaling`                    | `install.ts:299-300`, `:318-320`                       | confirmed                                |
| 8   | `Preparing`      | hashTree error other than "refusing to overwrite" | catch swallows error as "absent"                                                     | continues import                                                                            | `Snapshotting` (defect)         | `install.ts:306-314`                                   | confirmed (SM-006)                       |
| 9   | `Snapshotting`   | ensureVerifiedSnapshot                            | copy hash equals expected                                                            | rename staging into place                                                                   | `Journaling` / `CopyingLibrary` | `install.ts:235-265`, `:317`                           | confirmed                                |
| 10  | `Snapshotting`   | ensureVerifiedSnapshot                            | copy hash mismatch                                                                   | staging removed, throw                                                                      | `Rejected`                      | `install.ts:254-264`                                   | confirmed                                |
| 11  | `Snapshotting`   | copy to Library                                   | verified and `!alreadyInstalled`                                                     | `copyPristine(sourceDir, libraryPath)`                                                      | `CopyingLibrary`                | `install.ts:318-320`, `:178-226`                       | confirmed                                |
| 12  | `CopyingLibrary` | copy                                              | copy throws or process dies                                                          | partial Library folder, no journal                                                          | `PartialFailed`                 | `install.ts:178-226`, `:319`; probe C                  | confirmed (throw paths); inferred (kill) |
| 13  | `CopyingLibrary` | copy completes                                    | —                                                                                    | none                                                                                        | `Journaling`                    | `install.ts:319`                                       | confirmed                                |
| 14  | `Journaling`     | append journal                                    | append succeeds                                                                      | `{type: install\|delegated-import, name, hash, snapshotDir, libraryPath, alreadyInstalled}` | `Installed`                     | `install.ts:322-329`, `:391-413`; `delegated.ts:48-55` | confirmed                                |
| 15  | `Journaling`     | append journal                                    | append throws or dies                                                                | Library + snapshot exist, no base record                                                    | `PartialFailed`                 | `install.ts:322-329`; `journal.ts:12-35`               | confirmed (throw); inferred (kill)       |
| 16  | `PartialFailed`  | retry                                             | Library complete (`alreadyInstalled`)                                                | converges, appends journal                                                                  | `Installed`                     | `install.ts:298-300`, `:322-329`                       | confirmed                                |
| 17  | `PartialFailed`  | retry                                             | Library partial (hash differs)                                                       | throws `refusing to overwrite`                                                              | `RefusedExisting` (stuck)       | `install.ts:298-305`; probe C                          | confirmed (SM-001)                       |

State×event gap note: the delegated variant has no `RefusedHighRisk` transition (row 4); the partial-copy state lacks in-code recovery (row 17).

## Layer verdicts

| Layer             | Verdict | Basis                                                                        |
| ----------------- | ------- | ---------------------------------------------------------------------------- |
| Structural        | FAIL    | SM-001 (medium), SM-002 (info)                                               |
| Semantic / safety | FAIL    | SM-003, SM-004, SM-005 (high); SM-006, SM-007 (medium); SM-008, SM-009 (low) |
| Verification      | FAIL    | SM-010 (medium), SM-011 (low)                                                |

Timer/callback check: N/A — no timers or callbacks exist in the audited modules.

## Findings

### Structural findings

#### SM-001: A partial Library copy is a non-terminal dead end

- Severity: medium
- Confidence: confirmed — probe C reproduced the stuck state
- Evidence: `src/sources/install.ts:319` writes `copyPristine` directly into `libraryPath`; no write-ahead intent/journal before copy (journal appended last, `:322-329`); retry compares the partial folder hash (`:298-305`) and throws `refusing to overwrite`; Probe C reproduced the stuck state.
- Affected: `CopyingLibrary → PartialFailed → Preparing → RefusedExisting` (rows 12, 16, 17)
- Impact: Crash or error mid-copy leaves an untracked partial Library folder that no retry can replace; manual deletion is needed, and a snapshot may exist without a journal base entry.
- Recommendation: Stage the Library copy in a temp dir then rename; or write a write-ahead intent plus resume/repair of the partial dir.

#### SM-002: Delegated import hashes twice and overwrites its journal hash

- Severity: info
- Confidence: confirmed — code inspection
- Evidence: `src/sources/delegated.ts:40` computes `hash = hashTree(placedPath).hash`, passes `hash` inside `journalEntry` (`:51`), then `importFetchedSkill` recomputes and spreads `hash` over it (`install.ts:292`, `:322-329`).
- Affected: `Preparing` hash derivation and the `delegated-import` journal entry
- Impact: None behavioural; wasted full-tree hash and a misleading duplicated field.
- Recommendation: Drop the outer hash computation (or use it to detect mid-operation mutation) in favour of the single hash inside `importFetchedSkill`.

### Semantic / safety findings

#### SM-003: Delegated import has no security acknowledgement gate

- Severity: high
- Confidence: confirmed — probe A
- Evidence: `src/sources/delegated.ts:41` computes `security = scanSkillFolder(placedPath)` and never checks it — the result is only returned and its `flagCounts` journaled (`:54`, `:58`); `ImportDelegatedInstallInput` has no `acknowledgeRisk` (`:11-17`); CLI `src/cli/commands/importDelegated.ts` exposes no `--acknowledge-risk`; Probe A imported a high-risk skill (`Bash(*)` + ``!`id` ``) into the Library successfully. Spec FR-020 (`docs/specs/skills-manager-v1.md:208-211`): before **any install or update apply**, high-risk results MUST require explicit acknowledgement. Contrast `install.ts:382-389` and `update.ts:541-560`.
- Affected: `Preparing` for `import-delegated`; missing `RefusedHighRisk` transition (row 4)
- Impact: Unvetted high-risk or unscannable content (delegated installs are already lower-confidence) is copied into the managed Library with no acknowledgement and no refusal record.
- Recommendation: Gate `importDelegatedInstall` on `requiresAcknowledgement(security)` with an `acknowledgeRisk` input and CLI option matching install/update.

#### SM-004: Unvalidated name allows path traversal outside the Library

- Severity: high
- Confidence: confirmed — probe B
- Evidence: `src/sources/install.ts:379` takes `input.name` with no validation; `:293` builds `libraryPath = join(libraryDir, name)`. `src/sources/delegated.ts:39` does the same. Probe B: `installSkill({ name: "../escaped" })` wrote `escaped/SKILL.md` outside the library dir.
- Affected: `Preparing → Snapshotting → CopyingLibrary` (rows 5, 11); `install` and `import-delegated` `--name`
- Impact: A caller-supplied name can write a skill folder (and later updates/snapshots keyed by name) anywhere the process can write, corrupting unrelated dirs; no validator exists on `--name` or API callers.
- Recommendation: Validate the skill name as a single safe path segment (reject separators, `..`, reserved names, empty) at both entry points — ideally a shared helper.

#### SM-005: Delegated import reads the live placed directory without staging

- Severity: high
- Confidence: confirmed by code inspection (window not fault-injected)
- Evidence: `src/sources/delegated.ts:34` resolves the real placed path and passes it live as `sourceDir` to `importFetchedSkill` (`:43-56`); scan runs on the live path (`:41`). Inside `importFetchedSkill`, `hash` is computed (`install.ts:292`), snapshot verified (`:317`, `ensureVerifiedSnapshot`), then the Library is copied (`:319`) with no re-verification of the source. Local installs already stage the source into a temp root (`install.ts:145-149`).
- Affected: `Preparing → Snapshotting → CopyingLibrary` for `import-delegated` (rows 4, 11)
- Impact: If the placed dir changes during import (another tool/user editing), scan, snapshot, recorded hash, and Library content can disagree; snapshot verification catches source drift only for the snapshot stage; the Library copy is unverified and can diverge from the recorded base.
- Recommendation: Stage the placed dir into a temp root before hashing/scanning, import from the staged copy, mirroring the local install.

#### SM-006: Library hash errors are swallowed and treated as absent

- Severity: medium
- Confidence: confirmed — code inspection
- Evidence: `src/sources/install.ts:298-314` — the catch rethrows only when `error.message.includes("refusing to overwrite")`; all other errors from `hashTree(libraryPath)` fall through to "Library folder absent: import below", then `copyPristine(sourceDir, libraryPath)` at `:319` copies into the contested path.
- Affected: `Preparing` conflict check (rows 6, 8)
- Impact: A transient/permission hashing error on an existing Library folder is misread as absence; copy can merge into or overwrite differing managed content instead of refusing; a library path occupied by a non-directory surfaces an obscure mkdir error.
- Recommendation: Treat only ENOENT-class absence as "not installed" (e.g. `lstat` first), rethrow other hash errors, and validate `libraryPath` absent or a directory before copying.

#### SM-007: No per-skill concurrency guard for install/delegated import

- Severity: medium
- Confidence: inferred — absence of locking confirmed, interleaving outcome inferred
- Evidence: No lock in `installSkill` (`install.ts:364-432`), `importDelegatedInstall` (`delegated.ts:31-59`), or `importFetchedSkill` (`:288-332`), unlike guarded update `acquireUpdateLock` (`update.ts:395-429`).
- Affected: concurrent `CopyingLibrary → Journaling` invocations for the same skill name (rows 11–14)
- Impact: Two concurrent installs for the same name can interleave `copyPristine` into the same Library folder (partial/merged tree) and append mismatched journal entries.
- Recommendation: Reuse the per-skill lock pattern from guarded update around install/import mutations.

#### SM-008: Failures and refusals are not journaled; the journal is written last

- Severity: low
- Confidence: confirmed — code inspection
- Evidence: Install security refusal throws at `install.ts:383-389` with no journal entry (delegated has no refusal path at all); journal append is the final step (`:322-329`), so a crash between Library write and append leaves mutable state with no record. Guarded update journals `update-refused`/`update-started` (`update.ts:378-388`, `:596-610`).
- Affected: `RefusedHighRisk`, `PartialFailed` (rows 3, 12, 15)
- Impact: Refusals leave no persistent reconstruction trail; a kill before the append leaves Library + snapshot with no base record (retry recovers if the copy completed, but event history is lost).
- Recommendation: Journal refusal entries best-effort as guarded update does, and append an install-started intent before the Library copy.

#### SM-009: Local install provenance omits the source path

- Severity: low
- Confidence: confirmed — probe D
- Evidence: Local install `journalEntry` (`install.ts:391-413`) records `sourceKind: "local"` but no `spec`, source path, or URL (fetched `sourceUrl` is only set for git sources, `:160-164`); probe D journal keys confirmed no source field. Spec FR-009 (`docs/specs/skills-manager-v1.md:177-179`) requires provenance: source, ref, resolved commit, folder path, content hash.
- Affected: `Journaling → Installed` for `sourceKind: "local"` (row 14)
- Impact: After install, the origin folder of a locally installed skill cannot be recovered from the journal (only content hash/snapshot and Library path), weakening provenance/forensics.
- Recommendation: Record the resolved local source path (and `folderPath` when given) in the install journal entry.

### Verification findings

#### SM-010: Material install/delegated transitions are untested

- Severity: medium
- Confidence: confirmed — test inventory mapped against the transition table
- Evidence: `test/sources/install.test.ts` covers only local happy-path install/provenance/idempotence/refusal (`:44-90`), the install high-risk ack gate (`:92-120`), git URL install (`:122-160`), and clean delegated import (`:162-187`); `test/cli/sources.test.ts:42-97` covers CLI local install and clean `import-delegated` only. No tests exercise the delegated high-risk gate (SM-003), name validation/traversal (SM-004), partial-copy recovery (SM-001), conflict-check error handling (SM-006), concurrent installs (SM-007), or local provenance source (SM-009). Evidence run: `npm test` → 110 pass, 0 fail.
- Affected: verification of rows 4, 6, 8, 12, 14, 16, 17
- Impact: The green suite does not establish safety for the exact paths where the code has high-severity defects.
- Recommendation: Add tests per finding: delegated high-risk requires ack; `--name` traversal rejected; crash/partial Library recovery; conflicted hash-error refusal; concurrent install lock.

#### SM-011: CLI import-delegated lacks the acknowledgement surface and error-path tests

- Severity: low
- Confidence: confirmed — code inspection
- Evidence: `src/cli/commands/importDelegated.ts:22-62` has no `--acknowledge-risk` option (contrast `commands/install.ts:22,63`), yet prints `formatSecuritySummary(result.security)` (`:58`) which can say "acknowledgement required" while no way to acknowledge exists. No CLI tests cover delegated refusal or error paths (`test/cli/sources.test.ts:85-93` is the clean happy path).
- Affected: CLI surface for `import-delegated`
- Impact: Even after SM-003 is fixed, the CLI has no way to complete a high-risk delegated import; failures are untested.
- Recommendation: Add a `--acknowledge-risk` option with the gate, and CLI tests for refused and acknowledged delegated imports.

## Cross-machine interactions

- **Journal base bus:** `install`/`delegated-import` entries are consumed by guarded update `findBaseHash` (`src/core/update.ts:161-163`); install journaling order/failures affect update base resolution (a crash before journaling leaves update reporting no base until reinstall).
- **Shared snapshot machinery:** `ensureVerifiedSnapshot` and the aligned `copyPristine` walk (`install.ts:178-265`) are shared with guarded update; prior re-audit residuals R-003 (orphan staging dirs after kill) and R-004 (volatile-name type divergence fails closed) apply equally to install.
- **Security gate contract:** `requiresAcknowledgement` (`security-flags.ts:221-223`) is wired into install and update but bypassed by delegated import.
- **Locking asymmetry:** Guarded update has `acquireUpdateLock`; install/delegated do not share it, so a concurrent update and install for the same skill name are not mutually excluded.
- **Tree hashing contract:** `hashTree`, `buildFileMap`/`copyPristine` share volatile/escaping/cycle rules; install snapshots are hash-verified, Library copies are not.

## Coverage and limitations

- Not verifiable: concurrency interleavings (SM-007) and delegated source-mutation races (SM-005) are code-inspection findings — no concurrent/TOCTOU reproduction was run. Crash timing (SM-001/SM-008) was demonstrated by crafted partial-state probes, not by a process kill during execution.
- Inferred intent: single-writer expectation (SM-007); local provenance source expectation derived from FR-009 (SM-009).
- Commands not run: typecheck, lint, format (not necessary for machine claims; `npm test` was run and cited). Probes: temporary script created in the repo root, run, then deleted; working tree confirmed clean afterwards.
- Audit date: 2026-12-16
