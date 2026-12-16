---
status: completed
date: 2026-12-16
---

# Import classification verification re-audit

> **Overall result: SOUND within audited scope and evidence**
> Findings: 0 critical · 0 high · 0 medium · 4 low · 1 info

Original audit: [import-classification-state-machine-audit-2026-12-16.md](./import-classification-state-machine-audit-2026-12-16.md) — overall CONDITIONAL, findings SM-001–SM-010. This re-audit reuses those IDs for closure checks and records residuals as R-001–R-005.

## Audit scope and method

- Machine(s) audited: first-run import classification (`src/core/import-plan.ts`) — enum/status-driven read-only classifier producing `adopt | already-managed | conflict` per name. Same unit and boundary as the original audit.
- Audit unit: import classification (verification re-audit at commit `9d5dcad`).
- Boundary — included: `src/core/import-plan.ts`, `src/cli/commands/import.ts`, `src/cli/format.ts` (import formatter), lock readers consumed for provenance (`src/core/locks.ts:164-178`), Library scan input (`src/core/scan.ts`), journal reads used for managed hashes (`src/state/journal.ts`).
- Boundary — excluded: guarded update, install/delegated import, placement lifecycle, doctor/search consumers of `scanHostPlacements` — cross-machine references only.
- External dependencies: read-only host roots, Library folder, lock files, journal data dir.
- Source-of-truth hierarchy used: `docs/specs/skills-manager-v1.md` (preview-first scenario `:88-95`, FR-003 `:157-159`, FR-005 `:163-168`, FR-006 `:169-171`, FR-009 `:177-179`, FR-017 `:199-201`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **126 tests, 126 pass, 0 fail**, duration_ms 6739.879; `npm run typecheck` → exit 0; `npm run lint` → exit 0; `git status --short` → clean at `9d5dcad`.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/audits/`. Not searched: `node_modules/`, `dist*`, third-party internals.

## Closure of original findings (SM-001–SM-010)

| ID     | Original severity | Status     | Evidence                                                                                                                                                                         |
| ------ | ----------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | medium            | **Closed** | CLI passes journal-derived `managedHashes` (`src/cli/commands/import.ts:80-99`); `already-managed` reachable; test `test/cli/import.test.ts:129-153`. Residual R-002.            |
| SM-002 | low               | **Closed** | Any null-hash location now conflicts (`src/core/import-plan.ts:286-305`), `hash` null on conflict (`:322-325`); test `test/core/import-plan.test.ts:192-209`.                    |
| SM-003 | info              | **Closed** | Dedupe keys on `targetPath ?? path` (`src/core/import-plan.ts:262-272`); test `test/core/import-plan.test.ts:307-333`. Residual R-001.                                           |
| SM-004 | medium            | **Closed** | Project lock read with `--project`, merged ahead of global entries (`src/cli/commands/import.ts:60-71`); test `test/cli/import.test.ts:155-207`.                                 |
| SM-005 | medium            | **Closed** | Revision-aware `lockForRevision`/`provenanceFor` (`src/core/import-plan.ts:179-223`); conflict/multi-hash manual; tests `test/core/import-plan.test.ts:245-305`. Residual R-003. |
| SM-006 | medium            | **Closed** | Human preview prints per-location path, facet, and hash for conflict/multi-location items (`src/cli/format.ts:51-58`, `:76-94`); test `test/cli/import.test.ts:209-230`.         |
| SM-007 | low               | **Closed** | Conflict reasons combined (`src/core/import-plan.ts:293-305`); test `test/core/import-plan.test.ts:211-243`.                                                                     |
| SM-008 | low               | **Closed** | Only `ENOENT`/`ENOTDIR`/`ELOOP` become `brokenLink`; others throw with cause (`src/core/import-plan.ts:101-110`); existing broken-link test still passes. Residual R-004.        |
| SM-009 | low               | **Closed** | Provenance carries `sourceUrl`, `ref`, `skillPath`, `via`, `version` (`src/core/import-plan.ts:34-46`, `:210-221`); tests unit `:267-275`, CLI `:197-203`.                       |
| SM-010 | medium            | **Closed** | 7 new tests (4 unit + 3 CLI); suite 126/126. Residual R-005.                                                                                                                     |

10 closed · 0 partially closed · 0 open.

## Layer verdicts

| Layer             | Verdict  | Basis                                                          |
| ----------------- | -------- | -------------------------------------------------------------- |
| Structural        | **PASS** | Only R-001 (info); no reachability/completeness defects remain |
| Semantic / safety | **PASS** | R-002, R-003, R-004 are low-grade only                         |
| Verification      | **PASS** | R-005 is low-grade; all closed findings have direct tests      |

Timer/callback check: N/A — no timers/callbacks in this read-only machine.

## Reconstructed state machine

### Import classification (post-fix)

```mermaid
stateDiagram-v2
    [*] --> Discovered: scanHostPlacements / libraryEntries
    Discovered --> BrokenLink: symlink stat ENOENT/ENOTDIR/ELOOP
    Discovered --> Linked: symlink dir / hashTree + targetPath realpath
    Discovered --> Folder: real dir / hashTree
    Discovered --> Skipped: non-directory entry
    Discovered --> Rejected: non-link stat error propagates
    BrokenLink --> Grouped
    Linked --> Grouped
    Folder --> Grouped
    Grouped --> Conflict: >1 hash / broken link / null hash / type clash
    Grouped --> AlreadyManaged: single hash in managedHashes
    Grouped --> Adopt: otherwise
    Conflict --> [*]: read-only preview with reasons + per-location detail
    AlreadyManaged --> [*]: read-only preview
    Adopt --> [*]: read-only preview
```

Key transitions (updated evidence):

- Managed state input: CLI reads journal entries `install|delegated-import|update|fork-adopt` and passes the hash set (`src/cli/commands/import.ts:80-99`); classification `src/core/import-plan.ts:306-308`.
- Provenance: lock attribution only for a single agreed hash; `computed-hash` must match the hash exactly; `github-tree-sha` is name-matched only when no comparable entry exists; conflicts/multi-hash get `manual: true` (`src/core/import-plan.ts:179-223`, `:289`).
- Conflict classification: `hashes.length > 1 || hasBroken || hasNullHash`, with combined reasons (`src/core/import-plan.ts:293-305`).
- Dedupe: physical `targetPath ?? path`, Library facet preferred (`src/core/import-plan.ts:262-272`).
- Scan rejection: non-benign symlink stat errors throw (`src/core/import-plan.ts:101-110`).
- Output formatter: per-location detail for conflicts / multi-location / multi-hash (`src/cli/format.ts:76-94`).

## Findings

### Structural findings

#### R-001: Symlinked Library root can still defeat physical dedupe

- Severity: info
- Confidence: confirmed by code inspection; edge case inferred
- Evidence: `src/core/import-plan.ts:264` uses `location.targetPath ?? location.path`; linked targetPath is `realpath` (`:134`), while Library entries keep the non-canonical `entry.path` (`:244-251`; `src/core/scan.ts:66-68` sets `path: join(libraryRoot, name)`). If `--library` itself is under a symlinked path, the Library key and a link's resolved target can differ despite the same physical folder.
- Affected: location dedupe for Library facet vs linked placement.
- Impact: duplicate location rows may remain in that edge case; classification (same hash) still converges.
- Recommendation: canonicalize Library entry paths (`realpath`) or key Library entries by realpath before dedupe.

### Semantic / safety findings

#### R-002: Managed-hash set comes only from the journal, not receipts or unused state file

- Severity: low
- Confidence: confirmed
- Evidence: `src/cli/commands/import.ts:80-93` scans only journal entry types `install`, `delegated-import`, `update`, `fork-adopt`; `StatePaths.statePath` (`src/state/paths.ts:49,58`) has no reader in `src/`, and placement receipts under `receiptsDir` are not consulted for hashes.
- Affected: `managedHashes → already-managed` classification.
- Impact: a revision recorded only in placement receipts or legacy state still previews as `adopt`; common install/delegated/update/fork paths are covered.
- Recommendation: document journal as the managed-hash source or also fold receipt-owned hashes into `managedHashes`.

#### R-003: Conflict caused only by a broken/null location alongside one valid hash still gets lock attribution

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/import-plan.ts:289` computes provenance from `hashes` before action is decided (`:291-317`); `provenanceFor` checks only `hashes.length !== 1` (`:206`). One valid hash plus a broken link or null-hash placement → `hashes.length === 1`, so the item is `conflict` but still receives a lock provenance if that hash matches.
- Affected: provenance on broken-link / null-hash conflicts.
- Impact: display says `locked` on a conflict item even though another location is broken/unresolved; the attributed lock does match the one valid revision.
- Recommendation: decide action before provenance and force `manual: true` for any conflict item, or explicitly document the single-revision conflict provenance.

#### R-004: Entry and root stat errors are still silently swallowed

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/import-plan.ts:94` — `lstat(childPath).catch(() => undefined)` skips any error; `:78-83` — `pathExistsAsDirectory` returns `false` on any `stat` error, treating permission/IO failures as an absent root.
- Affected: `Discovered → Skipped` and empty discovery.
- Impact: unreadable host entries/roots vanish silently from the preview (fail-open at discovery level); SM-008 fixed only symlink-target stat classification.
- Recommendation: propagate non-`ENOENT` errors from root/entry stat, or collect and surface scan warnings.

### Verification findings

#### R-005: Existing CLI import tests are not hermetic now that CLI reads the real journal

- Severity: low
- Confidence: confirmed by test/code inspection
- Evidence: `test/cli/import.test.ts:61-78` and `:85-123` invoke the CLI via bare `execFileAsync` without `PRISMCTL_HOME`, while `src/cli/commands/import.ts:80-81` reads `readJournalEntries(getPaths())` from the resolved data directory. New tests (`:129+`) use `runCli` with an isolated `PRISMCTL_HOME`.
- Affected: determinism of the two pre-existing CLI import tests.
- Impact: those tests can consult the developer's real journal; non-hermetic and potentially environment-dependent (hash collision extremely unlikely, but isolation is missing).
- Recommendation: route those two tests through the env-isolated `runCli` helper.

## Cross-machine interactions

- Journal bus: `install`/`delegated-import`/`update`/`fork-adopt` entries now feed import's managed-hash set, in addition to being base sources for guarded update (`src/core/update.ts:161-163`).
- Lock readers: CLI import is now the sole consumer of both `readGlobalSkillLock` and `readProjectSkillsLock`; `findLockEntry` remains unused in `src/` (`provenanceFor` implements revision-aware lookup itself).
- Scan/doctor/search: `scanHostPlacements` remains shared with doctor (`src/core/doctor.ts:206-214`) and search CLI; import-only behavior (null-hash conflict, symlink error propagation) now differs slightly from doctor's consumption of the same discovery output.

## Coverage and limitations

- Not verifiable: non-`ENOENT` symlink stat error propagation (SM-008) and R-004 permission/IO paths have no runtime test — code-inspected only; Windows/junction behavior probed only via the existing broken-link test.
- Inferred intent: `github-tree-sha` name-only attribution for single-revision items (documented in `lockForRevision`) is a deliberate limitation from the lock algorithm mismatch; project lock precedence over global is inferred from specificity.
- Commands not run: none required beyond `npm test`, `npm run typecheck`, `npm run lint` (all run and cited above).
- Audit date: 2026-12-16; tree clean at `9d5dcad`.
