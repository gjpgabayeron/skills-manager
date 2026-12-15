---
status: accepted
date: 2026-12-15
---

# Skills Manager v1 specification

> The key words MUST, MUST NOT, REQUIRED, SHALL, SHOULD, SHOULD NOT,
> RECOMMENDED, MAY, and OPTIONAL in this document are to be interpreted as
> described in RFC 2119.

## Context and scope

A solo developer owns skills installed for several agent hosts (Claude Code,
Codex, OpenCode, Cursor, Gemini) and needs to control, per project and per
host, which skills each host can see — without losing local edits, silently
overwriting unmanaged copies, or letting the same skill drift into several
different revisions.

Skills Manager is a local control plane for skills already on the machine,
plus standard search and install as the entry point. It indexes the existing
`.agents/skills` collection as the **Library** (see
[ADR-0001](../adr/0001-adopt-agents-skills-as-library.md)), identifies every
**Skill Revision** by content hash, and applies **Placements** only from an
approved plan, recorded in a **Receipt**. Domain terms follow the
[glossary](../../GLOSSARY.md). Implementation sequencing lives in the
[implementation plan](skills-manager-v1-plan.md).

In scope for v1: read-only scan and preview-first import; hash identity and
dedupe; search and install from skills.sh, GitHub, local folders, and git
URLs into the Library; per-project/per-host projections with linked or copy
placements; thin committed manifest reusing upstream lock files; guarded
upstream update diffs with security flags; advisory listing-budget warnings;
doctor checks for drift, stale copies, and broken links; receipts and
rollback of managed placements only.

## Out of scope

- A hosted marketplace, publishing, or ratings; discovery delegates to
  skills.sh and GitHub
- Direct ZIP, npm, or plugin installs (import after an upstream CLI installs
  them instead)
- A built-in skill editor; edits happen in the user's own editor and are
  detected as drift
- Automatic three-way merge of local and upstream changes
- Fleet-wide trigger/behaviour evals
- Team sharing, multi-machine sync, or a desktop application
- Any database server; machine state is local files

## User stories

### P1: Control what each host sees in each project

As a developer, I want to assign Library skills to a project for one agent
host at a time, so that each host loads only the skills meant for it there.

### P1: Import without risk

As a developer, I want a preview of everything already installed before
anything moves or links, so that taking control of my Library cannot destroy
or silently change an existing skill.

### P1: Search and install the standard way

As a developer, I want to search skills.sh and GitHub and install a skill
into the Library with its provenance and a pristine base snapshot captured,
so that updates later can be diffed instead of guessed.

### P2: Update without losing local edits

As a developer, I want upstream updates shown as a diff against the base
snapshot, with changed files and risk flags, applied only after I approve,
so that local edits are never blindly overwritten.

### P2: See routing and health problems

As a developer, I want warnings for stale copies, broken links, drifted
placements, and projections over a host's listing budget, so that skills do
not silently stop triggering.

### P3: Undo a managed change

As a developer, I want to roll back an apply using its receipt, touching
only placements the manager created, so that undo is safe.

## Acceptance scenarios

### Scenario: Preview-first import (covers FR-003, FR-005)

- Given 80 skill folders under `.agents/skills`, including 5 with no lock
  provenance and one skill present as real copies in four host directories
- When the user runs the first import scan
- Then the system shows a plan grouped by content hash, marks the duplicates
  as the same or different revisions, and writes nothing to disk
- And nothing is linked, moved, or deleted until the user approves the plan

### Scenario: Conflict blocks the whole plan (covers FR-013)

- Given a plan that places `frontend-design` into `project/.claude/skills/`
  where an Unmanaged copy with unrelated hand edits already exists
- When the user reviews the plan
- Then the placement is reported as a conflict and the apply is blocked
- And the user can adopt the existing copy as a Fork revision, after which
  the revised plan can proceed

### Scenario: Install lands in the Library only (covers FR-008, FR-009)

- Given a skill found via skills.sh search
- When the user installs it
- Then the revision is added to the Library with source, ref, resolved
  commit, folder path, and content hash recorded, and a pristine base
  snapshot is stored
- And no host placement is created unless the user explicitly adds one

### Scenario: Guarded update with both sides changed (covers FR-019)

- Given a skill whose local revision and upstream both changed since the
  base snapshot
- When the user requests an update check
- Then the system fetches upstream to a temporary location, lists the
  conflicting files, and refuses to apply
- And no file in the Library or any placement is modified

### Scenario: Rollback respects drift (covers FR-015)

- Given a receipt for an apply that created placements
- When one placement was edited externally after the apply
- When the user rolls back
- Then placements still matching their after-state are removed or restored
- And the drifted placement is left untouched and reported

### Scenario: Unauthenticated local access is rejected (covers FR-001)

- Given the local web UI running with a per-launch token
- When a request arrives without the token or from a non-loopback address
- Then the request is rejected and no state changes occur

### Scenario outline: Placement mode per assignment (covers FR-014)

- Given an assignment of one revision to one project/host projection
- When the user applies the plan
- Then the outcome depends on the recorded mode

| Mode                         | Expected outcome                                                      |
| ---------------------------- | --------------------------------------------------------------------- |
| `link`                       | A symlink or Windows junction is created and recorded in the manifest |
| `copy`                       | Files are copied and recorded as deliberate vendoring                 |
| `copy` after Library changes | The placement is flagged stale by doctor, never silently refreshed    |

## Functional requirements

- FR-001: The system MUST serve its web UI on a loopback address only, MUST
  require a per-launch token, and MUST reject unauthenticated or non-loopback
  requests without changing state.
- FR-002: The system MUST expose its core operations (scan, plan, apply,
  rollback, doctor) through a CLI engine usable without the web UI.
- FR-003: When importing an existing collection, the system MUST scan
  read-only and MUST NOT move, link, copy, or delete anything before the
  user approves the preview plan.
- FR-004: The system MUST provide an adapter registry covering Claude Code,
  Codex, OpenCode, Cursor, and Gemini, and MUST label hosts that only read a
  shared root as all-or-nothing for per-host toggling through that root.
- FR-005: The system MUST identify a Skill Revision by a content hash over
  its canonical file tree, with sorted paths and LF-normalized text, and MUST
  treat Name as a mutable label only. Volatile files (VCS metadata,
  dependencies and local environments, tool caches, generated lockfiles,
  installer/lock bookkeeping, and OS/editor residue, at any depth) MUST be
  excluded from the hash and MUST still be listed as ignored volatile.
- FR-006: When two folders share a Name but differ in content hash, the
  system MUST present them as distinct revisions or Forks and MUST NOT merge
  them by Name.
- FR-007: The system MUST search skills.sh and GitHub and MUST install from
  skills.sh results, GitHub references, local folders, and git URLs.
- FR-008: When a skill is installed, the system MUST add it to the Library
  only by default and MUST NOT create any placement unless the user
  explicitly requests one.
- FR-009: When installing from a fetchable source, the system MUST record
  provenance (source, ref, resolved commit, folder path, content hash) and
  MUST store the pristine fetched folder as the base snapshot.
- FR-010: Where an upstream CLI installs a skill (npm, plugin, well-known),
  the system MUST import and snapshot the placed result and MUST mark its
  provenance lower-confidence than FR-009 captures.
- FR-011: Projects MUST be explicitly registered; auto-discovered folders MAY
  be suggested but MUST NOT be registered silently.
- FR-012: The system MUST present every apply as an itemized plan
  (create/link/copy/no-op/conflict per path) before executing any of it.
- FR-013: If a planned placement path is occupied by an Unmanaged presence,
  the system MUST block the apply, MUST surface the conflict, and MUST offer
  adopting the existing content as a new Fork revision.
- FR-014: Placements MUST default to linked mode (symlink, falling back to a
  Windows junction, then to a labelled copy), with the mode recorded per
  assignment; copy mode MUST be recorded as deliberate vendoring.
- FR-015: Rollback MUST use the apply's receipt, MUST touch only placements
  the manager created that still match their recorded after-state, and MUST
  stop and report any placement that has drifted.
- FR-016: The committed manifest MUST be portable (no absolute paths, no
  secrets), MUST record per-assignment mode and Forks and manual no-source
  skills, and MUST NOT duplicate pins already held in upstream lock files.
- FR-017: The system MUST reuse `skills-lock.json` (per project) and
  `.agents/.skill-lock.json` (global) as the pin/provenance layer and MUST
  NOT write a competing lock that re-pins the same revisions.
- FR-018: When checking for updates, the system MUST fetch upstream to a
  temporary location and diff it against the base snapshot, showing changed
  files and risk flags before any apply.
- FR-019: If both the local revision and upstream changed a file since the
  base snapshot, the system MUST block the update, list the conflicting
  files, and MUST NOT auto-merge in v1.
- FR-020: Before any install or update apply, the system MUST flag dynamic
  `!` command execution, broad `allowed-tools` grants such as `Bash(*)`,
  bundled scripts, network URLs, and external instruction references, and
  MUST require explicit acknowledgement for high-risk results.
- FR-021: The system MUST estimate each projection's listing cost per host
  and MUST warn when it exceeds that host's configured budget; warnings MUST
  NOT block an apply in v1.
- FR-022: The doctor MUST report drifted linked placements, stale copy
  placements, broken links, and budget overruns, and external edits to
  linked placements MUST be snapshotted as new revisions on detection.
- FR-023: Unmanaged skills MUST NOT be altered, moved, or deleted by any
  operation, including rollback and cleanup.
- FR-024: Search results MUST show Library state for each result (installed
  revision, placements, update available) where the skill is already known.

## Edge cases

- CRLF/LF differences alone MUST NOT change a revision's hash (FR-005).
- A skill present as real copies in several host directories (`use-railway`
  on the reference machine) MUST deduplicate by hash and report any copies
  that have diverged.
- Repo copies are not live installs: identical-content folders outside the
  Library (for example a skills collection repo) MUST NOT be treated as the
  same placement as their Library counterparts.
- A missing or unreachable network during search/install MUST fail the fetch
  cleanly with nothing partially imported.
- A projection for a shared-root host (`~/.agents/skills`) MUST be labelled
  all-or-nothing; toggling through that root MUST NOT claim per-host effect.
- Concurrent edits during an apply MUST be caught by the receipt after-state
  check at rollback; the apply itself MUST NOT silently overwrite a file
  that changed between plan and apply (re-plan instead).
- Zero placements, an empty Library, and a project with no registered hosts
  MUST render as explicit empty states, not errors.
- Snapshot storage growth MUST be visible in doctor output; silent pruning
  MUST NOT occur in v1.

## Success criteria

- SC-001: On the reference machine's 80-skill Library, first import produces
  a preview plan with correct hash grouping (75 lock-tracked, 5 manual) and
  zero filesystem writes before approval, verified by a before/after tree
  hash in tests.
- SC-002: A seeded Unmanaged conflict blocks 100% of applies that contain
  it, verified by the acceptance test for FR-013.
- SC-003: Installing a fixture skill from a local folder lands it in the
  Library with provenance and base snapshot, and creates zero placements,
  verified end-to-end in tests.
- SC-004: Rollback of a test apply restores the pre-apply tree exactly for
  receipt-owned paths and leaves a hand-drifted path untouched, verified by
  tree comparison.
- SC-005: Doctor detects a seeded broken junction, a stale copy, and a
  drifted linked placement in a single run on a fixture Library.
- SC-006: A request without the per-launch token receives no data and causes
  no state change, verified against the local server in tests.

## Key entities

- Skill Revision: name (label), content hash, provenance (source, ref,
  resolved commit, folder path, confidence), base snapshot reference.
- Projection: one Project × one Agent Host assignment set, listing the
  Skill Revisions assigned and each assignment's mode (`link`/`copy`).
- Placement: one physical presence in one host location — path, kind
  (junction/symlink/copy), mode, managed state, owning receipt.
- Receipt: machine-local record of one apply — owned placements with
  before/after state, budget and security warnings shown, timestamp.
- Manifest (`.skill-manager.json`): committed, portable delta over the
  upstream locks — assignments, modes, Forks, manual skills.

## Assumptions and dependencies

- `.agents/skills` is the existing canonical Library on the reference
  machine and remains editable in place (ADR-0001).
- Upstream `skills-lock.json` and `.agents/.skill-lock.json` formats remain
  as researched; the manifest adapts if they change, never forks them.
- Node 20+ is available (reference machine: Node 24, Bun 1.3; Deno absent,
  so the `npx` route is the distribution path).
- On Windows, per-skill directory junctions into `.agents/skills` already
  work without administrator rights; symlink-first with junction fallback
  covers other platforms.
- skills.sh and GitHub are reachable for search/install; local-folder and
  git-URL installs MUST work offline against local sources.

## Unresolved questions

- Resolved 2026-12-15: The volatile-file exclusion list for the canonical
  tree hash is adopted as proposed in `docs/research/host-adapters.md` §3.2
  (`sm-tree-sha256-v1`): VCS metadata, dependencies/local environments, tool
  caches, generated lockfiles, installer/lock bookkeeping, and OS/editor
  residue are excluded at any depth but still listed as ignored volatile;
  build outputs and assets are not blanket-excluded.
- NEEDS CLARIFICATION: Exact per-host placement paths and listing-budget
  constants for Cursor and Gemini are to be verified against host
  documentation in plan Phase 0; spec values for Claude/Codex are estimates
  until then.

## Traceability

| Story                        | Requirements                  | Scenarios                     | Success criteria |
| ---------------------------- | ----------------------------- | ----------------------------- | ---------------- |
| P1 Control per host/project  | FR-004, FR-011–FR-017, FR-021 | Placement mode, Conflict      | SC-002           |
| P1 Preview-first import      | FR-003, FR-005, FR-006        | Preview-first import          | SC-001           |
| P1 Search and install        | FR-007–FR-010, FR-024         | Install lands in Library only | SC-003           |
| P2 Guarded updates           | FR-009, FR-018–FR-020         | Both sides changed            | SC-003           |
| P2 Health and routing        | FR-021, FR-022                | —                             | SC-005           |
| P3 Receipt rollback          | FR-012, FR-015, FR-023        | Rollback respects drift       | SC-004           |
| (cross-cutting) Local safety | FR-001, FR-002                | Unauthenticated access        | SC-006           |
