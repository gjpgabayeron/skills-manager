---
status: accepted
date: 2026-12-15
---

# Adopt `.agents/skills` as the Library

The machine already keeps one canonical skill collection at
`~/.agents/skills` (80 real folders on the reference machine, tracked by
`.agents/.skill-lock.json`, with other hosts linking into it), so Skills
Manager adopts that folder as the Library in place — indexing it by content
hash and keeping a separate snapshot archive for pristine revisions —
instead of owning a separate content-addressed store that everything must
migrate into. Reversing this later means migrating the collection and every
host's links, which is why the choice is recorded here.

## Decision drivers

- Zero migration: existing installs, locks, and junctions keep working the
  moment the manager appears.
- The existing folder is already the de-facto hub other hosts link from.
- Local edits in place must remain possible; drift is detected, not prevented.

## Considered options

### Own content-addressed store (`~/.skill-manager/store/<hash>/`)

- Pros: Clean ownership; placements point at immutable revisions; no
  coupling to another tool's folder convention.
- Cons: One-time migration of 80 skills; duplicates the collection the
  upstream CLI already maintains; every placement becomes our link to break.

### Git repository as the Library

- Pros: Versioned history and sharing come free.
- Cons: Skills installed by other tools do not live in a repo we own;
  binary/script-heavy skills are awkward in git; still needs a migration.

### Adopt `.agents/skills` in place (chosen)

- Pros: No migration; works with existing locks and junctions from day one;
  edits anywhere are the normal case our drift detection already handles.
- Cons: Shared-root hosts cannot be toggled per-host through this folder;
  external tools can mutate the Library under us (mitigated by hash
  identity and drift snapshots); coupled to the `.agents` convention.

## Consequences

### Good

- Import is a read-only scan; nothing moves before an approved plan.
- Upstream `skills add` global installs land directly in the Library.

### Bad

- Per-host projections must use agent-specific placements, never toggles on
  the shared root, and the UI must say so plainly.
- Library contents can change without our knowledge between scans; every
  mutating operation must re-verify hashes at apply time.

## Confirmation

Compliance is checked by the import and doctor acceptance tests in the
[specification](../specs/skills-manager-v1.md): hash grouping, zero writes
before approval, and drift detection on seeded edits.

## More information

- [Skills Manager v1 specification](../specs/skills-manager-v1.md)
- Revisit trigger: the `.agents` convention is abandoned upstream, or
  multi-machine sync becomes a requirement.
