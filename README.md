# Prism

**One Library. Many agent hosts. No surprise edits.**

Prism (`prismctl`) is a local control plane for AI agent skills. It gives you
one canonical Library of skill revisions, lets you decide exactly which skills
each agent host can see in each project, and updates skills without ever
silently losing your local edits.

Built for a single developer machine: preview first, content-hash identity,
snapshots and receipts for everything that changes, and loud refusals when a
change would be unsafe.

## What Prism can do

- **See the Library** — inventory skills in `~/.agents/skills` by canonical
  content hash, not just folder name.
- **Search and install** — find skills on skills.sh and GitHub, install from
  local folders or git URLs into the Library only.
- **Preview before writing** — scan and plan are read-only by default; a
  blocked plan applies nothing.
- **Project and global placements** — materialize skill revisions into
  per-host locations (Claude Code, Codex, OpenCode, Cursor, Gemini) as links
  or deliberate copies.
- **Roll back safely** — every apply writes a receipt; rollback removes only
  what the manager created and left matching; drifted placements are untouched.
- **Guard updates** — a three-way update check blocks when both local and
  upstream changed, keeps local-only changes, and journals a write-ahead intent
  so interrupted applies are detectable.
- **Doctor your setup** — report drifted links, stale copies, broken links,
  diverged duplicates, and host listing budget overruns.
- **Security scan gates** — flag dynamic execution, broad tool grants,
  bundled scripts, network URLs, and external instruction references; risky or
  incompletely scanned content requires explicit acknowledgement.

Prism 0.1.0 is a pre-stable private/local source release. See
[Status and known limitations](#status-and-known-limitations).

## Requirements

- **Node.js >= 22.12.0**
- **npm**
- **git** for installing from git URLs / remote repositories and checking out refs
- Windows, macOS, or Linux. Tests run on Windows; POSIX differences are documented in the audit notes.

## Install and run from a checkout

Version 0.1.0 is distributed as a private/local source release (not an npm
package); build it from source:

```sh
npm install
npm run build
npm link          # optional: puts prismctl on your PATH
prismctl --help   # or: node dist/cli.js --help
```

You can run every command below through `node dist/cli.js <command>` without
linking.

## Quick start

```sh
# Look at what is already in your Library
prismctl scan

# Find skills on skills.sh and GitHub (annotated with local Library state)
prismctl search "react best practices" --source github

# Install into the Library only (no placement is created yet)
prismctl install owner/repo --name my-skill

# Or adopt a skill an upstream CLI already placed in a host folder
prismctl import-delegated ~/.claude/skills/my-skill --source npm:@scope/my-skill

# Preview a project projection, then apply it
prismctl plan --project .
prismctl apply --project .

# Undo the most recent apply (drifted placements are left alone)
prismctl rollback

# Check for drift, stale copies, broken links, and budget overruns
prismctl doctor --project .

# Check an upstream update, then apply upstream-only changes
prismctl update my-skill --from owner/repo --apply
```

## How Prism thinks about skills

| Term                    | Meaning                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Library**             | The canonical local collection of managed skill revisions, by default `~/.agents/skills`.                                       |
| **Skill Revision**      | One immutable content state, identified by a canonical content hash. Two revisions can share a name.                            |
| **Name**                | A human-readable label only — never identity.                                                                                   |
| **Placement**           | The physical presence of one revision in one host location, globally or for one project.                                        |
| **Projection**          | The assignment of revisions to one project for one agent host.                                                                  |
| **Fork**                | A revision that deliberately diverges from another revision of the same-named skill.                                            |
| **Managed / Unmanaged** | Anything Prism created or recorded vs. anything already on the machine. Unmanaged content is never silently altered or removed. |
| **Snapshot**            | A preserved, immutable capture of one revision in the content-addressed snapshot store.                                         |
| **Receipt**             | The record of an apply, including before/after state, used to undo it safely.                                                   |
| **Provenance**          | Where a revision came from (source, ref, commit, folder path) and its captured content hash.                                    |

See [GLOSSARY.md](GLOSSARY.md) for the full domain language.

## Command reference

Every command supports `--json` for machine-readable output and `--help` for
its option list. “Home” defaults to your OS home directory; the Library
defaults to `<home>/.agents/skills` and can be overridden with `--library`.

### `prismctl scan`

Read-only Library inventory.

```sh
prismctl scan [--library <path>] [--json]
```

### `prismctl search <query>`

Search skills.sh and GitHub, annotated with local Library state.

```sh
prismctl search <query> [--source all|skills-sh|github] [--limit <n>]
  [--home <path>] [--library <path>] [--json]
```

Annotation fields include `installed`, `match` (`none | name-only | identity`),
`ambiguous`, optional `revisionHash`, placement labels
(`<kind>:<hostId|unhosted>:<scope|global>[:broken]`), and `updateAvailable`
(`null` when not evaluated). Identity matches are tied to Library provenance;
name-only matches are flagged ambiguous rather than asserting a revision hash.

### `prismctl install <spec>`

Fetch a skill into the Library only — no host placement is created.

```sh
prismctl install <spec> [--folder <path>] [--ref <value>] [--commit <sha>]
  [--name <name>] [--home <path>] [--library <path>]
  [--acknowledge-risk] [--json]
```

`<spec>` accepts a skills.sh/GitHub reference, a local folder, or a git URL.
The fetched tree is staged before scanning, snapshotted as a pristine base,
and copied into the Library through a verified staging directory. A high-risk
or incomplete security scan refuses without `--acknowledge-risk`. Different
content already in the Library under the same name is never overwritten.

### `prismctl import-delegated <path>`

Import a placement created by an upstream CLI (for example an agent's skills
folder) into the Library with lower-confidence provenance.

```sh
prismctl import-delegated <path> [--name <name>] [--source <label>]
  [--acknowledge-risk] [--home <path>] [--library <path>] [--json]
```

The placed folder is staged into a temp copy before hashing/scanning, and the
same high-risk/incomplete-scan acknowledgement gate applies.

### `prismctl import`

Preview adoption of an existing skill collection (read-only).

```sh
prismctl import [--home <path>] [--library <path>] [--project <path>] [--json]
```

`import` discovers skills across host roots and the Library, reports
`adopt | already-managed | conflict` per name, and folds manager-owned hashes
from the journal and placement receipts. `import --apply` is intentionally
unavailable; use the manifest `plan`/`apply` flow for placements.

### `prismctl plan` and `prismctl apply`

Build and execute a placement plan for a project or global projection.

```sh
prismctl plan  (--project <path> | --global) [--manifest <path>]
  [--adopt-conflicts] [--home <path>] [--library <path>] [--json]

prismctl apply (--project <path> | --global) [--manifest <path>]
  [--adopt-conflicts] [--home <path>] [--library <path>] [--json]
```

- Without `--adopt-conflicts`, `plan` is read-only and exits 0 even when
  blocked (`blocked: true` in JSON).
- `apply` exits 1 with no changes when the plan is blocked.
- `--adopt-conflicts` adopts adoptable occupied directory/link targets as
  Fork revisions (writing snapshots and journal entries and rewriting the
  manifest). Non-adoptable conflicts (files, broken links) are skipped with
  notes; `apply` validates the prospective re-plan before mutating anything
  and uses an atomic manifest rewrite.
- Manifests live at `<project>/.skill-manager.json` for project scope or
  `<data-dir>/manifest.json` for global scope unless `--manifest <path>` is
  given.

### `prismctl rollback`

Undo an apply through its receipt. Placements that drifted from their recorded
after-state are left untouched and reported.

```sh
prismctl rollback [--receipt <path>] [--json]
```

### `prismctl doctor`

Report drifted linked placements, stale copies, broken links, diverged
duplicates, and listing budget overruns. Exits 1 when findings exist.

```sh
prismctl doctor [--home <path>] [--library <path>] [--project <path>] [--json]
```

### `prismctl status`

Show managed state: Library inventory, journal summary, and receipt count.

```sh
prismctl status [--home <path>] [--library <path>] [--json]
```

### `prismctl update <name>`

Check or apply a guarded upstream update for a Library skill. Check is the
default and is read-only; `--apply` requires `--from`.

```sh
prismctl update <name> --from <spec> [--apply] [--acknowledge-risk]
  [--folder <path>] [--ref <value>] [--commit <sha>] [--base-hash <hash>]
  [--home <path>] [--library <path>] [--json]
```

Upstream-only changes apply; local-only changes are kept; when both sides
changed the same file, the update blocks and nothing is written. High-risk or
incomplete scans require `--acknowledge-risk` before apply. The base snapshot
is the latest recorded install/delegated-import/update/fork-adopt hash, or
`--base-hash` when supplied.

### `prismctl ui` / `prismctl tui`

Planned Phase 6 surfaces; currently registered stubs that report they are not
implemented yet.

## Safety model

- **Content identity** — revisions are hashed over the canonical file tree
  (`sm-tree-sha256-v1`): sorted paths, CRLF/LF normalization for text, binary
  content hashed raw, volatile files/directories excluded but listed.
- **Preview first** — scans and plans are read-only by default; a blocked
  plan/apply performs zero writes.
- **Staged writes** — snapshots and Library copies are staged, hash-verified,
  and atomically renamed where possible; manifests are staged then renamed.
- **Receipts and drift respect** — rollback only touches placements the
  manager created that still match their recorded after-state.
- **Unmanaged safety** — existing unmanaged content is never silently altered,
  moved, or deleted; conflicts block and can be adopted as Fork revisions.
- **Security gates** — dynamic `!` execution, broad `allowed-tools` grants,
  bundled scripts, network URLs, and external instruction references are
  flagged before install/update/import apply. High-risk or incomplete scans
  require explicit acknowledgement; refusals are journaled.
- **Per-skill writer lock** — install, delegated import, and guarded update
  for the same skill name serialize through a lock directory under the data
  dir; dead-owner and expired locks are reclaimed, and refusals name the lock.
- **Journal and recovery** — append-only `journal.jsonl` records operations,
  write-ahead intents, refusals, and scan outcomes; torn final lines are
  tolerated; interrupted update/install work is reconciled or refuses moved
  upstream revisions.

## Where Prism keeps state

- **Library:** `<home>/.agents/skills` by default (`--library` overrides).
- **Manager data directory:** `PRISMCTL_HOME` if set; otherwise
  - Windows: `%LOCALAPPDATA%\prismctl`
  - macOS: `~/Library/Application Support/prismctl`
  - Linux: `$XDG_DATA_HOME/prismctl` or `~/.local/share/prismctl`
- **Inside the data directory:**
  - `journal.jsonl` — append-only events
  - `snapshots/<sha256>/` — content-addressed pristine revisions
  - `receipts/<id>.json` — apply receipts for rollback
  - `.update-<hash>.lock/` — per-skill writer locks
- **Host roots:** see the host adapters in `src/hosts/` and the research in
  [docs/research/host-adapters.md](docs/research/host-adapters.md). `.agents/skills`
  is the shared root; Codex's global write root is the Library itself (Library
  membership, not a creatable placement target).

## Exit codes and output

- `0` — success (including `--help`/`--version` and `plan` when blocked)
- `1` — runtime failure (blocked `apply`, doctor findings, runtime errors)
- `2` — usage error (bad options, unknown command)

Human output is framed when the terminal supports it and plain when piped;
`--json` output never includes terminal decoration.

## Development and validation

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

- Specification: [Prism v1 specification](docs/specs/skills-manager-v1.md)
- Implementation plan: [Prism v1 implementation plan](docs/specs/skills-manager-v1-plan.md)
- Decision records: [ADR-0001](docs/adr/0001-adopt-agents-skills-as-library.md),
  [ADR-0002](docs/adr/0002-release-cycle-qualification.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Release qualification: [docs/releases/0.1.0.md](docs/releases/0.1.0.md)
- Domain language: [GLOSSARY.md](GLOSSARY.md)
- User personas and edge cases: [docs/personas.md](docs/personas.md)
- Host research: [docs/research/host-adapters.md](docs/research/host-adapters.md)
- State-machine audits and closure re-audits: [docs/audits/](docs/audits/)

## Status and known limitations

Prism is on the pre-stable 0.1.0 line; see
[ADR-0002](docs/adr/0002-release-cycle-qualification.md) for the release-cycle
qualification policy. Known limitations in this pre-stable line include:

- `ui` and `tui` are planned Phase 6 features and currently return “not
  implemented yet”.
- `import --apply` is intentionally unavailable; placement execution goes
  through the manifest `plan`/`apply` flow.
- `updateAvailable` in search annotations stays `null` until a guarded-update
  check is wired into search.
- Search partial source failures still exit 0; per-source errors are surfaced
  on stderr and in `--json` output (`{ results, errors }`).
- Host-root coverage is deliberately scoped to the primary researched roots;
  conditional/nested/env-derived roots are documented in the host audit notes.
- Human `doctor` budget rows do not yet display every JSON-only detail such as
  projection scope/manifest path and unreadable skill entries.
- Full elimination of filesystem TOCTOU races is not possible with plain Node
  path APIs; hashing/update paths apply mitigations and document the accepted
  residual windows.
- Install provenance for some remote sources does not yet record canonical
  owner/repo identity; search matching uses source URL/href/folder heuristics
  and reports ambiguous matches instead of asserting identity.
- Rare crash windows can leave parked/stale lock or staging artifacts that may
  require manual cleanup; lock refusals name the lock path to help recovery.
- Projection manifest rewrites detect stale content before the atomic rename
  but do not take a separate manifest lock; concurrent external edits remain
  best-effort.
