# Prism personas and edge cases

**Status:** living document · **Created:** 2026-12-17

This document defines the user personas Prism should serve and the edge cases
that make those personas succeed or fail. It exists to give the project an
objective basis for evaluating changes: every edge case below names an
observable outcome (exit code, JSON field, filesystem state, journal record,
or message pattern) that a fixture or CLI invocation can check.

It is a product-evaluation aid, not a replacement for the
[specification](specs/skills-manager-v1.md), [glossary](GLOSSARY.md), or
[release qualification policy](adr/0002-release-cycle-qualification.md).
Expectations marked **target** are improvement candidates rather than
guarantees of current behavior; all others reflect the intended CLI contract
and should map to automated tests and release smoke checks.

## How to evaluate objectively

For each edge case, measure only observable evidence:

- **Exit code:** `0` success, `1` runtime failure (including blocked apply and
  doctor findings), `2` usage error.
- **State:** filesystem digest before/after, Library/snapshot/journal/receipt
  contents, lock directories.
- **Messages:** stderr/stdout patterns naming the offending path, skill,
  conflict, lock, or missing prerequisite.
- **Structured output:** `--json` stdout parses as JSON; expected fields
  (`blocked`, `conflicts`, `notes`, `library.match`, `security.highRisk`,
  `security.complete`, `skipped`, `errors`) are present and coherent.
- **Idempotency:** re-running an operation leaves content and ownership state
  unchanged or explicitly reports already-done/no-op.
- **Determinism:** repeated runs on the same fixture produce identical hashes
  and sorted output where ordering is part of the contract.
- **Performance (target benchmarks):** record wall-clock time on a fixed
  reference fixture so regressions are visible; treat the numbers as
  comparative measurements, not absolute promises.

Suggested improvement loop: pick a persona and edge case → write a failing
fixture/test → fix or explicitly accept → record the decision in the relevant
audit/spec/release note.

## Persona summary

| Persona                                   | Primary job                                          | What success looks like                                                   |
| ----------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------- |
| **Maya — Solo Skill Collector**           | Keep one trustworthy Library across five agent hosts | Clean inventory, visible drift/duplicates, safe cleanup and rollback      |
| **Devon — Multi-Project Consultant**      | Give each project a different visible skill set      | Project/global projections stay isolated; shared-root limits are explicit |
| **Rin — Skill Author / Maintainer**       | Edit and update skills without losing work           | Guarded updates keep local changes, block conflicts, support forks        |
| **Priya — Security-Conscious Power User** | Vet third-party skills before trusting them          | Risk flags, explicit acknowledgement, containment, audit trail            |
| **Sam — Upstream-CLI Migrator**           | Adopt an existing machine without breaking it        | Read-only preview, honest classification, no silent moves/overwrites      |
| **Alex — Scripting / Automation User**    | Run Prism from scripts and CI jobs                   | Stable JSON, exit codes, locks, idempotent re-runs and recovery           |

---

## Maya — The Solo Skill Collector

**Snapshot:** a developer with 50–100 skills accumulated across Claude Code,
Codex, OpenCode, Cursor, and Gemini. Some are linked, some are copies, some
were installed by another tool. She wants to know what she actually has and
to trust that Prism will not break her working setup.

**Goals:** one Library she can inspect; duplicate/drift visibility; safe
cleanup; reversible changes; low-friction first run.

**Commands:** `scan`, `status`, `doctor`, `import`, `install`,
`plan`/`apply`/`rollback`.

| ID     | Edge case                                                 | Expected observable outcome                                                                                                 | Verification                                                                             |
| ------ | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| P1-E01 | Library root does not exist                               | `scan` exits 1 with `library not found: <path>`; no directory or state file is created                                      | Missing-path fixture; before/after tree digest                                           |
| P1-E02 | Library root path is a file                               | `scan` exits 1 with `library is not a directory: <path>`; input file untouched                                              | File-instead-of-dir fixture                                                              |
| P1-E03 | Two folders share identical content under different names | Both appear in inventory with the same canonical hash; no merge or dedupe mutation                                          | Two-folder fixture; compare hashes; `--json` entry count                                 |
| P1-E04 | Two folders share a name but differ in content            | Reported as distinct revisions/conflict; never auto-merged; placement plan blocks on conflict                               | Import/plan fixture; `conflicts` contains name; `apply` exit 1 and tree digest unchanged |
| P1-E05 | External edit to a linked placement                       | `doctor` reports the drift (and snapshots new content where applicable); Library/managed revision stays authoritative       | Seeded drift fixture; doctor exit 1; finding kind; snapshot directory created            |
| P1-E06 | Copy placement becomes stale after Library update         | `doctor` reports stale copy; does not silently refresh the placement                                                        | Update Library then doctor; placement content unchanged; finding present                 |
| P1-E07 | Broken link in a host placement                           | `doctor` reports broken link and exits 1; new plans treat it as a conflict needing manual resolution                        | Broken-junction fixture; doctor/plan JSON                                                |
| P1-E08 | Library has a broken or unreadable child entry            | `scan` does not silently omit it; it fails with a path-naming error and cause (fail-fast by design)                         | Broken-symlink/unreadable fixture; stderr names entry                                    |
| P1-E09 | Leftover staging directory `.name.staging-<pid>-<time>`   | `scan` never lists it as a skill; stale staging from dead pids is cleaned on next mutating operation                        | Fixture with staging dir; scan/install assertions                                        |
| P1-E10 | Interrupted install/update leaves partial work            | Next invocation reconciles dangling intents or refuses with recovery instructions; no silent half-state reported as success | Crafted dangling journal/partial fixture; retry outcome                                  |
| P1-E11 | 100-skill Library scan (target benchmark)                 | All 100 entries returned, sorted by name; wall clock recorded for regression comparison                                     | 100-folder fixture; `--json`; measured duration                                          |
| P1-E12 | Terminal output piped/redirected                          | Human output contains no ANSI decoration when not a framed terminal                                                         | Run through pipe; assert no escape sequences                                             |

**Improvement signals:** identify noisy doctor findings, make duplicate/drift
summaries easier to scan (e.g. JSON-to-human clarity), and consider an export
or report view for the Library; measure repeat-scan time on a real 80-skill
Library fixture.

---

## Devon — The Multi-Project Consultant

**Snapshot:** works in several repositories per week. One project needs a
design-review skill set, another needs backend/ops skills, and some skills
should remain global. Devon lives out of `plan --project`, `apply`, and
`rollback`, and uses Codex/Claude alongside shared-root hosts.

**Goals:** per-project host visibility; no global contamination from project
experiments; clean rollback per project; explicit shared-root behavior.

**Commands:** `plan`, `apply`, `rollback`, `doctor --project`,
`status`, `scan`.

| ID     | Edge case                                                                   | Expected observable outcome                                                                                                                               | Verification                                                            |
| ------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| P2-E01 | Neither `--project` nor `--global` given                                    | `plan`/`apply` exit 2 with usage error stating one is required                                                                                            | CLI fixture; exit 2; message                                            |
| P2-E02 | Both `--project` and `--global` given                                       | Exit 2 with mutually-exclusive usage error; no reads/writes beyond argument validation                                                                    | CLI fixture                                                             |
| P2-E03 | Same skill assigned globally and in two projects                            | Placements are independent; rollback in one project leaves the other project/global placements intact                                                     | Three-target fixture; apply/rollback; compare targets                   |
| P2-E04 | Project manifest missing                                                    | `plan`/`apply` exit 1 with `no manifest found at <path>` and remediation; no manifest created implicitly                                                  | Missing manifest fixture; tree unchanged                                |
| P2-E05 | Global Codex assignment whose global root is the Library                    | Planning treats it as Library membership (no-op when target exists); it never creates a placement inside the Library                                      | Library-membership fixture; plan JSON action `no-op`; no new path       |
| P2-E06 | Occupied target is an unmanaged directory with hand edits                   | Plan reports conflict and blocks; `apply` exits 1 with zero writes; `--adopt-conflicts` creates a Fork snapshot and rewrites manifest only when adoptable | Seeded unmanaged fixture; before/after digest; manifest/Fork assertions |
| P2-E07 | Occupied target is a regular file or broken link during `--adopt-conflicts` | Adoption skips it with an explanatory note; apply validates the resulting plan before mutation and writes nothing if still blocked                        | Non-adoptable fixture; exit 1; manifest/journal/snapshot unchanged      |
| P2-E08 | Copy-mode placement after Library revision changes                          | Doctor flags stale copy; apply does not silently refresh copy placements                                                                                  | Copy-mode fixture + update; doctor finding; placement digest unchanged  |
| P2-E09 | Project directory moved or deleted after apply                              | Doctor/plan fail clearly for missing project/manifest; rollback from receipt does not remove unrelated targets                                            | Renamed project fixture; errors and target tree assertions              |
| P2-E10 | Manifest edited concurrently during apply (target)                          | Stale manifest content is detected before atomic rename; no blind overwrite                                                                               | Inject manifest change between read and write via seam/fixture          |
| P2-E11 | Mode output shows shared-root limitations                                   | Host selection/diagnostics state which roots are shared/all-or-nothing and why per-host toggling is not possible there                                    | CLI output/JSON/model assertions against host adapter contract          |

**Improvement signals:** better project discovery ergonomics (without silent
registration), clearer shared-root messaging, and a project-scoped summary
that groups placements by host.

---

## Rin — The Skill Author / Maintainer

**Snapshot:** installs a skill from upstream, edits it locally, receives
upstream updates, and occasionally forks deliberately. Rin never wants an
update to overwrite local work or silently merge conflicting edits.

**Goals:** guarded updates with a clear three-way diff; keep local-only
changes; block both-sides edits; fork divergence deliberately; rollback and
recover from interruption.

**Commands:** `install`, `update` (check then `--apply`), `plan`/`apply
--adopt-conflicts`, `doctor`, `rollback`.

| ID     | Edge case                                                      | Expected observable outcome                                                                                                                               | Verification                                                   |
| ------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| P3-E01 | Upstream changes a file; local is unchanged                    | Check lists upstream changes; `--apply` updates Library and writes a completion journal with base/upstream hashes; snapshot verified                      | Upstream-edit fixture; content, snapshot hash, journal entries |
| P3-E02 | Local changes one file; upstream unchanged                     | Check reports local changes; update apply is a no-op that preserves content and avoids duplicate completion entries                                       | Local-edit fixture; content digest; update journal count       |
| P3-E03 | Both local and upstream change the same file                   | Check reports blocked with conflicting file name; `--apply` exits 1 with `both sides changed ...; nothing applied`; Library, snapshots, journal unchanged | Both-edited fixture; tree digest; journal/refusal assertions   |
| P3-E04 | Upstream deletes a file while local also deletes it            | Convergent deletion is not a conflict; apply succeeds cleanly                                                                                             | Fixture with both deletions; blocked=false; path absent        |
| P3-E05 | Upstream deletes a file; local edited it                       | Conflict reported; blocked; zero writes                                                                                                                   | Edit-vs-delete fixture                                         |
| P3-E06 | Upstream replaces directory with file (or file with directory) | Update applies cleanly: deletions first, then copies; final type matches upstream                                                                         | Type-replacement fixtures both directions; file/dir assertions |
| P3-E07 | Kept local file collides with new upstream child path          | Check reports file/directory type clash and blocks before mutation; zero writes                                                                           | Clash fixture; `conflicts` pattern; digest unchanged           |
| P3-E08 | High-risk upstream change                                      | Check reports `security.highRisk`; apply refuses without `--acknowledge-risk`, succeeds with it; accepted journal records scan/ack fields                 | High-risk fixture; refusal digest; journal fields              |
| P3-E09 | Incomplete security scan (flag cap/huge tree)                  | `security.complete=false`; apply refuses without acknowledgement even with `highRisk=false`; refusal journal records `scanComplete=false`                 | Flag-cap fixture; exit/refusal/journal assertions              |
| P3-E10 | Apply interrupted after some files copied                      | Dangling `update-started` intent is detectable; retry against same upstream resumes or completes; moved upstream is refused with guidance                 | Crafted intent/partial state; resume/refuse assertions         |
| P3-E11 | No base snapshot recorded for skill                            | Check/apply rejects with `no base snapshot recorded ... install it first`; no writes                                                                      | Manual Library folder fixture; error message; digest           |
| P3-E12 | Local unmanaged copy adopted as Fork during plan               | `--adopt-conflicts` snapshots divergent content and records `forkOf`; second run is idempotent and does not duplicate journal entries                     | Unmanaged fixture; manifest fields; snapshot; journal count    |

**Improvement signals:** diff readability for multi-file changes, clearer
conflict guidance per file, and better interruption recovery messaging.

---

## Priya — The Security-Conscious Power User

**Snapshot:** evaluates third-party skills before letting them near her agent
hosts. She wants to see what content does, understand why something was
refused, and keep an audit trail without becoming a full-time security
operator.

**Goals:** deterministic risk flags; explicit acknowledgement; no scanning or
copying of content escaping the skill folder; journal evidence of refusals and
accepted risk; safe default refusals.

**Commands:** `search`, `install`, `import-delegated`, `update`, `plan`,
`apply`, `doctor`; inspect `journal.jsonl`.

| ID     | Edge case                                                                                                                    | Expected observable outcome                                                                                                                                           | Verification                                                               |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| P4-E01 | Skill contains dynamic `!` command, `allowed-tools: Bash(*)`, bundled script, network URL, or external instruction reference | Scan flags the category with severity; high-risk result is reported before any write                                                                                  | Fixture with each pattern; `security.flags` kinds/severity                 |
| P4-E02 | High-risk install or delegated import without acknowledgement                                                                | Exit 1; Library/snapshot untouched; `install-refused` journal entry records reason and flags; with `--acknowledge-risk` it succeeds                                   | High-risk fixture; digest; journal; ack path                               |
| P4-E03 | High-risk or incomplete update without acknowledgement                                                                       | Apply exits 1; Library/snapshot unchanged; `update-refused` journal entry records flags/scanComplete; with ack succeeds and completion records fields                 | Update fixture; digest; journal entries                                    |
| P4-E04 | Scan could not cover whole tree (unreadable entry, flag cap, etc.)                                                           | `security.complete=false`; gate requires acknowledgement even when no high flag; result exposes skipped/unreadable counts                                             | Seam/fixture; JSON fields; refusal message                                 |
| P4-E05 | Skill contains a link escaping its folder                                                                                    | Escaping link is excluded from hash and not scanned/copied; warning explains exclusion; outside content never enters Library/snapshot                                 | Escaping-symlink fixture; warnings; Library/snapshot digest                |
| P4-E06 | Symlink inside skill points to another folder inside the skill or forms a loop                                               | Internal links handled consistently; loops excluded with warning; no infinite traversal                                                                               | Symlink fixtures; warning text; completion                                 |
| P4-E07 | Symlink target is unreadable (permission/IO error)                                                                           | Treated as an error with cause, not silently mislabeled as a broken link; hash/mutation stops safely                                                                  | Injection seam/fixture; error message/cause                                |
| P4-E08 | Unsafe skill name (`../escape`, `a/b`, reserved names, control chars)                                                        | Rejected before writes with `invalid skill name`; nothing written outside Library                                                                                     | Name fixture; exit 1; filesystem assertion                                 |
| P4-E09 | Benign binary or oversized asset in skill                                                                                    | Skipped as non-text with visible skipped counts where applicable; does not force acknowledgement solely for being binary/oversized (unless scan otherwise incomplete) | Binary/oversize fixture; `skipped` counts; `requiresAcknowledgement` false |
| P4-E10 | Check-only update runs                                                                                                       | Library, snapshots, and journal are unchanged by checking; temporary fetch cleaned                                                                                    | Digest before/after check                                                  |
| P4-E11 | Skill content is modified externally during operation (target)                                                               | Re-inspection/re-hash gate aborts or reports drift before writing; no silent overwrite                                                                                | Concurrent-edit seam/fixture                                               |
| P4-E12 | Journal or receipt file is corrupt/torn                                                                                      | Read tolerates torn tail where defined or fails with path/line context; no silent data loss                                                                           | Corrupt fixture; error/read behavior                                       |

**Improvement signals:** human-readable risk summary with file evidence,
searchable refusal history, and clearer documentation of what is and is not
scanned (for example size/binary skips).

---

## Sam — The Upstream-CLI Migrator

**Snapshot:** already has a collection installed by `skills add`, `npm`, or
plugin installers. Skills exist in `~/.agents/skills`, host folders, junction
trees, and upstream lock files. Sam wants to adopt this machine without Prism
moving or deleting anything unexpectedly.

**Goals:** read-only preview; honest classification of what is already
managed, adoptable, or conflicting; provenance from lock files when available;
safe adoption of delegated placements.

**Commands:** `import`, `import-delegated`, `scan`, `doctor`,
`plan`/`apply`, `rollback`.

| ID     | Edge case                                                                       | Expected observable outcome                                                                                                                    | Verification                                           |
| ------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| P5-E01 | Existing collection with Library folders, host links, and regular folders       | `import --json` groups by name and reports `adopt`/`already-managed`/`conflict` with locations; no files are moved/copied/deleted              | Mixed fixture; before/after digest; JSON actions       |
| P5-E02 | Same content appears in Library and multiple host roots                         | Deduplicated by physical/content identity; one consistent item; locations listed                                                               | Symlinked/duplicate fixture; location count; action    |
| P5-E03 | Same name, different content hashes                                             | Reported as `conflict` with distinct revisions; never merged; conflict reason lists involved causes                                            | Fixture; `action:"conflict"`; `hashes` distinct        |
| P5-E04 | A placement has a broken/unreadable link                                        | Reported as conflict/error with path; not silently adopted                                                                                     | Broken-link fixture; classification/error              |
| P5-E05 | Valid project lock and global lock both exist                                   | Project lock provenance is preferred for the matching skill; global fills gaps; provenance fields (source/ref/commit/folder/hash) are surfaced | Lock fixtures; JSON provenance assertions              |
| P5-E06 | Lock file has unsupported version, non-object skills, missing hash, or bad JSON | Fails loudly with the lock path and specific shape error; no partial provenance silently invented                                              | Malformed lock fixtures; exit 1; message               |
| P5-E07 | Lock entry belongs to another revision (computed-hash mismatch)                 | Provenance is not falsely attributed by name alone; conflict/unmatched stays manual/ambiguous                                                  | Lock + fixture hash mismatch; provenance `manual`      |
| P5-E08 | Delegated placement imported with `import-delegated`                            | Library copy + verified snapshot created; provenance marked lower-confidence (`confidence:"lower"`), security flags recorded; staged copy used | Delegated fixture; content/hash/journal; temp cleanup  |
| P5-E09 | Existing Library differs under same name during import/install                  | Refuses overwrite with `refusing to overwrite`; existing Library content untouched                                                             | Conflicting Library fixture; digest; message           |
| P5-E10 | `import --apply` invoked                                                        | Usage error (exit 2) explaining the manifest `plan`/`apply` flow; no writes                                                                    | CLI fixture; exit 2; message                           |
| P5-E11 | Placement receipts exist from earlier applies                                   | Receipt-recorded revisions count as managed when classifying; rolled-back receipts do not claim ownership                                      | Receipt/journal fixtures; `already-managed` assertions |
| P5-E12 | Malformed receipt file in data dir                                              | Preview warns on stderr and continues with remaining receipts; malformed entry does not crash preview                                          | Malformed receipt fixture; warning; exit/JSON          |

**Improvement signals:** a migration report that summarizes counts by action
and host, clearer lock provenance precedence documentation, and an explicit
"what will change if I adopt" preview.

---

## Alex — The Scripting / Automation User

**Snapshot:** drives `prismctl` from shell scripts, CI jobs, or wrappers.
Alex does not watch spinners; Alex parses exit codes and JSON, retries
idempotently, and expects safe behavior under interruption or parallel runs.

**Goals:** predictable exit codes; parseable JSON on stdout; no decorative
output in JSON mode; locks and recovery that behave under retries; failures
that name actionable paths.

**Commands:** every command with `--json`; `update`, `apply`, `rollback`,
`install`, `doctor`, `search`.

| ID     | Edge case                                                                               | Expected observable outcome                                                                                                       | Verification                                        |
| ------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| P6-E01 | Any command with `--json`                                                               | stdout is valid JSON with documented fields; no spinner/banner/ANSI mixed in stdout; diagnostics on stderr                        | Parse stdout across commands; assert stderr channel |
| P6-E02 | Usage error (unknown command, bad option, missing required `--from`, invalid `--limit`) | Exit 2; concise stderr; no state writes                                                                                           | CLI matrix; exit codes; digest                      |
| P6-E03 | Runtime failure (blocked apply, doctor findings, missing Library)                       | Exit 1; stderr message explains cause; stdout in JSON mode still valid if emitted                                                 | CLI fixtures; exit/JSON assertions                  |
| P6-E04 | Blocked `plan --json`                                                                   | Exit 0 with `blocked:true`, conflict list, and `notes` when applicable                                                            | Blocked fixture; exit 0; JSON fields                |
| P6-E05 | Re-run identical `install`                                                              | Exit 0; reports `alreadyInstalled:true`; Library content unchanged; no duplicate snapshot content                                 | Fixture; repeat; digest/JSON                        |
| P6-E06 | Re-run `update --apply` with no upstream changes                                        | Exit 0; no duplicate `update` completion journal entry; Library unchanged                                                         | Fixture; journal count; content                     |
| P6-E07 | Two mutating operations same skill run concurrently                                     | Second refuses with `already in progress` and lock path; no interleaved writes; retry after release succeeds                      | Lock fixture/concurrent invocation; stderr; state   |
| P6-E08 | Process killed mid-apply or mid-update                                                  | Next invocation either resumes/reconciles dangling intent or fails with recovery guidance; never reports success for partial work | Crafted intent/partial fixtures; retry outcomes     |
| P6-E09 | `search --source all --json` with one source failing                                    | Exit 0; JSON contains `results` and `errors`; stderr reports source failure; successful source results remain usable              | Fake-fetch fixture; JSON/exit                       |
| P6-E10 | All searched sources fail                                                               | Exit 1 with an error; no misleading empty success                                                                                 | Fake-fetch failure fixture; exit 1                  |
| P6-E11 | Doctor `--json` with findings                                                           | Exit 1; valid JSON report with finding kinds/summary; no automatic repair                                                         | Drift fixture; exit 1; JSON                         |
| P6-E12 | Missing lock/journal/receipt state on fresh data dir                                    | Commands treat absent state as empty where documented (e.g. journal read returns `[]`, receipts empty); no crash                  | Fresh PRISMCTL_HOME fixture                         |

**Improvement signals:** a documented JSON schema/version for `--json`
outputs, a script-oriented `--quiet`/`--no-color` option if needed, and
consistent `errors`/`warnings` fields across commands.

---

## Cross-persona improvement backlog (measurement-first)

These are observable gaps surfaced by the personas and prior audits; each can
be evaluated with a fixture rather than subjective preference:

| Gap                                                                       | Affected personas | Measurement                                                                               |
| ------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| No `import --apply`; placement execution only via manifest `plan`/`apply` | Sam, Alex         | Attempt `import --apply` → exit 2 guidance; check docs/modern flow                        |
| `ui`/`tui` are stubs                                                      | Maya, Devon       | `prismctl ui`/`tui` return usage error; tracked Phase 6 backlog                           |
| Search `updateAvailable` always `null`                                    | Maya, Rin         | Installed search result annotation field; wire update-check status when scheduled         |
| Search partial failures exit 0                                            | Alex              | One-source failure returns valid `{results, errors}` with exit 0; all-fail returns exit 1 |
| Human `doctor` budget detail lags JSON                                    | Maya, Devon       | Compare human vs `--json` budget fields (`scope`, `manifestPath`, `unreadableSkills`)     |
| Host root coverage is primary-only                                        | Devon, Sam        | Documented conditional/nested roots remain in host audit backlog                          |
| Install provenance lacks canonical owner/repo for some sources            | Sam, Priya        | Search identity matching from `sourceUrl`/`source`/folder; provenance equality fixtures   |
| Accepted hash TOCTOU window                                               | Priya, Alex       | Injection/fixture check of read-time containment; track residual acceptance               |
| Crash debris (`*.stale-*`, staging) may need manual cleanup               | Maya, Alex        | Kill/interruption fixture; recovery assertion and documented operator steps               |

## Related documents

- [GLOSSARY.md](../GLOSSARY.md)
- [Prism v1 specification](specs/skills-manager-v1.md)
- [Prism v1 implementation plan](specs/skills-manager-v1-plan.md)
- [ADR-0002: Qualify every release by class and objective gates](adr/0002-release-cycle-qualification.md)
- [State-machine audits](audits/)
