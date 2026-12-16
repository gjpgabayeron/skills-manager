---
status: completed
date: 2026-12-16
---

# Upstream lock parsing verification re-audit

> **Overall result: SOUND within audited scope and evidence** (original audit: CONDITIONAL)
> Prior findings: 8 closed · 0 partially closed · 0 open
> New residuals: 0 critical · 0 high · 0 medium · 2 low · 1 info

This is a scoped verification re-audit of the original audit's findings; it is not a fresh full audit. It covers the same machine — upstream lock parsing (`src/core/locks.ts`) — evaluated against remediation commit `856fef4` (`fix(locks): validate lock schemas and preserve researched fields`), working tree at HEAD `2ecf960` with staged uncommitted security-scan residual changes that do not touch `src/core/locks.ts` or its tests. The original report is [upstream-lock-parsing-state-machine-audit-2026-12-16.md](./upstream-lock-parsing-state-machine-audit-2026-12-16.md); its finding IDs (SM-001…SM-008) are reused here.

## Audit scope and method

- Machine(s) audited: upstream lock parsing — read/parse lifecycle from file/object input to `ParsedLock` (`src/core/locks.ts`). Form: enum/parser state machine with `FolderHashKind` (`computed-hash | github-tree-sha`). No explicit FSM library.
- Audit unit: upstream lock parsing (same unit as the original audit).
- Boundary — included: `src/core/locks.ts` (`parseGlobalSkillLock`, `parseProjectSkillsLock`, `readGlobalSkillLock`, `readProjectSkillsLock`, entry/root parsing), lock consumers `src/cli/commands/import.ts:62-76` and `src/core/import-plan.ts:190-233`, research shapes `docs/research/host-adapters.md:213-233`, spec FR-016/FR-017.
- Boundary — excluded: import classification as its own machine, placement/update/install/scanner/manifest/receipts/doctor.
- External dependencies: lock JSON files on disk (`~/.agents/.skill-lock.json`, project `skills-lock.json`); no timers or callbacks.
- Source-of-truth hierarchy used: spec FR-016/FR-017 (`docs/specs/skills-manager-v1.md:196-201`) + research lock shapes (`docs/research/host-adapters.md:213-233`) > tests > code patterns (_inferred_).
- Evidence commands run: `npm test` → exit 0, **144 tests, 144 pass, 0 fail**, duration_ms 8530.2225. `npm run typecheck` and `npm run lint` were not re-run for this re-audit.
- Searched: `src/`, `test/`, `docs/specs/`, `docs/research/`, `docs/audits/`.
- Not searched: `node_modules/`, `dist/`, `dist-test/` internals.

Passes credited: strict schema validation with entry-specific errors; deterministic sorted entries; missing lock file returns `null`; bad JSON/parse failures wrapped with file path and `cause`; single shared parser root for global/project; no `findLockEntry` duplicate helper remains in production or tests; project and global lock readers both callable and tested.

## Reconstructed state machine

### Upstream lock parsing (post-fix)

```mermaid
stateDiagram-v2
    [*] --> Unread: readLockFile(path)
    Unread --> Absent: ENOENT / return null
    Unread --> Rejected: other read error / throw
    Unread --> JSONParsed: read text + JSON.parse succeeds
    Unread --> Rejected: invalid JSON / throw with cause + path
    JSONParsed --> Rejected: root not an object
    JSONParsed --> VersionChecked: record / read version
    VersionChecked --> Rejected: version missing/non-integer/mismatch expected
    VersionChecked --> SkillsChecked: version matches parser kind
    SkillsChecked --> Rejected: skills missing/non-object
    SkillsChecked --> EntriesParsed: skills record
    EntriesParsed --> Rejected: entry not object / known field non-string / hash missing or empty
    EntriesParsed --> AgentsChecked: entries sorted
    AgentsChecked --> Rejected: lastSelectedAgents present and not array of strings
    AgentsChecked --> ParsedLock: version, entries, lastSelectedAgents returned
    Absent --> [*]
    Rejected --> [*]
    ParsedLock --> [*]
```

| #   | State                             | Event                                    | Guard                                              | Action / side effects                                                                     | Next state (or rejection)       | Evidence                    | Certainty |
| --- | --------------------------------- | ---------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------- | --------------------------- | --------- |
| 1   | `[*]`                             | `readLockFile(path, parse)`              | —                                                  | read UTF-8 file                                                                           | `Unread`                        | `src/core/locks.ts:167-173` | confirmed |
| 2   | `Unread`                          | read file                                | `ENOENT`                                           | return `null`                                                                             | `Absent`                        | `:174-181`                  | confirmed |
| 3   | `Unread`                          | read file                                | other read error                                   | propagate                                                                                 | `Rejected`                      | `:183`                      | confirmed |
| 4   | `Unread`                          | read text                                | readable                                           | `JSON.parse`                                                                              | `JSONParsed`                    | `:185-187`                  | confirmed |
| 5   | `Unread`                          | JSON parse fails                         | —                                                  | throw `lock file is not valid JSON: <path>` with cause                                    | `Rejected`                      | `:188-190`                  | confirmed |
| 6   | `JSONParsed`                      | root validation                          | not a record                                       | throw `lock file must contain a JSON object`                                              | `Rejected`                      | `:120-122`                  | confirmed |
| 7   | `JSONParsed`                      | read version                             | integer and equals expected (global 3 / project 2) | continue                                                                                  | `VersionChecked`                | `:123-133`, `:158-165`      | confirmed |
| 8   | `VersionChecked`                  | version missing / non-integer / mismatch | —                                                  | throw version error                                                                       | `Rejected`                      | `:124-132`                  | confirmed |
| 9   | `VersionChecked`                  | skills validation                        | `skills` is record                                 | map entries through `parseEntry`                                                          | `SkillsChecked → EntriesParsed` | `:134-140`                  | confirmed |
| 10  | `SkillsChecked`                   | skills validation                        | missing/non-record                                 | throw `lock file 'skills' must be an object`                                              | `Rejected`                      | `:134-137`                  | confirmed |
| 11  | `EntriesParsed`                   | `parseEntry`                             | entry not object                                   | throw `lock entry '<name>' must be an object`                                             | `Rejected`                      | `:72-74`                    | confirmed |
| 12  | `EntriesParsed`                   | `parseEntry`                             | known field non-string                             | throw `lock entry '<name>' field '<field>' must be a string`                              | `Rejected`                      | `:52-65`, `:98-101`         | confirmed |
| 13  | `EntriesParsed`                   | `parseEntry`                             | hash field present non-empty (trim check)          | set `folderHash` + `folderHashKind`; preserve optional fields incl. `subagents`/`eveHash` | `EntriesParsed`                 | `:75-112`                   | confirmed |
| 14  | `EntriesParsed`                   | `parseEntry`                             | hash field missing/empty/whitespace                | throw `lock entry '<name>' is missing required non-empty '<hashField>'`                   | `Rejected`                      | `:104-109`                  | confirmed |
| 15  | `EntriesParsed`                   | entries mapped                           | —                                                  | sort entries by name                                                                      | `AgentsChecked`                 | `:138-140`                  | confirmed |
| 16  | `AgentsChecked`                   | `lastSelectedAgents` validation          | absent                                             | empty array                                                                               | `ParsedLock`                    | `:141-143`, `:154`          | confirmed |
| 17  | `AgentsChecked`                   | `lastSelectedAgents` validation          | present and array of strings                       | copy array                                                                                | `ParsedLock`                    | `:144-153`                  | confirmed |
| 18  | `AgentsChecked`                   | `lastSelectedAgents` validation          | present and not array of strings                   | throw `lock file 'lastSelectedAgents' must be an array of strings`                        | `Rejected`                      | `:145-151`                  | confirmed |
| 19  | any parse error in `readLockFile` | parse throws                             | —                                                  | wrap as `<path>: <message>` with cause                                                    | `Rejected`                      | `:191-196`                  | confirmed |
| 20  | `ParsedLock`                      | consumer                                 | —                                                  | entries flow to import provenance (`import.ts:62-76`, `import-plan.ts:190-233`)           | terminal output                 | `import.ts:62-76`           | confirmed |

State×event completeness: every malformed-shape path rejects with a specific error or propagates read failures; the only non-rejecting pass-through is the deliberate untyped `subagents` field (R-002). Timer/callback check: N/A — no timers or callbacks.

## Layer verdicts

| Layer             | Verdict | Basis                                               |
| ----------------- | ------- | --------------------------------------------------- |
| Structural        | PASS    | SM-001, SM-002 closed; no structural residuals      |
| Semantic / safety | PASS    | SM-003–SM-006, SM-008 closed; R-001 low, R-002 info |
| Verification      | PASS    | SM-007 closed; R-003 low only                       |

## Closure of original findings

| ID     | Was    | Now    | Evidence                                                                                                                                                       |
| ------ | ------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SM-001 | medium | Closed | `src/core/locks.ts:134-137` requires `skills` object; test `test/core/locks.test.ts:85-99`.                                                                    |
| SM-002 | info   | Closed | `findLockEntry` removed (`locks.ts` ends at :207; grep `src/` finds only parser/read exports); tests import list (`locks.test.ts:6-11`) no longer includes it. |
| SM-003 | medium | Closed | `locks.ts:123-133` integer + exact expected version; parsers fix 3 / 2 at `:158-165`; tests `:101-126`.                                                        |
| SM-004 | medium | Closed | `locks.ts:104-109` requires non-empty hash of parser kind; tests `:128-153`.                                                                                   |
| SM-005 | low    | Closed | `subagents` preserved at `:37-39`, `:102-103`; `eveHash` at `:39`, `:96`; test `:190-204`.                                                                     |
| SM-006 | low    | Closed | `locks.ts:141-153` rejects non-string array; test `:176-188`.                                                                                                  |
| SM-007 | medium | Closed | tests expanded 3 → 10 (`locks.test.ts:13-219`) covering root/skills, version, hash, entry errors, reader paths, agents, researched fields.                     |
| SM-008 | low    | Closed | field errors include entry name (`locks.ts:52-65`); test `:155-174`.                                                                                           |

## Findings

### Structural findings

None.

### Semantic / safety findings

#### R-001: Hash values are validated as non-empty strings, not by format

- Severity: low
- Confidence: confirmed
- Evidence: `src/core/locks.ts:104-111` accepts any non-whitespace string for `computedHash`/`skillFolderHash` (and stores the untrimmed value); research defines `computedHash` as SHA-256 hex (`docs/research/host-adapters.md:219-220`, §3) and `skillFolderHash` as a GitHub tree SHA (`:226-228`).
- Affected: `EntriesParsed → ParsedLock` (row 13); import provenance matching (`src/core/import-plan.ts:196-209`).
- Impact: a malformed `computedHash` fails closed on exact comparison, but an arbitrary `skillFolderHash` still attaches as name-only pin provenance; malformed values are never rejected, so lock corruption is surfaced only at matching time.
- Recommendation: validate expected formats (64-hex for computed-hash; hex tree-SHA shape for github-tree-sha) and reject padded values, or document shape-only validation explicitly.

#### R-002: `subagents` is preserved verbatim without any shape validation

- Severity: info
- Confidence: confirmed
- Evidence: `src/core/locks.ts:37-38` types `subagents?: unknown`; `:102-103` copies any JSON value (`null`, number, string, array, object) unchanged.
- Affected: `parseEntry` projection (row 13).
- Impact: deliberate preservation of an unverified researched field (`:37` comment); no current consumer reads it, but malformed content propagates silently into `ParsedLock`.
- Recommendation: once the researched shape is verified, validate it; if kept untyped, document the deliberate pass-through.

### Verification findings

#### R-003: Read-error wrapping and remaining field projections are untested

- Severity: low
- Confidence: confirmed (test inventory vs code paths)
- Evidence: `src/core/locks.ts:191-196` wraps parse errors as `<path>: <message>` but no test asserts the path prefix for parse failures (tests `locks.test.ts:70-83`, `:206-219` only assert bad JSON and missing file); non-ENOENT read error propagation (`:183`) has no test; global/project happy-path tests assert only a subset of projected fields (no assertions for `skillName`, `via`, `version`, `pluginName`, `sourceBaseUrl`, `wellKnownDigest`, `installMode`).
- Affected: verification of rows 3, 19 and `parseEntry` field projection (row 13).
- Impact: wrapping/formatting regressions and dropped optional fields would pass the suite; recorded behavior relies on inspection only.
- Recommendation: add tests asserting parse errors include the lock file path, a non-ENOENT read error propagates, and one happy path asserting all researched optional fields project.

## Cross-machine interactions

- Import consumers: `src/cli/commands/import.ts:62-76` reads global and optional project locks and concatenates project entries ahead of global; `src/core/import-plan.ts:190-233` performs revision-aware provenance matching (`computed-hash` exact match, `github-tree-sha` name-only pin provenance).
- Provenance boundary: malformed hash formats (R-001) still flow into import lock entries; `computed-hash` mismatches fail closed (`import-plan.ts:201-204`), `github-tree-sha` attribution by name remains.
- No other consumers: grep over `src/` finds no lock-reader use outside import; no lock write path exists (read-only reuse per FR-016/FR-017).

## Coverage and limitations

- Not verifiable: behavior against real upstream lock files on the reference machine — no live fixtures tested; only synthetic inputs and tests.
- Inferred intent: exact hash-format validation policy is inferred from research shapes, not stated as a hard requirement in FR-016/FR-017; `subagents` untyped passthrough is documented in code comment.
- Commands not run: `npm run typecheck`, `npm run lint`, format checks — not re-run for this re-audit (`npm test` ran and is cited).
- Audit date: 2026-12-16
- Working tree note: staged uncommitted security residual changes exist from the previous task; they do not touch `src/core/locks.ts` or its tests, and the lock parser was audited at committed state `856fef4`/HEAD `2ecf960`.
