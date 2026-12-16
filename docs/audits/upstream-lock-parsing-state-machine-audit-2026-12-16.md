---
status: completed
date: 2026-12-16
---

# Upstream lock parsing state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 4 medium · 3 low · 1 info

## Audit scope and method

- Machine(s) audited: upstream lock parsing — read/parse lifecycle from file/object input to `ParsedLock` (`src/core/locks.ts`). Form: enum/flag-cluster parser state (input shape → `ParsedLock` with `FolderHashKind` `computed-hash | github-tree-sha`, optional entry fields, `version`, filtered `lastSelectedAgents`). No explicit FSM library.
- Audit unit: upstream lock parsing standalone (user-selected from the Step 0 candidate inventory).
- Boundary — included: `src/core/locks.ts` (`parseGlobalSkillLock`, `parseProjectSkillsLock`, `readGlobalSkillLock`, `readProjectSkillsLock`, `findLockEntry`, entry/root parsing), documented lock shapes in `docs/research/host-adapters.md:213-233`, spec FR-016/FR-017, and lock consumers in `src/cli/commands/import.ts:57-77` and `src/core/import-plan.ts:190-220`.
- Boundary — excluded: import classification logic as its own machine, placement/guarded-update/install machines, scanner, manifest, receipts, doctor.
- External dependencies: lock JSON files on disk (`~/.agents/.skill-lock.json`, project `skills-lock.json`); no timers or callbacks.
- Source-of-truth hierarchy used: `docs/specs/skills-manager-v1.md` FR-016/FR-017 (`:196-201`), assumption on lock formats (`:280-281`) and research shapes (`docs/research/host-adapters.md:213-233`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **136 tests, 136 pass, 0 fail**, duration_ms 6628.7664. Temporary probe script (created repo root, run, deleted):
  - A: `parseGlobalSkillLock({version:3})` → `{version:3, entries:[], lastSelectedAgents:[]}` (no error).
  - B: global parser on `{version:2, skills:{a:{computedHash:"a"*64}}}` → entry `{name:"a"}`, hash silently absent.
  - C: project parser on `{version:3, skills:{a:{skillFolderHash:"tree-sha",source:"x"}}}` → `{name:"a", source:"x"}`, hash silently absent.
  - D: project entry without hash → `{name:"a", source:"x", commit:"c"}`, accepted.
  - E: `lastSelectedAgents:[1,"claude",null]` → `["claude"]`, invalid values silently dropped.
  - F: `version:"2"` → `version:null`, accepted.
  - G: researched fields `subagents`/`eveHash` are absent from parsed entry.
  - H: `{version:3, dismissed:[]}` (missing `skills`) → throws `lock entry 'dismissed' must be an object`.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/research/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.
- Passes credited: researched v2/v3 happy paths and hash-kind tagging are covered by tests (`test/core/locks.test.ts:13-61`); missing lock file returns null; other read errors propagate; bad JSON and parse errors are wrapped with file path and `cause` (`locks.ts:132-162`); entry ordering is deterministic (`:114`); global/project parser functions tag the correct `FolderHashKind` when the expected hash field is present; no timers/callbacks.

## Reconstructed state machine

### Upstream lock parsing

```mermaid
stateDiagram-v2
    [*] --> Unread: readLockFile(path)
    Unread --> Absent: ENOENT / return null
    Unread --> Rejected: other read error / throw
    Unread --> JSONParsed: read text + JSON.parse succeeds
    Unread --> Rejected: invalid JSON / throw with cause
    JSONParsed --> Rejected: root is not a JSON object
    JSONParsed --> RootParsed: record / read version, select entry source
    RootParsed --> EntriesParsed: skills is record
    RootParsed --> EntriesParsed: skills missing/non-record → fallback to root map (SM-001)
    EntriesParsed --> Rejected: entry not object or known field non-string
    EntriesParsed --> ParsedLock: entries sorted; lastSelectedAgents filtered; version number or null
    EntriesParsed --> ParsedLock: hash field of parser kind present or absent (SM-004)
    Absent --> [*]
    Rejected --> [*]
    ParsedLock --> [*]
```

| #   | State           | Event                                | Guard                                      | Action / side effects                                                                                      | Next state (or rejection) | Evidence                             | Certainty          |
| --- | --------------- | ------------------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------ | ------------------ |
| 1   | `[*]`           | `readLockFile(path)`                 | —                                          | Read UTF-8 file; caller selected global/project parser                                                     | `Unread`                  | `locks.ts:132-166`                   | confirmed          |
| 2   | `Unread`        | read file                            | `ENOENT`                                   | return `null`                                                                                              | `Absent`                  | `:140-147`                           | confirmed          |
| 3   | `Unread`        | read file                            | other read error                           | propagate                                                                                                  | `Rejected`                | `:148`                               | confirmed          |
| 4   | `Unread`        | read text                            | readable                                   | `JSON.parse`                                                                                               | `JSONParsed`              | `:150-155`                           | confirmed          |
| 5   | `Unread`        | `JSON.parse` fails                   | —                                          | throw `lock file is not valid JSON` with `cause`                                                           | `Rejected`                | `:153-155`                           | confirmed          |
| 6   | `JSONParsed`    | root validation                      | not a record                               | throw `lock file must contain a JSON object`                                                               | `Rejected`                | `:104-106`                           | confirmed          |
| 7   | `JSONParsed`    | root validation                      | record                                     | `version` = number or `null`; inspect `skills`                                                             | `RootParsed`              | `:103-110`                           | confirmed          |
| 8   | `RootParsed`    | choose entry map                     | `skills` is record                         | iterate `Object.entries(skills)` skipping `version`/`lastSelectedAgents`                                   | `EntriesParsed`           | `:109-114`                           | confirmed          |
| 9   | `RootParsed`    | choose entry map                     | `skills` missing/non-record                | fallback `skills = input` (root object as entry map)                                                       | `EntriesParsed`           | `:110`                               | confirmed (SM-001) |
| 10  | `EntriesParsed` | `parseEntry`                         | entry not object or known field non-string | throw field/entry error                                                                                    | `Rejected`                | `:45-68`, `:91-95`                   | confirmed          |
| 11  | `EntriesParsed` | `parseEntry`                         | hash field for parser kind present         | set `folderHash` + `folderHashKind`                                                                        | `ParsedLock`              | `:70-99`, `:123-130`                 | confirmed          |
| 12  | `EntriesParsed` | `parseEntry`                         | hash field absent or empty                 | entry accepted with `folderHash` undefined/empty                                                           | `ParsedLock`              | `:95-99`; probes B/C/D               | confirmed (SM-004) |
| 13  | `EntriesParsed` | finish parse                         | —                                          | sort entries; filter `lastSelectedAgents` to strings only; return `{version, entries, lastSelectedAgents}` | `ParsedLock`              | `:114-119`; probe E                  | confirmed          |
| 14  | `ParsedLock`    | version any number/absent/non-number | —                                          | no version check; `version` kept as number or null                                                         | `ParsedLock` (defect)     | `:107-108`, `:123-130`; probes B/C/F | confirmed (SM-003) |
| 15  | `ParsedLock`    | `findLockEntry(lock, name)`          | first exact name match                     | return entry or undefined                                                                                  | `ParsedLock`/lookup       | `:174-178`                           | confirmed          |

State×event completeness: all read/JSON/entry-shape errors either reject or propagate; however malformed schema shapes can reach `ParsedLock` with empty entries or missing hash identity (SM-001, SM-003, SM-004). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict  | Basis                                     |
| ----------------- | -------- | ----------------------------------------- |
| Structural        | **FAIL** | SM-001 medium, SM-002 info                |
| Semantic / safety | **FAIL** | SM-003, SM-004 medium; SM-005, SM-006 low |
| Verification      | **FAIL** | SM-007 medium, SM-008 low                 |

## Findings

### Structural findings

#### SM-001: Missing or non-object `skills` falls back to treating the root object as a skill map

- Severity: medium
- Confidence: confirmed (probes A/H)
- Evidence: `src/core/locks.ts:103-113` — `const skills = isRecord(skillsRaw) ? skillsRaw : input;`; on fallback it filters only `version` and `lastSelectedAgents`, then parses every other top-level key as an entry. Probe A: `{version:3}` → accepted as valid empty lock (`entries: []`) with no error. Probe H: `{version:3, dismissed: []}` → `lock entry 'dismissed' must be an object` (metadata key treated as an entry).
- Affected: `RootParsed → EntriesParsed` (row 9); malformed/truncated lock files, lock files with extra top-level metadata.
- Impact: a malformed lock can silently yield zero entries (no provenance, no warning) or an unrelated, misleading parse error naming a metadata key; the fallback's intended legacy flat-lock shape is not documented or validated.
- Recommendation: require a `skills` record for v2/v3 locks (or explicitly support a validated flat legacy shape); reject missing/non-record `skills` with a clear shape error; add tests.

#### SM-002: `findLockEntry` is not used by production code

- Severity: info
- Confidence: confirmed
- Evidence: `src/core/locks.ts:174-178` defines `findLockEntry`; grep over `src/` finds only the definition (import classification uses its own revision-aware lookup at `src/core/import-plan.ts:190-210`). Tests import it (`test/core/locks.test.ts:7`).
- Affected: lock helper surface.
- Impact: maintenance/duplication risk; production matching semantics live elsewhere and can drift from this helper.
- Recommendation: either use the shared helper where name matching is sufficient or mark it test-only/remove it and keep one lookup path.

### Semantic / safety findings

#### SM-003: Lock schema version is not validated and parser kind is chosen by entry point, not file version

- Severity: medium
- Confidence: confirmed (probes B/C/F)
- Evidence: `src/core/locks.ts:103-108` accepts any number or non-number as `version` (non-number becomes `null`); `:123-130` fixes `github-tree-sha` for `parseGlobalSkillLock` and `computed-hash` for `parseProjectSkillsLock` without checking the parsed version. Probes B/C: a v2 project shape passed to the global parser loses `computedHash`; a v3 global shape passed to the project parser loses `skillFolderHash`; both return entries with no hash. Probe F: `version:"2"` returns `version:null`. Research documents global v3 `skillFolderHash` and project v2 `computedHash` (`docs/research/host-adapters.md:215-229`); spec says formats remain as researched (`docs/specs/skills-manager-v1.md:280-281`).
- Affected: `JSONParsed → RootParsed → ParsedLock` (rows 7, 11, 14); lock readers and import provenance.
- Impact: a lock schema bump or misrouted file silently parses into entries missing the expected hash kind instead of rejecting; provenance/pin identity is lost with no warning.
- Recommendation: validate expected versions (global 3, project 2) and reject/flag unsupported versions or mismatched hash fields; consider dispatching on `version` with explicit schema support; add version-mismatch tests.

#### SM-004: Entries missing the required hash field are accepted as valid lock entries

- Severity: medium
- Confidence: confirmed (probe D)
- Evidence: `src/core/locks.ts:95-99` uses `optionalString(raw, hashField)` and only sets `folderHash`/`folderHashKind` when present; `:66-100` does not require `computedHash` or `skillFolderHash`, and empty strings are accepted. Probe D: project entry `{source:"x", commit:"c"}` parses successfully with no `folderHash`/`folderHashKind`. Research lists `computedHash` and `skillFolderHash` as entry fields without `?` (`docs/research/host-adapters.md:219-229`).
- Affected: `EntriesParsed → ParsedLock` (row 12); entries flow into import `lockForRevision` (`src/core/import-plan.ts:190-210`), where entries lacking `folderHashKind` can fall into name-only fallback candidates.
- Impact: incomplete/corrupt lock entries look valid; consumers may fall back to unverified name attribution or manual provenance while believing the lock supplied identity.
- Recommendation: require a non-empty hash field of the expected kind for each entry (or explicitly model an entry-without-hash rejection/state); validate hash formatting where appropriate; add tests for missing/empty hashes.

#### SM-005: Documented lock fields `subagents` and `eveHash` are dropped during parsing

- Severity: low
- Confidence: confirmed (probe G)
- Evidence: research project-lock entry fields include `subagents?` and `eveHash?` (`docs/research/host-adapters.md:219-221`); `UpstreamLockEntry` (`src/core/locks.ts:17-37`) and the `fields` list (`:72-90`) do not include either. Probe G shows both absent from the parsed entry.
- Affected: `parseEntry` projection (row 11) and provenance model.
- Impact: lock provenance loses researched fields; no current consumer uses them, but future provenance/reporting would need to re-read raw locks.
- Recommendation: add optional fields to `UpstreamLockEntry`/`parseEntry` once their shape is verified (or explicitly document the deliberate omission).

#### SM-006: Non-string `lastSelectedAgents` values are silently filtered instead of reported

- Severity: low
- Confidence: confirmed (probe E)
- Evidence: `src/core/locks.ts:115-118` filters `agentsRaw` to strings and ignores invalid values; probe E `[1,"claude",null]` → `["claude"]`.
- Affected: root parse completion (row 13).
- Impact: malformed lock content is accepted partially, hiding corruption in a field the parser otherwise validates strictly (consistent error handling would reject or report it).
- Recommendation: reject non-string array elements or surface a parse diagnostic; add a test.

### Verification findings

#### SM-007: Parser rejection and schema edge paths are untested

- Severity: medium
- Confidence: confirmed (test inventory vs transition table)
- Evidence: `test/core/locks.test.ts:13-76` has 3 tests: global v3 happy path, project v2 happy path, global missing-file and bad-JSON. No tests cover non-object root, missing/non-record `skills`, entry not object, non-string field error, version mismatch/non-number, missing/empty hash, `readProjectSkillsLock`, or non-string `lastSelectedAgents`. Suite result: `npm test` → 136 pass, 0 fail.
- Affected: verification of rows 5–14 and finding paths SM-001/003/004/006.
- Impact: green suite does not exercise the parser states where medium findings live; regressions in schema rejection and hash-kind handling would be invisible.
- Recommendation: add lock parser tests for malformed root/`skills`, entry shape/field errors, missing/mismatched versions, missing/empty hash fields, project-lock reader, and `lastSelectedAgents` validation.

#### SM-008: Field-type errors do not name the offending lock entry

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/locks.ts:49-59` throws `lock entry field '${field}' must be a string` without the entry name; `parseEntry` has `name` but does not include it in that path; `readLockFile` wraps only with the file path (`:156-161`).
- Affected: `Rejected` parse outcome for field validation (row 10); operator diagnostics/forensics.
- Impact: with a 75-entry global lock, the error identifies the file and field but not which entry is malformed; manual inspection cost.
- Recommendation: include the entry name in field errors (e.g. `lock entry '${name}' field '${field}' must be a string`) and test it.

## Cross-machine interactions

- Consumers: CLI import reads global lock `join(homeDir, ".agents", ".skill-lock.json")` and optional project `join(project, "skills-lock.json")`, concatenating project entries ahead of global (`src/cli/commands/import.ts:57-77`, `:109-113`). `findLockEntry` has no production caller; import classification performs revision-aware matching itself (`src/core/import-plan.ts:190-220`).
- Provenance impact: parser omissions/malformed accepted entries flow into `buildImportPlan` lock entries; missing `folderHash`/`folderHashKind` entries can be treated as name-only/no-kind candidates by `lockForRevision` (`import-plan.ts:190-210`), linking SM-004 to import provenance behavior.
- Spec edge: FR-016/FR-017 require reuse of upstream lock files without duplicating pins (`docs/specs/skills-manager-v1.md:196-201`); research records `skillFolderHash` as GitHub tree SHA vs project `computedHash` as SHA-256 (`docs/research/host-adapters.md:215-229`, `:371-385`). No lock write path exists here (read-only reuse).
- Other lock consumers: none found in `src/` beyond import CLI; doctor/search/placement do not read locks.

## Coverage and limitations

- Not verifiable: behavior against real upstream lock files on the reference machine; probes used synthetic inputs only. `readProjectSkillsLock` error/ENOENT paths were not runtime-probed beyond shared `readLockFile` logic.
- Inferred intent: exact version rejection policy and requirement that `computedHash`/`skillFolderHash` be mandatory are inferred from researched shapes and spec assumption; the purpose of the root-as-skills fallback is undocumented in code.
- Commands not run: typecheck/lint/format (not needed for lock parser claims; `npm test` run and cited). Temporary probe script was created, run, and deleted; the audit run was against the working tree with the security-scan-gate changes from the previous turn staged and untouched (committed afterward as `dbf48bf`).
- Audit date: 2026-12-16
