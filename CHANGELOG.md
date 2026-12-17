# Changelog

All notable changes to Prism (`prismctl`) are recorded here.

## [0.1.1] - 2026-12-17

Pre-stable patch release fixing a Linux-only skill-lock race exposed by CI.

### Fixed

- Skill-lock acquisition and reclaim-marker publication now detect a foreign
  owner record (`owner.json` with another token) before rollback, so a stalled
  writer cannot delete or overwrite a successor's directory when Linux reuses
  the directory inode after `rm` + `mkdir`.
- `EEXIST` from the exclusive owner write with a foreign owner is reported as
  a replaced-before-publication refusal with `cause`, preserving the
  successor's owner record; added deterministic regression test.

## [0.1.0] - 2026-12-17

First usable pre-stable release. Distributed as a private/local source release
(not published to npm); see the [README](README.md) for installation and CLI
usage.

### Added

- **CLI surface:** `scan`, `search`, `install`, `import-delegated`, `import`,
  `plan`, `apply`, `rollback`, `doctor`, `status`, and `update`, with `--json`
  output and documented exit codes.
- **Library model:** canonical content-hash identity (`sm-tree-sha256-v1`),
  volatile-file exclusion, content-addressed snapshot store, append-only
  journal, receipts, and per-skill writer locks.
- **Projections and placements:** project/global manifests, linked or copied
  placements, Fork adoption from unmanaged conflicts, drift-aware rollback, and
  shared-root host modelling for Claude Code, Codex, OpenCode, Cursor, and
  Gemini.
- **Search and import:** skills.sh and GitHub search clients with annotations,
  provenance-aware lock-file parsing, preview-first import classification, and
  delegated-CLI import with lower-confidence provenance.
- **Guarded updates:** three-way update check/apply with conflict blocking,
  upstream deletions, file/directory replacements, write-ahead intents,
  resumable interruption handling, and verified snapshots.
- **Security gates:** scanning for dynamic execution, broad tool grants,
  bundled scripts, network URLs, and external instruction references, with
  acknowledgement requirements and journaled refusals for high-risk or
  incomplete scans.
- **Doctor and budget checks:** drift, stale copies, broken links, diverged
  duplicates, and per-host listing budget estimates with unreadable/skipped
  visibility.

### Fixed and hardened

- Hardened symlink containment/loop handling, root validation, warning
  determinism, file reading, and error classification across hashing, scanning,
  and installation.
- Hardened skill locking with owner tokens, stale/ownerless reclamation,
  serialized reclaim markers, and ownership-checked release.
- Made plan/apply conflict adoption safe: pre-classified non-adoptable
  conflicts, validated re-plans before mutation, per-item isolation with
  compensation, and atomic manifest writes with stale-content checks.
- Preserved accepted security scan outcomes and refusals with scan-completeness
  and acknowledgement fields in journals.
- Fixed multi-source search failure reporting, timeout/abort handling, payload
  shape errors, and identity-bound Library annotations.
- Added an extensive test suite covering CLI flows, state-machine edges,
  concurrency/lock behavior, crash recovery, and error paths.

### Documentation

- Refreshed README with install/usage/CLI reference, safety model, state
  layout, known limitations, and documentation links.
- Added release-cycle qualification policy ([ADR-0002](docs/adr/0002-release-cycle-qualification.md)),
  user personas and edge cases ([docs/personas.md](docs/personas.md)), and a
  state-machine audit/closure corpus under [docs/audits/](docs/audits/).

### Known limitations

See [README](README.md#status-and-known-limitations) for the full current list.
Highlights for this pre-stable line:

- `ui` and `tui` are planned Phase 6 features and currently return “not
  implemented yet”.
- `import --apply` is intentionally unavailable; use the manifest
  `plan`/`apply` flow.
- Search `updateAvailable` remains `null`; partial source failures exit 0
  with errors surfaced in stderr and `--json` output.
- Host-root coverage is deliberately scoped to primary researched roots.
- Accepted filesystem TOCTOU windows and rare crash debris may require manual
  recovery as documented.
