# Prism

Domain language for Prism (`prismctl`): managing which skills a developer's agent hosts can see, per project and per host, on a single machine.

## Language

**Skill**:
A named package of instructions and supporting content that an **Agent Host** can discover and load.

**Skill Revision**:
One immutable state of a **Skill**'s content. Two revisions can share a **Name** yet be different **Skill Revisions**.
_Avoid_: version, copy

**Name**:
The human-readable label of a **Skill**. A label only — it never establishes that two **Skills** or **Skill Revisions** are the same.
_Avoid_: identity

**Library**:
The canonical local collection of managed **Skill Revisions** available to be placed into any **Project** or **Agent Host**.
_Avoid_: store, repository

**Agent Host**:
An application or harness that discovers and loads **Skills** from its own locations, globally and within a **Project**.
_Avoid_: agent, tool, IDE (use **Agent Host** for the discovering application)

**Project**:
A codebase or workspace that can receive its own set of **Placements**, distinct from the global set.

**Projection**:
The assignment of **Skill Revisions** to one **Project** for one **Agent Host**. It determines exactly which **Skills** that host sees in that project.
_Avoid_: profile, preset, collection

**Placement**:
The physical presence of one **Skill Revision** in one **Agent Host** location, either globally or for one **Project**.
_Avoid_: install (use **Placement** for the per-host, per-project presence)

**Fork**:
A **Skill Revision** that diverges from another revision of the same-named **Skill** through deliberate local change.

**Managed**:
Created or recorded by this manager, and therefore known to this manager's records. Applies to **Placements** and **Skill Revisions** alike.

**Unmanaged**:
Pre-existing on the machine and not recorded by this manager. An **Unmanaged** presence is never silently altered or removed.

**Snapshot**:
A preserved, immutable capture of one **Skill Revision** at a point in time, kept as the reference for comparison and restoration.

**Receipt**:
The record that this manager created or changed specific **Placements**, including their state before and after the change, so the change can be undone safely.

**Provenance**:
The recorded origin of a **Skill Revision** — where it came from and the reference it was captured at — kept distinct from the revision's content and **Name**.
