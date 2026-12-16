---
status: completed
date: 2026-12-16
---

# Skill-lock lifecycle state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 2 medium · 4 low · 1 info

## Audit scope and method

- Machine(s) audited: per-skill writer lock lifecycle (`src/state/skill-lock.ts`) — persisted flag-cluster/lifecycle machine over a lock directory and `owner.json`; states are derived from lock-dir presence and owner-file content. No explicit FSM library exists.
- Audit unit: skill-lock lifecycle standalone (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/state/skill-lock.ts` (`isProcessAlive:7-15`, `ownerIsStale:32-49`, `acquireSkillLock:58-95`), plus acquire/release wiring in its callers: `src/sources/install.ts:444`, `:557` (covers `installSkill`, `importFetchedSkill`, `importDelegatedInstall`) and `src/core/update.ts:474`, `:625`; liveness consumer `cleanupStaleStaging` (`src/sources/install.ts:256-271`).
- Boundary — excluded: install/delegated/update business logic, lock parsing (`src/core/locks.ts` — upstream lock files, unrelated), placement, scan, budget, manifest, receipts, doctor. Referenced only as cross-machine links.
- External dependencies: filesystem `dataDir/.update-<hash>.lock/owner.json`; OS process table via `process.kill(pid, 0)`; concurrent `prismctl` processes; operator manual deletion of a stuck lock. No timers or callbacks.
- Source-of-truth hierarchy used: no spec FR mentions locking/concurrency (`docs/specs/skills-manager-v1.md` grep found none) → code comments (`skill-lock.ts:26-31`, `:51-57`) and tests are the only intent evidence; code-inferred behaviour is labelled _inferred_.
- Evidence commands run: `npm test` → exit 0, **147 tests, 147 pass, 0 fail**, duration_ms 6356.3254. `npm run typecheck` and `npm run lint` were not re-run for this audit.
- Searched: `src/`, `test/`, `docs/specs/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals, real multi-process scheduling.

Passes credited: atomic lock acquisition via `mkdir(lockDir)` (EEXIST is the contention signal); deterministic key `sha256(name)` truncated to 16 hex (`skill-lock.ts:63-64`); missing/unreadable/invalid owner treated as active conservatively (`:32-49`); stale dead-pid owner reclaimed once with a `reclaimed` guard (`:66-82`); refusal error names the skill and lock path (`:78-81`); release runs in `finally` at both call sites (`install.ts:557`, `update.ts:625`); install/delegated/update share one lock key per skill name; dead-pid reclamation covered by a test (`test/sources/install.test.ts:509-536`); `cleanupStaleStaging` reuses liveness check and skips live pids (`install.ts:256-271`, test `:388-430`).

## Reconstructed state machine

### Skill-lock lifecycle

```mermaid
stateDiagram-v2
    [*] --> Unlocked: acquireSkillLock(paths, name)
    Unlocked --> Locked: mkdir(lockDir) succeeds / write owner.json (best-effort)
    Unlocked --> Locked: acquire while no lock exists
    Locked --> Refused: mkdir EEXIST / owner.json missing, unreadable, invalid JSON, non-object, or non-number pid
    Locked --> Reclaiming: mkdir EEXIST / owner.json valid and pid dead
    Locked --> Refused: mkdir EEXIST / owner.json valid pid alive
    Locked --> Reclaiming: mkdir EEXIST / pid malformed (0, negative, non-integer) treated dead (SM-004)
    Reclaiming --> Locked: rm lockDir + mkdir succeeds / write owner.json
    Reclaiming --> Refused: racer recreated lockDir (reclaimed already true)
    Reclaiming --> Locked: stale read then unconditional rm deletes racer lock (SM-003, inferred)
    Locked --> Unlocked: release() / rm lockDir recursive force
    Refused --> [*]
    Reclaiming --> [*]
    Unlocked --> [*]
```

`Locked` with an ownerless/corrupt owner has no code transition back to `Unlocked` (SM-001); exit is manual deletion of the lock directory.

| #   | State            | Event                                                   | Guard                                                                     | Action / side effects                                                                                                 | Next state (or rejection)     | Evidence                                 | Certainty                   |
| --- | ---------------- | ------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------- | --------------------------- |
| 1   | `[*]`            | `acquireSkillLock(paths, name)`                         | —                                                                         | `mkdir(dataDir, recursive)`; compute `sha256(name).slice(0,16)`; lockDir `.update-<key>.lock`                         | `Unlocked`                    | `skill-lock.ts:58-64`                    | confirmed                   |
| 2   | `Unlocked`       | acquire                                                 | `mkdir(lockDir)` succeeds                                                 | write `owner.json` `{pid,name,startedAt}` best-effort (errors swallowed); return release fn                           | `Locked`                      | `:66-70`, `:84-94`                       | confirmed                   |
| 3   | `Unlocked`       | acquire                                                 | `mkdir` fails non-EEXIST                                                  | propagate error                                                                                                       | rejection                     | `:72`                                    | confirmed                   |
| 4   | `Locked`         | acquire                                                 | `mkdir` EEXIST, owner present valid pid alive                             | throw `another guarded operation for "<name>" is already in progress (lock: <lockDir>); refusing to run concurrently` | `Refused`                     | `:71-81`, `:7-15`, `:32-49`              | confirmed                   |
| 5   | `Locked`         | acquire                                                 | EEXIST, owner missing/unreadable/invalid JSON/non-object/non-number pid   | `ownerIsStale` false → throw refusal                                                                                  | `Refused` (dead end; SM-001)  | `:32-49`, `:73-81`                       | confirmed                   |
| 6   | `Locked`         | acquire                                                 | EEXIST, owner pid dead                                                    | `rm(lockDir, recursive, force)`, `reclaimed = true`, loop                                                             | `Reclaiming`                  | `:73-76`                                 | confirmed                   |
| 7   | `Reclaiming`     | acquire                                                 | next `mkdir` succeeds                                                     | write new owner; return release                                                                                       | `Locked`                      | `:67-70`, `:84-94`                       | confirmed                   |
| 8   | `Reclaiming`     | acquire                                                 | next `mkdir` EEXIST (`reclaimed` true)                                    | throw refusal                                                                                                         | `Refused`                     | `:71-81`                                 | confirmed                   |
| 9   | `Locked`         | acquire                                                 | EEXIST, owner pid numeric but non-positive/non-integer/NaN-free malformed | `isProcessAlive` returns false → treated stale → rm                                                                   | `Reclaiming` (SM-004)         | `:8`, `:46-48`                           | confirmed                   |
| 10  | `Reclaiming`     | stale read then rm after racer recreated lockDir        | race between `ownerIsStale` read and `rm`                                 | racer's fresh lock removed; this process acquires too                                                                 | two `Locked` holders (SM-003) | `:73-76`                                 | inferred from call ordering |
| 11  | `Locked`         | `release()`                                             | —                                                                         | `rm(lockDir, recursive, force)`; no ownership check, not idempotent-safe against replacement                          | `Unlocked`                    | `:92-94`                                 | confirmed                   |
| 12  | `Locked`         | process dies without release                            | —                                                                         | lock dir + owner.json persist                                                                                         | `Locked` (stale)              | `:51-56`, `:84-91`                       | confirmed                   |
| 13  | `Locked` (stale) | later acquire                                           | owner pid dead (or dead staging pid)                                      | claim reclaimed; lockDir removed                                                                                      | `Reclaiming`                  | `:73-76`; test `install.test.ts:509-536` | confirmed                   |
| 14  | `Locked`         | operator deletes lockDir manually                       | —                                                                         | out-of-code recovery                                                                                                  | `Unlocked`                    | `:78-81` error names lock path           | confirmed (external)        |
| 15  | `[*]`            | `cleanupStaleStaging(dir, prefix)` via `isProcessAlive` | pid in staging name dead → rm; live/self → skip                           | —                                                                                                                     | staging dir removed / kept    | `install.ts:256-271`                     | confirmed                   |

State×event completeness: every acquisition attempt ends in `Locked` or an observable refusal; the unrecoverable cases are ownerless/corrupt locks (row 5) and the stale-reclaim race (row 10). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                             |
| ----------------- | -------- | --------------------------------- |
| Structural        | **FAIL** | SM-001 medium; SM-002 info        |
| Semantic / safety | **FAIL** | SM-003 medium; SM-004, SM-005 low |
| Verification      | **PASS** | SM-006, SM-007 low only           |

## Findings

### Structural findings

#### SM-001: An ownerless or corrupt-owner lock is a non-terminal dead end

- Severity: medium
- Confidence: confirmed
- Evidence: `src/state/skill-lock.ts:32-49` returns `false` (treat as active) for missing owner file, read error, invalid JSON, non-object, or non-number pid; `:84-91` writes `owner.json` best-effort with `.catch(() => undefined)`, so a write failure leaves the lock without an owner. A crash between `mkdir(lockDir)` (`:69`) and the owner write (`:84`), or a swallowed write failure, leaves a lock that no later acquire can reclaim. Existing tests explicitly construct an empty lockDir and expect permanent refusal (`test/sources/install.test.ts:346-351`, `test/core/update.test.ts:484-489`).
- Affected: row 5 (`Locked → Refused`); crashed process transition row 12.
- Impact: the conservative policy avoids stealing an in-flight writer's lock but makes this state unrecoverable in code: all subsequent install, delegated import, and update operations for that skill name fail with `already in progress` until the operator manually deletes the named lock directory.
- Recommendation: make owner creation atomic with lock creation (write owner data before publishing the lock dir, or rename a pre-populated staging dir into place), and/or add an age-based reclaim for ownerless locks (e.g. mtime older than an operation timeout). Also include the recorded `startedAt`/owner info in the refusal error so operators can distinguish fresh vs dead locks.

#### SM-002: Lock directory name is `.update-` prefixed for all operations

- Severity: info
- Confidence: confirmed
- Evidence: `src/state/skill-lock.ts:64` builds `.update-${lockKey}.lock`; the helper is shared by install (`src/sources/install.ts:444`) and guarded update (`src/core/update.ts:474`) and error text says "another guarded operation" (`:79`), while tests hard-code the `.update-` prefix (`test/sources/install.test.ts:342-346`, `test/core/update.test.ts:480-484`).
- Affected: lock identity/representation.
- Impact: naming reflects history (update-only originally); operators inspecting `dataDir` may not realize install/delegated operations use the same lock namespace. No behavioural defect.
- Recommendation: leave the path for compatibility (tests and stale locks reference it) but document the naming, or add a comment explaining the historical prefix without renaming.

### Semantic / safety findings

#### SM-003: Stale-reclaim TOCTOU race can delete a contention winner's fresh lock

- Severity: medium
- Confidence: inferred from code ordering (not concurrency-reproduced)
- Evidence: `src/state/skill-lock.ts:73-76`: `ownerIsStale(lockDir)` reads the stale owner, then `rm(lockDir, { recursive: true, force: true })` removes the directory; `reclaimed` is set and loop re-attempts `mkdir`. Between the stale read and the `rm`, another contender can remove and recreate the lock. The second contender's `rm` then deletes the new holder's lock directory, and its own `mkdir` succeeds — two processes hold the lock for the same skill simultaneously.
- Affected: rows 6–10 (`Locked → Reclaiming → Locked` under ≥3 contenders).
- Impact: mutual exclusion is meant to prevent interleaved Library/journal/snapshot writes for one skill; a broken lock lets concurrent install/update mutate the same Library folder and journal. Blast radius is limited to the race window with an already-stale lock and multiple concurrent contenders, hence medium.
- Recommendation: make reclamation atomic: rename the stale lock directory to a unique quarantine name (e.g. `.lock.reclaim-<pid>-<ts>`) and only remove the renamed dir, retrying acquisition if the rename fails; or store owner token + verify identity before removal. Add a targeted test if a deterministic seam (injected fs or hook) is introduced.

#### SM-004: Malformed owner pid numbers are treated as stale rather than conservatively active

- Severity: low
- Confidence: confirmed
- Evidence: `ownerIsStale` (`skill-lock.ts:45-48`) accepts any JSON `number` pid and returns `!isProcessAlive(pid)`; `isProcessAlive` (`:7-15`) returns `false` for non-integers and `pid <= 0`. Thus `owner.json` containing `{"pid":0}`, `-1`, `1.5`, or a dead-as-zero value is classified stale and reclaimed, contradicting the documented conservative policy for invalid owner data (`:26-31`).
- Affected: row 9 (`Locked → Reclaiming` on malformed pid).
- Impact: corrupt/partially-valid owner files cause stealing instead of refusal; only corruption creates this state, so low.
- Recommendation: validate pid in `ownerIsStale` as an integer `> 0`; anything invalid returns "not stale" (active), matching the missing/invalid-JSON policy; test pid 0/negative/fractional as active.

#### SM-005: Release deletes the lock directory unconditionally and can mask the original error

- Severity: low
- Confidence: confirmed
- Evidence: `skill-lock.ts:92-94` returns `async () => { await rm(lockDir, { recursive: true, force: true }); }` without checking that the lock still belongs to this process; callers invoke it in `finally` (`src/sources/install.ts:557`, `src/core/update.ts:625`). If the lock was reclaimed/replaced (SM-003) or if `rm` throws, the original operation error can be masked by the release error; a replaced lock can be deleted by the old holder.
- Affected: row 11 (`Locked → Unlocked`); release path.
- Impact: low probability (requires prior lock replacement or filesystem error), but weakens the same ownership invariant as SM-003.
- Recommendation: verify owner pid (or unique token) before removing; swallow/log release errors instead of letting them replace the primary error in `finally` (e.g. try/catch around release).

### Verification findings

#### SM-006: Skill-lock edge states have no direct tests

- Severity: low
- Confidence: confirmed (test inventory)
- Evidence: there is no dedicated `test/state/skill-lock.test.ts`; behavior is covered indirectly by `test/sources/install.test.ts:335-358` (empty lock dir → refusal), `:509-536` (dead pid reclaimed), `test/core/update.test.ts:476-500` (empty lock dir refusal), and staging cleanup `install.test.ts:388-430`. No tests cover: `isProcessAlive` directly (integer validation, EPERM branch at `skill-lock.ts:13`), invalid-JSON/non-object/non-number owner files, malformed pids (SM-004), release idempotence/ownership (SM-005), or live-pid staging preservation in `cleanupStaleStaging`.
- Affected: verification of rows 4–15; especially conservative-active branches.
- Impact: regressions in owner-file classification or release semantics would pass the suite; suite green (`npm test` 147/147) proves only the two main integration paths.
- Recommendation: add unit tests for `isProcessAlive` (0, negative, fractional, live self pid), `acquireSkillLock` with each owner-file variant (missing, invalid JSON, wrong shape, pid 0, dead pid, live pid), double release, and `cleanupStaleStaging` live-pid skip.

#### SM-007: Lock refusals leave no persistent audit record

- Severity: low
- Confidence: confirmed
- Evidence: `update.ts:474` acquires the lock before entering the try that journals `update-refused` (`update.ts:478-485`); `install.ts:444` acquires inside `importFetchedSkill` before its inner refusal journaling; `acquireSkillLock` throws (`skill-lock.ts:78-81`) with no journal append. Grep for `update-refused`/`install-refused` shows only security/conflict refusals.
- Affected: `Refused` terminal state (rows 4, 5, 8); observability.
- Impact: after stderr disappears, there is no machine-local record that a concurrent operation was refused or which lock path blocked it; incident reconstruction relies on terminal output.
- Recommendation: optionally journal a refusal event (best-effort, as `journalUpdateRefusal`/`journalInstallRefusal` do) when lock acquisition fails, or document that contention failures are operator-only.

## Cross-machine interactions

- Callers: `acquireSkillLock` is the shared writer gate for guarded update (`src/core/update.ts:474` → release `:625`) and for install/importFetchedSkill (`src/sources/install.ts:444` → release `:557`); delegated import flows through `importFetchedSkill`, so all three mutating operations for one skill name serialize on the same `.update-<sha256(name)[0..16]>.lock` directory. That also means install and update for the same skill are mutually exclusive (intended).
- Liveness helper reuse: `isProcessAlive` is exported and reused by `cleanupStaleStaging` (`src/sources/install.ts:268`) to prune staging directories whose encoded pid is dead; that path inherits the same conservative-on-EPERM behavior.
- No lock journaling: neither lock acquisition, refusal, nor release is journaled; journal writers (`install`, `update`, etc.) assume the lock is held outside their try blocks, so a lock refusal happens before any `install-refused`/`update-refused` entry (SM-007).
- Lock storage: lock dirs live directly under `StatePaths.dataDir` alongside `journal.jsonl`, `snapshots/`, `receipts/`; no cleanup for leftover `.lock` directories at startup.

## Coverage and limitations

- Not verifiable: concurrent-process timing for SM-003 was inferred from code ordering, not reproduced with real parallel processes; `process.kill(pid, 0)` EPERM branch (`skill-lock.ts:13`) is inferred from the code/Node semantics and was not exercised with a foreign-user process; crash/kill injection between `mkdir` and owner write was not performed.
- Inferred intent: lock purpose and conservative ownerless-active policy come from code comments (`skill-lock.ts:26-31`, `:51-57`); no spec requirement names concurrency/locking (spec grep found none), so single-writer expectations are inferred (rung 4).
- Commands not run: `npm run typecheck`, `npm run lint`, `prettier` checks — not re-run for this audit (`npm test` ran and is cited). Working tree has staged uncommitted upstream-lock residual fixes unrelated to `src/state/skill-lock.ts`.
- Audit date: 2026-12-16
