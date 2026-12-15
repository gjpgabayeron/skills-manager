# Skills Manager

A local control plane for AI skills: see which skills each agent host can
see, per project and per host, search and install skills into one canonical
Library, and update them without losing local edits.

This repository currently holds the design documents only — no
implementation exists yet.

## Documents

- [Glossary](GLOSSARY.md) — the domain language (Library, Projection,
  Placement, Fork, Managed/Unmanaged)
- [Skills Manager v1 specification](docs/specs/skills-manager-v1.md) —
  requirements, acceptance scenarios, and edge cases (status: draft)
- [Skills Manager v1 implementation plan](docs/specs/skills-manager-v1-plan.md) —
  sequenced tasks and phase gates (status: draft)
- [ADR-0001: Adopt `.agents/skills` as the Library](docs/adr/0001-adopt-agents-skills-as-library.md)
