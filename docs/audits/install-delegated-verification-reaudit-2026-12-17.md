---
status: completed
date: 2026-12-17
---

# Install + delegated import verification re-audit (closure)

> **Overall result: SOUND within audited scope and evidence**
> (original audit: UNSOUND; 2026-12-16 verification re-audit: SOUND with residuals R-001–R-004)
> Closure: 11 of 11 original findings closed (SM-001–SM-011); prior residuals: 3 closed · 1 partially closed · 0 open (prior R-001–R-004)
> New residuals: 0 critical · 0 high · 0 medium · 5 low · 0 info (R-005–R-009)

## Scope and method

- Prior audit: [install-delegated-state-machine-audit-2026-12-16.md](./install-delegated-state-machine-audit-2026-12-16.md) — original finding IDs SM-001–SM-011 are reused here.
- Prior verification re-audit: [install-delegated-verification-reaudit-2026-12-16.md](./install-delegated-verification-reaudit-2026-12-16.md) — residual IDs R-001–R-004 are reused here; new residuals continue at R-005.
- Baseline: branch `feat/cli`, clean tree at commit `1722fe8` (date 2026-12-17). Verified against the eval tree; later remediation commits `f82022d` (wave one) and `6100dd1` (wave two) changed shared staging helpers, security skipped fields, hash/copy alignment, and the skill-lock helper, and are included in this tree.
- Machine(s) audited: install + delegated import per invocation — enum/status-driven plus persisted lifecycle over the Library folder, content-addressed snapshot store, per-skill lock, and `install`/`delegated-import` journal entries that also seed guarded-update base resolution (`src/core/update.ts:165-180`). No stored status field exists; each invocation re-derives state.
- Audit unit: closure re-audit of the install + delegated import machine and its prior SM/residual findings, not a fresh full-codebase audit.
- Boundary — included: `src/sources/install.ts`, `src/sources/delegated.ts`, CLI `src/cli/commands/install.ts` and `src/cli/commands/importDelegated.ts`, shared helpers `src/core/hash.ts`, `src/core/scan.ts`, `src/core/security-flags.ts`, `src/state/skill-lock.ts`, `src/state/journal.ts`, `src/state/paths.ts`, Library folder and snapshot store.
- Boundary — excluded: guarded update, placement lifecycle, import classification, lock parsing, budget, manifest/receipts/doctor, scanner internals as a standalone machine — cross-machine references only.
- External dependencies: local/git upstream sources, placed host directories, Library/snapshot/journal/lock stores, operator CLI input; no timers or callbacks.
- Source-of-truth hierarchy used: spec FR-007 (`docs/specs/skills-manager-v1.md:172-173`), FR-008 (`:174-176`), FR-009 (`:177-179`), FR-010 (`:180-182`), FR-020 (`:208-211`), Library-only scenario (`:106-113`) > tests > code patterns (_inferred_).
- Evidence: orchestrator ran `npm test` at this exact tree immediately before spawning this re-audit → **257 tests, 256 pass, 0 fail, 1 skipped (platform-conditional), exit 0 (duration_ms 7375.1623)**. This re-audit ran read-only inspection only (`read`, `grep`, `git show`/`status`/`log`); `npm test`, `tsc`, `eslint`, and builds were not re-run because concurrent runs collide on `dist-test`. No probes or source/test/config/existing-doc edits were made.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`, git history/diffs at `1722fe8`, `f82022d`, `6100dd1`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals, real multi-process scheduling.
- Target path verified absent before creation: `Test-Path docs/audits/install-delegated-verification-reaudit-2026-12-17.md` → `False`.

## Closure verdicts

### Original findings SM-001–SM-011

| ID     | Prior severity | Verdict    | Current-tree evidence and tests                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | -------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | medium         | **Closed** | Library writes go through hash-verified staging `.name.staging-pid-ts` plus atomic rename, with catch cleanup (`src/sources/install.ts:376-400`, called `:552`); retry/stale staging cleanup `:273-288`, `:466`; tests `test/sources/install.test.ts:332-364`, `:419-466`.                                                                                                                                             |
| SM-002 | info           | **Closed** | Delegated import no longer hashes twice: a single `hashTree` runs in `importFetchedSkill` (`src/sources/install.ts:463`); `src/sources/delegated.ts:75-91` passes no outer hash; delegated tests `test/sources/install.test.ts:202-227`, `:229-271`.                                                                                                                                                                   |
| SM-003 | high           | **Closed** | Delegated high-risk/incomplete gate `src/sources/delegated.ts:58-73` with `acknowledgeRisk` input `:25`; CLI `--acknowledge-risk` `src/cli/commands/importDelegated.ts:34-37`, pass-through `:55`; tests `test/sources/install.test.ts:229-271`, `:468-561`, `test/cli/sources.test.ts:578-613`.                                                                                                                       |
| SM-004 | high           | **Closed** | `assertValidSkillName` `src/sources/install.ts:338-353`, called install `:637`, delegated `:49`, import `:460`; traversal tests `test/sources/install.test.ts:273-305`, `test/cli/sources.test.ts:615-623`. Staging-namespace name edge tracked as new R-005.                                                                                                                                                          |
| SM-005 | high           | **Closed** | Delegated stages the placed tree via `copyPristine` into `mkdtemp("prismctl-delegated-")` before scan/import (`src/sources/delegated.ts:51-58`, `:75-77`, cleanup `:94-96`); local sources staged into temp before scan (`src/sources/install.ts:144-163`). Direct mutation-isolation test still absent (new R-009).                                                                                                   |
| SM-006 | medium         | **Closed** | `lstat` ENOENT vs other-error split and non-directory refusal with `install-refused` journaling (`src/sources/install.ts:469-490`); hash compare refusal `:491-505`; tests `test/sources/install.test.ts:332-364`, `:391-417`.                                                                                                                                                                                         |
| SM-007 | medium         | **Closed** | Shared `acquireSkillLock` (`src/state/skill-lock.ts:300-388`) held around hash/snapshot/copy/journal (`src/sources/install.ts:461`, release `:573-575`), also used by guarded update; tests `test/sources/install.test.ts:366-389`, `:563-590`, `test/state/skill-lock.test.ts:50-462`.                                                                                                                                |
| SM-008 | low            | **Closed** | Refusals journaled via `journalInstallRefusal` (`src/sources/install.ts:609-619`) for high-risk `:642-649`, conflict `:482-486`, `:495-501`, snapshot `:512-517`, copy `:553-559`; delegated high-risk refusal `src/sources/delegated.ts:60-67`; write-ahead intents with reconciliation `src/sources/install.ts:413-449`, `:525-550`; tests `:391-417`, `:419-466`. Cross-operation intent edge tracked as new R-007. |
| SM-009 | low            | **Closed** | Local install entry records `source`/`localPath` (`src/sources/install.ts:666-671`), plus ref/commit/folderPath/resolvedCommit/sourceUrl when present (`:672-688`); test `test/sources/install.test.ts:307-330`.                                                                                                                                                                                                       |
| SM-010 | medium         | **Closed** | Direct tests now cover name validation, deferred gate + skipped fields, partial/stale staging recovery, lock contention/reclaim, conflict refusal journaling, incomplete-scan gating for install and delegated (`test/sources/install.test.ts:63-590`; CLI `test/cli/sources.test.ts:58-113`, `:578-627`). Residual verification gap narrowed to new R-009.                                                            |
| SM-011 | low            | **Closed** | CLI `--acknowledge-risk` `src/cli/commands/importDelegated.ts:34-37`, pass-through `:55`; refusal/acknowledgement and unsafe-name CLI tests `test/cli/sources.test.ts:578-627`.                                                                                                                                                                                                                                        |

11 closed · 0 partially closed · 0 open.

### Prior residuals R-001–R-004 (2026-12-16 verification re-audit)

| ID    | Prior severity | Verdict              | Current-tree evidence and tests                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | -------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-001 | low            | **Closed**           | Dangling `<operation>-started` intents are classified and reused/superseded with best-effort `${operation}-reconciled` (`src/sources/install.ts:413-449`, `:525-550`); conflict, snapshot, copy, and high-risk refusals journal `install-refused` (`:482-516`, `:553-559`, `:642-649`, `src/sources/delegated.ts:60-67`); tests `test/sources/install.test.ts:307-330`, `:391-417`, `:419-466`. Residual cross-operation edge tracked as R-007.                                 |
| R-002 | low            | **Closed**           | Shared staging parser/naming helpers (`src/core/scan.ts:46-93`) drive cleanup and scan filtering; `cleanupStaleStaging` removes dead-pid `.name.staging-*`/`<hash>.staging-*` dirs and skips live/self pids (`src/sources/install.ts:273-288`, calls `:295`, `:466`); `scanLibrary` ignores staging dirs (`src/core/scan.ts:88-93`, `:159`); tests `test/sources/install.test.ts:419-466`, `test/state/skill-lock.test.ts:446-462`, `test/core/scan.test.ts:76-83`, `:241-255`. |
| R-003 | low            | **Closed**           | `acquireSkillLock` reclaims dead-pid and expired ownerless locks, serializes reclamation via owner-tokenized `.reclaim` markers, moves stale paths aside atomically, fails closed on marker-ownership loss, and releases only with matching token (`src/state/skill-lock.ts:11-23`, `:144-244`, `:300-388`); install stale-lock test `test/sources/install.test.ts:563-590`; lock tests `test/state/skill-lock.test.ts:137-162`, `:201-444`.                                    |
| R-004 | low            | **Partially closed** | Conflict and high-risk refusal journal entries and same-operation dangling-intent reconciliation now have tests (`test/sources/install.test.ts:391-417`, `:419-466`, `:133-139`, `:245-251`), but live-mutation staging isolation and the snapshot-failed/copy-failed/superseded-intent branches still lack direct tests — recorded as new R-009.                                                                                                                               |

3 closed · 1 partially closed · 0 open.

### Later hardening checked in this tree

- Security skipped counts and journal fields added to install/delegated refusal and completion entries (`src/sources/install.ts:642-649`, `:683-688`; `src/sources/delegated.ts:60-67`, `:85-89`; `src/core/security-flags.ts:28-58`, `:353-405`); asserted in `test/sources/install.test.ts:63-160`, `:229-271`, `:468-561`. Security-scan-gate residual R-005 is closed for these callsites.
- Shared staging helpers (`stagingName`, `stagingPrefix`, `parseStagingName`, `libraryStagingPrefix`, `libraryStagingName`, `isStagingDirName`) replace ad-hoc name splitting in `src/core/scan.ts:46-93` and `src/sources/install.ts:22-28`, `:260-266`.
- Hash/copy contract alignment: `isMissingPathError` (`src/core/hash.ts:184-187`) and non-missing symlink error propagation are shared by `copyPristine` (`src/sources/install.ts:214-226`) and `buildFileMap` (`src/core/update.ts:94-106`); read-time containment re-check plus descriptor read via `O_NOFOLLOW` on POSIX (`src/core/hash.ts:145-156`, `:194-211`, `:350-362`) narrows the hash read race.
- Lock helper changes (`6100dd1`): owner token on lock and reclaim marker, token-checked release/marker cleanup, atomic move-aside for stale lock/marker, stale orphan marker hygiene, and `lock-refused` journaling (`src/state/skill-lock.ts:247-262`, `:300-388`); covered by `test/state/skill-lock.test.ts:50-462`.

## Reconstructed post-fix state machine

### Install + delegated import (post-fix, `1722fe8`)

```mermaid
stateDiagram-v2
    [*] --> Preparing: installSkill / importDelegatedInstall invoked
    Preparing --> Rejected: fetch/clone/stat/name/stage failure
    Preparing --> RefusedHighRisk: requiresAcknowledgement [no acknowledgeRisk] / journal install-refused + throw
    Preparing --> Locking: gate passed / importFetchedSkill
    Locking --> RefusedLock: acquireSkillLock EEXIST [live or fresh ownerless] / journal lock-refused + throw
    Locking --> Hashing: lock acquired
    Hashing --> Rejected: hashTree or lstat error / release lock
    Hashing --> RefusedExisting: Library path non-directory or hash differs / journal install-refused + throw
    Hashing --> Snapshotting: hash ok, stale staging cleaned, Library absent or same hash
    Snapshotting --> Rejected: ensureVerifiedSnapshot fails / journal install-refused snapshot-failed + release lock
    Snapshotting --> Journaling: snapshot verified and alreadyInstalled=true
    Snapshotting --> Intent: snapshot verified and !alreadyInstalled
    Intent --> Intent: no/matching/superseded started intent / append started and maybe reconciled
    Intent --> CopyingLibrary: started intent ensured
    CopyingLibrary --> Rejected: staged copy/verify/rename fails / cleanup staging + journal install-refused copy-failed + release lock
    CopyingLibrary --> Journaling: Library copy complete
    Journaling --> Installed: append completion entry + release lock
    Journaling --> Rejected: completion append fails / Library+snapshot+started remain, retry as alreadyInstalled
    Installed --> [*]: temp roots removed
    Rejected --> [*]
    RefusedHighRisk --> [*]
    RefusedLock --> [*]
    RefusedExisting --> [*]
```

All transitions are `confirmed` from current code/spec; no inferred labels are used. The table is authoritative.

| #   | State             | Event / guard                                         | Action / side effects                                                                                                                                                                                                                                            | Next state (or rejection)                           | Evidence                                                                                                 | Certainty |
| --- | ----------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------- |
| 1   | `[*]`             | install or import-delegated invoked                   | Create temp root, resolve source; name derived then validated                                                                                                                                                                                                    | `Preparing`                                         | `src/sources/install.ts:624-637`; `src/sources/delegated.ts:43-51`                                       | confirmed |
| 2   | `Preparing`       | local/git fetch (`fetchSkillSource`)                  | Local: `stat` dir check, stage via `cp` into temp; git: clone/checkout/rev-parse; `folderPath` joined without containment check (R-006)                                                                                                                          | `Preparing` / `Rejected`                            | `src/sources/install.ts:144-178`                                                                         | confirmed |
| 3   | `Preparing`       | delegated placed path                                 | `realpath`, directory check, basename/name validation, `mkdtemp`, stage via `copyPristine`; cleanup `rm` in finally                                                                                                                                              | `Preparing` / `Rejected`                            | `src/sources/delegated.ts:43-56`, `:94-96`                                                               | confirmed |
| 4   | `Preparing`       | scan + gate                                           | `scanSkillFolder`; `requiresAcknowledgement && !acknowledgeRisk` journals `install-refused` with flags/scanComplete/skipped and throws; no Library/snapshot writes                                                                                               | `RefusedHighRisk` / `Preparing`                     | `src/sources/install.ts:639-655`; `src/sources/delegated.ts:58-73`; `src/core/security-flags.ts:403-405` | confirmed |
| 5   | `Preparing`       | gate passes → `importFetchedSkill`                    | Re-validate name; `acquireSkillLock` (lock dir `.update-<sha256(name)[0..16]>.lock`); refusal journals `lock-refused`; release in finally                                                                                                                        | `Locking` → `Hashing` / `RefusedLock`               | `src/sources/install.ts:456-462`, `:573-575`; `src/state/skill-lock.ts:300-388`                          | confirmed |
| 6   | `Hashing`         | `hashTree(sourceDir)` + cleanup stale Library staging | Compute canonical hash; `cleanupStaleStaging(libraryDir, ".name.staging-")`; entry-temp cleanup delayed to finally                                                                                                                                               | `Hashing` / `Rejected`                              | `src/sources/install.ts:463-466`, `:705-707`                                                             | confirmed |
| 7   | `Hashing`         | Library path inspection (`lstat`)                     | ENOENT → absent; non-ENOENT error propagates; non-directory journals `library-path-not-directory` + throws; differing hash journals `library-exists-different` + throws; equal hash sets `alreadyInstalled=true`                                                 | `Snapshotting` / `RefusedExisting` / `Rejected`     | `src/sources/install.ts:468-506`                                                                         | confirmed |
| 8   | `Snapshotting`    | `ensureDataLayout` + `ensureVerifiedSnapshot`         | Clean dead-pid snapshot staging; existing dir trusted only after hash verify, otherwise removed; staged copy verified then renamed; failure removes staging, journals `snapshot-failed`, throws (R-008 non-dir path edge)                                        | `Snapshotting` → `Journaling`/`Intent` / `Rejected` | `src/sources/install.ts:290-321`, `:508-518`, `:295`                                                     | confirmed |
| 9   | `Snapshotting`    | `alreadyInstalled === true`                           | Skip intent and Library copy; continue to completion journal (reconciles retry after crash before completion)                                                                                                                                                    | `Journaling`                                        | `src/sources/install.ts:518-520`, `:563-570`                                                             | confirmed |
| 10  | `Intent`          | `!alreadyInstalled`, dangling started check           | Operation from entry type (`install`/`delegated-import`); latest started for same operation+name: completed → none, same hash → matching (reuse), different hash → superseded (best-effort `*-reconciled` + new started); cross-operation not reconciled (R-007) | `Intent` / `CopyingLibrary`                         | `src/sources/install.ts:413-449`, `:519-550`; `src/sources/delegated.ts:81`                              | confirmed |
| 11  | `CopyingLibrary`  | `copyLibraryStaged`                                   | `copyPristine` to `.name.staging-pid-ts`, hash verify, atomic rename to libraryPath; failure removes staging, journals `copy-failed` (and started intent remains for retry)                                                                                      | `Journaling` / `Rejected`                           | `src/sources/install.ts:376-400`, `:551-560`                                                             | confirmed |
| 12  | `Journaling`      | append completion entry                               | Supports `install`/`delegated-import`: name, hash, snapshotDir, libraryPath, alreadyInstalled, provenance fields; security fields `flagCounts`, `highRisk`, `scanComplete`, `acknowledgedRisk`, `skipped`; delegated adds `confidence:"lower"`, `placedPath`     | `Installed` / `Rejected`                            | `src/sources/install.ts:662-688`; `src/sources/delegated.ts:80-91`                                       | confirmed |
| 13  | `Installed`       | completion appended                                   | Temp root removed in outer finally; lock released in inner finally after journal append; no placements created                                                                                                                                                   | `[*]`                                               | `src/sources/install.ts:573-575`, `:705-707`; `src/sources/delegated.ts:94-96`                           | confirmed |
| 14  | `RefusedHighRisk` | refusal thrown                                        | Zero Library/snapshot writes; refusal journal entry written best-effort; temp root removed                                                                                                                                                                       | `[*]`                                               | `src/sources/install.ts:642-655`, `:705-707`; `src/sources/delegated.ts:60-73`, `:94-96`                 | confirmed |
| 15  | `RefusedLock`     | lock refusal thrown                                   | `lock-refused` journal entry written best-effort; no Library/snapshot/copy writes                                                                                                                                                                                | `[*]`                                               | `src/state/skill-lock.ts:247-262`, `:317-320`; `test/sources/install.test.ts:366-389`                    | confirmed |
| 16  | `RefusedExisting` | conflict refusal thrown                               | `install-refused` with reason and hashes/path; existing Library untouched; lock released; retry remains refused until manual resolution                                                                                                                          | `[*]`                                               | `src/sources/install.ts:482-505`; `test/sources/install.test.ts:332-364`, `:391-417`                     | confirmed |
| 17  | `Rejected`        | failure before/after write                            | Snapshot/copy/hash errors release lock and clean staging; snapshot/copy errors journal `install-refused`; retry re-enters `Preparing` (or `alreadyInstalled` if copy completed before journal failed)                                                            | `[*]` → retry `Preparing`                           | `src/sources/install.ts:396-399`, `:510-518`, `:551-560`, `:573-575`, `:705-707`                         | confirmed |

State×event completeness: every entry, fetch/stage, validation, scan/gate, lock, hash, Library conflict, snapshot, intent reconciliation, staged copy, journal, cleanup, and refusal branch maps to a row; timers/callbacks check: N/A — no timers or callbacks exist in the audited modules.

## Layer verdicts

| Layer             | Verdict  | Basis                                                                                                                                         |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Structural        | **PASS** | SM-001, SM-002, SM-006, SM-007, and prior R-001–R-003 closed; remaining R-005 and R-008 are low-grade edge cases only.                        |
| Semantic / safety | **PASS** | SM-003–SM-005, SM-008, SM-009 closed; delegated stage/gate/name/lock/snapshot/copy paths remain guarded; remaining R-006/R-007 are low-grade. |
| Verification      | **PASS** | SM-010/SM-011 closed; prior R-004 narrowed to R-009 low-grade test gap; orchestrator suite 257 tests / 256 pass / 0 fail / 1 skipped, exit 0. |

Overall rollup: **SOUND within audited scope and evidence** — no critical, high, or medium finding remains or was newly introduced; five low-grade residuals (R-005–R-009) are recorded below.

## New residual findings

### Structural findings

#### R-005: Staging-namespace skill names pass validation but are hidden by `scanLibrary`

- Severity: low
- Layer: structural
- Confidence: confirmed — code comparison; reachability from `--name`/folder basename inferred
- Evidence: `assertValidSkillName` (`src/sources/install.ts:338-353`) allows a name such as `.alpha.staging-1-2` (leading dot is permitted; only `.`/`..`, trailing dot, separators, control chars, drive prefix, and reserved names are rejected), and it is used for Library path construction (`:464`). `isStagingDirName` (`src/core/scan.ts:88-93`) reports `true` for that same string (suffix `.staging-<pid>-<ts>`, base `.alpha` starts with `.` and is longer than 1), and `scanLibrary` skips it unconditionally (`:159`). No test covers a skill name matching the staging pattern.
- Affected: `Journaling → Installed` Library entry visibility; `scanLibrary` inventory consumers (rows 12, 13).
- Impact: an installed skill whose supplied name or source folder basename follows `.name.staging-<digits>-<digits>` lands in the Library but is omitted from scan inventory and every consumer of `scanLibrary` (plan/search/import surfaces), appearing missing despite a completed install journal entry.
- Recommendation: reject names matching the reserved staging shape in `assertValidSkillName` (or disallow leading-dot names / make the staging predicate unambiguous) and add a validation test for `.alpha.staging-<pid>-<ts>`.

#### R-008: Existing non-directory at the snapshot path causes a persistent `snapshot-failed` retry loop

- Severity: low
- Layer: structural
- Confidence: confirmed code path; external/corrupt-state reachability inferred
- Evidence: `ensureVerifiedSnapshot` (`src/sources/install.ts:296-305`) sets `exists` only when `stat(snapshotDir)` succeeds with `isDirectory()`. If a file or other non-directory occupies `snapshots/<hash>`, `exists` is false and the occupant is not removed; the later `rename(stagingDir, snapshotDir)` (`:316`) fails, the catch removes staging and rethrows (`:317-320`), and the caller journals `snapshot-failed` (`:512-517`). Every retry repeats the same failure because the non-directory occupant remains.
- Affected: `Snapshotting` for that content hash (row 8); install/delegated imports of the revision loop into `install-refused reason=snapshot-failed`.
- Impact: a corrupt or foreign file at a content-addressed snapshot path makes that revision permanently un-installable/unextractable without manual deletion of the internal snapshot file; the state is detectable in the journal but has no in-code repair.
- Recommendation: when the snapshot path exists and is not a directory, remove/rename it as replaceable internal debris (or refuse with a distinct reason and document manual cleanup), and add a test with a file at `snapshotDirForHash(paths, hash)`.

### Semantic / safety findings

#### R-006: `folderPath` is joined without containment validation against the fetched source root

- Severity: low
- Layer: semantic / safety
- Confidence: confirmed code inspection; operator-only CLI path, no privilege boundary crossed
- Evidence: `fetchSkillSource` computes the local skill directory as `join(localPath, folderPath)` (`src/sources/install.ts:158`) and the git skill directory as `join(repoDir, folderPath)` (`:174`) with no check that the result stays inside `localPath`/`repoDir`. Both CLI commands pass raw `--folder` values (`src/cli/commands/install.ts:33`, `:59`; `src/core/update.ts:256-257` via update command), and the option is documented as "Folder inside the source repo". Values containing `..` (for example `../..`) resolve outside the cloned repo or local source folder; no test covers escaping `folderPath`.
- Affected: `Preparing` fetch/stage (rows 1–2) for `install` and shared `fetchSkillSource` callers.
- Impact: a mistyped or malicious `--folder` can select an arbitrary readable directory outside the source tree as the skill source, copying unrelated files into the snapshot/Library (or causing an obscure failure while scanning/copying a large tree); it violates the declared "inside the source repo" contract.
- Recommendation: resolve the candidate path and reject absolute paths or normalization escapes outside the resolved source root before `cp`/`stat`/hash/scan, and add traversal tests for both local and git sources.

#### R-007: Dangling started intents are reconciled only within the same operation type

- Severity: low
- Layer: semantic / safety
- Confidence: confirmed code inspection
- Evidence: `danglingStartedState` keys both the started lookup and the completion lookup on `${operation}-started` and `type === operation` (`src/sources/install.ts:425-445`), where `operation` comes from the current entry type (`:520-524`). `install` and `delegated-import` are distinct operation types (`src/sources/delegated.ts:81`), yet both share the same Library path and snapshot. If an `install-started` entry is left dangling by a crash before copy and a delegated import later completes the same name/hash (or vice versa), the new operation appends its own started entry, copies and journals completion, and the old started intent remains unmatched forever; a later same-hash reinstall takes the `alreadyInstalled` branch (`:518-520`) and never reconciles it either. The existing reconciliation test covers only same-operation `install-started` (`test/sources/install.test.ts:419-466`).
- Affected: `Intent`/`Journaling` reconstruction across install and delegated import (rows 9–12).
- Impact: journal history can retain a permanent unmatched started intent for a successfully installed revision, weakening post-crash reconstruction (no correctness effect on Library/snapshot state or update base resolution).
- Recommendation: reconcile started intents across the shared install/delegated-import namespace by name+hash, and recognize completion/refusal entries from either operation; add a cross-operation crash-resume test.

### Verification findings

#### R-009: Residual test gaps for live-mutation staging isolation and rare refusal/reconciliation branches

- Severity: low
- Layer: verification
- Confidence: confirmed — test inventory and grep
- Evidence: current tests cover happy paths, high-risk/incomplete gates with skipped fields, name validation, conflicts, lock contention/reclaim, conflict refusal journaling, and same-operation dangling-intent reconciliation (`test/sources/install.test.ts:63-590`; `test/cli/sources.test.ts:58-113`, `:578-627`). No test mutates a local or placed source after staging to assert scan/hash/snapshot/copy isolation (SM-005); no test asserts `snapshot-failed` or `copy-failed` `install-refused` entries, the superseded-intent `*-reconciled` path, or a `delegated-import-started` intent (grep over `test/` finds no references to `copyPristine`, `snapshot-failed`, `copy-failed`, `install-reconciled`, or `delegated-import-started`).
- Affected: rows 2–3 staging isolation, row 8 snapshot-failed, row 10 superseded/cross-operation intent, row 11 copy-failed.
- Impact: regressions in staging isolation or these rare failure-journaling branches would pass the green suite; they are code-inspected only.
- Recommendation: add focused tests using a mutation seam or injected failure to verify staged-tree isolation for local and delegated imports, snapshot/copy refusal journal entries and staging cleanup, and superseded/reconciled intent entries.

## Cross-machine interactions

- **Journal base bus:** `findBaseHash` (`src/core/update.ts:165-180`) reads `install`/`delegated-import`/`update` entries only; `install-refused`, `install-started`/`delegated-import-started`, `*-reconciled`, and `lock-refused` do not match the base filter. Completion entries now include security `skipped` fields alongside `flagCounts`/`highRisk`/`scanComplete`/`acknowledgedRisk` (`src/sources/install.ts:683-688`; `src/sources/delegated.ts:85-89`), consistent with guarded update (`src/core/update.ts:525-526`, `:587-589`, `:629-631`).
- **Shared snapshot machinery:** `ensureVerifiedSnapshot` and `cleanupStaleStaging` are shared with guarded update (`src/core/update.ts:16`, `:557`), so dead-pid snapshot staging cleanup and verified atomic snapshot writes benefit both machines; the snapshot-path non-directory edge (R-008) applies to both callers.
- **Shared lock helper:** install/importFetchedSkill (`src/sources/install.ts:461`) and guarded update share `acquireSkillLock` (`src/state/skill-lock.ts:300-388`), now with owner-tokenized lock and reclaim markers, atomic move-aside, stale orphan marker cleanup, and `lock-refused` journal entries. Prior lock-lifecycle residuals are addressed in this tree per `test/state/skill-lock.test.ts:50-462`; lock contention remains a conservative refusal with no partial Library writes.
- **Hash/copy contract:** `hashTree` (`src/core/hash.ts:313-379`), `copyPristine` (`src/sources/install.ts:192-251`), and guarded update's `buildFileMap` (`src/core/update.ts:77-130`) share missing/broken/escaping/cycle exclusions and non-missing symlink error propagation (`isMissingPathError`, `src/core/hash.ts:184-187`); hash read uses `O_NOFOLLOW` on POSIX (`:145-156`, `:194-211`) while directory-walk races remain accepted snapshot races. Install snapshots and Library copies are both hash-verified after staging.
- **Security gate contract:** `requiresAcknowledgement` (`src/core/security-flags.ts:403-405`) is wired into install (`src/sources/install.ts:640-641`), delegated import (`src/sources/delegated.ts:58-59`), and guarded update; skipped-entry counts are surfaced in result/journal/CLI summary (`src/cli/format.ts:139-185`) without forcing acknowledgement by themselves (`src/core/security-flags.ts:45-57`).

## Coverage and limitations

- Not verifiable: concurrent/multi-process interleavings (SM-005/R-003/lock reclamation) and crash timing (snapshot/copy/intent windows) were assessed by code inspection and existing tests, not fault injection or parallel process reproduction; Windows junction/symlink behavior relies on existing platform-guarded tests and the suite's one skipped platform-conditional test.
- Inferred intent: single-writer expectation shared with guarded update; `folderPath` containment expectation inferred from CLI option wording (`src/cli/commands/install.ts:33`) and local/git source-tree semantics; snapshot-store self-healing expectation inferred from content-addressed internal debris handling.
- Commands not run: no `npm test`, `tsc`, `eslint`, format, or build commands were executed by this re-audit (read-only closure check and concurrent `dist-test` collision avoidance). The orchestrator's `npm test` at this exact tree immediately before spawn: 257 tests, 256 pass, 0 fail, 1 skipped (platform-conditional), exit 0 (duration_ms 7375.1623).
- Probes: none run; only read/grep/`git show`/`git status`/`git log` were used. No target source, test, config, or existing document was modified; only this audit document was created.
- Audit date: 2026-12-17; baseline commit `1722fe8` on branch `feat/cli`.
