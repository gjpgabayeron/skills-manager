# Prism

Prism (`prismctl`) is a local control plane for AI skills: see which skills
each agent host can see, per project and per host, search and install skills
into one canonical Library, and update them without losing local edits.

This repository currently holds the design documents only — no
implementation exists yet.

## Documents

- [Glossary](GLOSSARY.md) — the domain language (Library, Projection,
  Placement, Fork, Managed/Unmanaged)
- [Prism v1 specification](docs/specs/skills-manager-v1.md) —
  requirements, acceptance scenarios, and edge cases (status: accepted)
- [Prism v1 implementation plan](docs/specs/skills-manager-v1-plan.md) —
  sequenced tasks and phase gates (status: active)
- [ADR-0001: Adopt `.agents/skills` as the Library](docs/adr/0001-adopt-agents-skills-as-library.md)
- [ADR-0002: Qualify every release by class and objective gates](docs/adr/0002-release-cycle-qualification.md)
