---
status: completed
date: 2026-12-16
---

# Host root registry and adapters state machine audit

> **Overall result: CONDITIONAL**
> Findings: 0 critical · 0 high · 1 medium · 3 low · 2 info

## Audit scope and method

- Machine(s) audited: host root registry and adapters (`src/hosts/types.ts`, `src/hosts/registry.ts`, `src/hosts/claude.ts`, `src/hosts/codex.ts`, `src/hosts/cursor.ts`, `src/hosts/gemini.ts`, `src/hosts/opencode.ts`) — **not a state machine**. This is static descriptor data plus stateless, deterministic lookup/resolution functions: no mutable or persisted state field, no event dispatch, no transition side effects, no timers, no lifecycle writers. Evidence: `src/hosts/types.ts:8-47` declares only union/interface types; each adapter is a plain object literal with pure path functions and constant fields (`claude.ts:4-24`, `codex.ts:15-40`, `cursor.ts:4-31`, `gemini.ts:4-26`, `opencode.ts:4-28`); `registry.ts:8-14` is a constant array; `getHostAdapter:16-22`, `resolveHostRoots:31-47`, and `hostRootDescriptors:54-92` only compute values from inputs. Form classification: **static descriptor registry / spec-doc-derived data** (no explicit FSM, enum-status lifecycle, persisted lifecycle, flag-cluster, or event-sourced form).
- Audit unit: the named host root registry and its five adapters as one unit (user-selected candidate). The resolution functions are included because they project adapter data into descriptors consumed by discovery, import, doctor, and planning.
- Boundary — included: `src/hosts/types.ts`, `src/hosts/registry.ts`, all five adapter modules, `test/hosts/registry.test.ts`; spec FR-004 (`docs/specs/skills-manager-v1.md:160-162`) and shared-root edge case (`:234-235`); host path/budget research (`docs/research/host-adapters.md:25-133`, `:438-475`); consumers read only as far as needed to evaluate descriptor behaviour and contract gaps (`src/core/plan.ts:157-175`, `src/core/budget.ts:75-101`, `src/core/doctor.ts:164-214`, `src/core/import-plan.ts:94-180,242-286`, `src/core/manifest.ts:30-36,78-81`, `src/cli/context.ts:20-26`, `src/cli/projection.ts:104-141`, `src/cli/format.ts:99-119`).
- Boundary — excluded: placement plan/apply/rollback state machine, library scan/inventory, import classification, doctor drift detection, budget estimator, manifest parser, security scanner, search annotation — referenced only in cross-machine interactions.
- External dependencies: none at runtime (no filesystem access, env lookup, network, timers, or callbacks inside `src/hosts/`). Path strings are derived purely from injected `homeDir`/`projectDir` arguments.
- Source-of-truth hierarchy used: spec FR-004 (`docs/specs/skills-manager-v1.md:160-162`) and repo research report (`docs/research/host-adapters.md:25-133`, `:438-475`) > tests (`test/hosts/registry.test.ts`, indirect consumers) > code comments/patterns (`src/hosts/types.ts:1-6`, `src/hosts/codex.ts:4-8`, _inferred_ where used as intent).
- Evidence commands run: none run by this subagent. The orchestrator ran `npm test` at this exact tree (commit `97ae8e7`, clean) immediately before spawning: exit 0, **162 tests, 162 pass, 0 fail**, duration_ms 6314.3956. No `npm run typecheck`, lint, or build was run (concurrent-run collision on `dist-test`; and not necessary for read-only descriptor evidence).
- Searched: `src/hosts/`, `test/hosts/`, `test/core/` and `test/cli/` references to registry symbols, `src/core/` and `src/cli/` consumers, `docs/specs/skills-manager-v1.md`, `docs/specs/skills-manager-v1-plan.md`, `docs/research/host-adapters.md`, `docs/audits/` (path existence and convention probe).
- Not searched: `node_modules/`, `dist/`, `dist-test/`, generated output, git history beyond the stated commit, external host source repositories (research report treated as the fixed rung-2 record of host facts).

## Reconstructed state machine

### Host root registry and adapters

No lifecycle state machine exists in this candidate. The reconstruction below is the full deterministic resolution/descriptor-enumeration derivation, recorded so that every branch in `src/hosts/registry.ts` is accounted for. "States" in the diagram are computation stages of pure function calls, not persisted or mutable lifecycle states; the transition table is authoritative for reading order.

```mermaid
stateDiagram-v2
    [*] --> RegistryReady: module load / HOST_ADAPTERS constant
    RegistryReady --> AdapterResolved: getHostAdapter(id) [id matches adapter.id]
    RegistryReady --> LookupRejected: getHostAdapter(id) [no adapter.id matches] / throw unknown agent host
    AdapterResolved --> RootsResolved: resolveHostRoots(adapter, dirs)
    RootsResolved --> GlobalOnly: [dirs.projectDir undefined] / projectWriteRoot=null, projectObservationRoots=[]
    RootsResolved --> GlobalAndProject: [dirs.projectDir defined] / call project root functions
    RegistryReady --> FacetsEnumerated: hostRootDescriptors(dirs) / iterate all adapters
    FacetsEnumerated --> GlobalFacets: per adapter / emit global write + global observation descriptors
    GlobalFacets --> ProjectFacets: [dirs.projectDir defined] / emit project write + project observation descriptors
    GlobalFacets --> ReturnDescriptors: [dirs.projectDir undefined] / return global-only list
    ProjectFacets --> ReturnDescriptors: all adapters processed / return list
    AdapterResolved --> ReadAdapterFields: consumer reads write/observation roots, shared flags, budget
    LookupRejected --> [*]
    GlobalOnly --> [*]
    GlobalAndProject --> [*]
    ReturnDescriptors --> [*]
    ReadAdapterFields --> [*]
```

| #   | State                                                                      | Event                                              | Guard                                  | Action / side effects                                                                                        | Next state (or rejection)    | Evidence                                                                                                     | Certainty                                |
| --- | -------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| 1   | `[*]`                                                                      | module load                                        | —                                      | Build `HOST_ADAPTERS` in fixed order: claude, codex, opencode, cursor, gemini                                | `RegistryReady`              | `registry.ts:8-14`                                                                                           | confirmed                                |
| 2   | `RegistryReady`                                                            | `getHostAdapter(id)`                               | an adapter's `id === id` (first match) | return adapter reference; no side effects                                                                    | `AdapterResolved`            | `registry.ts:16-17,21`                                                                                       | confirmed                                |
| 3   | `RegistryReady`                                                            | `getHostAdapter(id)`                               | no adapter matches                     | throw `Error("unknown agent host: <id>")`                                                                    | `LookupRejected` (rejection) | `registry.ts:18-20`; test `registry.test.ts:115`                                                             | confirmed                                |
| 4   | `AdapterResolved`                                                          | `resolveHostRoots(adapter, {homeDir})`             | `projectDir === undefined`             | call `globalWriteRoot`/`globalObservationRoots`; set `projectWriteRoot: null`, `projectObservationRoots: []` | `GlobalOnly`                 | `registry.ts:31-46`; test `registry.test.ts:88-91`                                                           | confirmed                                |
| 5   | `AdapterResolved`                                                          | `resolveHostRoots(adapter, {homeDir, projectDir})` | `projectDir !== undefined`             | call all four root functions with supplied dirs                                                              | `GlobalAndProject`           | `registry.ts:35-45`; test `registry.test.ts:93-100`                                                          | confirmed                                |
| 6   | `RegistryReady`                                                            | `hostRootDescriptors({homeDir})`                   | —                                      | loop all adapters, emit global write descriptor plus every global observation descriptor                     | `GlobalFacets`               | `registry.ts:54-73`                                                                                          | confirmed                                |
| 7   | `GlobalFacets`                                                             | next adapter/project branch                        | `dirs.projectDir !== undefined`        | emit project write descriptor and every project observation descriptor per adapter                           | `ProjectFacets`              | `registry.ts:74-89`                                                                                          | confirmed                                |
| 8   | `GlobalFacets`                                                             | enumeration complete                               | `dirs.projectDir === undefined`        | return global-only descriptor list (no project descriptors)                                                  | `ReturnDescriptors`          | `registry.ts:74,90-92`; test does not cover global-only descriptor call (`registry.test.ts:102-114`)         | confirmed (behaviour), untested (SM-006) |
| 9   | `ProjectFacets`                                                            | enumeration complete                               | —                                      | return combined descriptor list in adapter order                                                             | `ReturnDescriptors`          | `registry.ts:74-92`; test `registry.test.ts:102-114` only `.some()` check                                    | confirmed                                |
| 10  | `AdapterResolved`                                                          | consumer field read                                | —                                      | returns static root strings, shared flags, budget object, notes; no state change                             | `ReadAdapterFields` → `[*]`  | `types.ts:24-37`; `claude.ts:4-24`; `codex.ts:15-40`; `cursor.ts:4-31`; `gemini.ts:4-26`; `opencode.ts:4-28` | confirmed                                |
| 11  | `LookupRejected` / `GlobalOnly` / `GlobalAndProject` / `ReturnDescriptors` | return/throw                                       | —                                      | pure value returned or error raised; nothing persisted                                                       | `[*]`                        | `registry.ts:16-92`; adapters above                                                                          | confirmed                                |

Machine-record notes: States — none persisted; declared host IDs are `"claude" | "codex" | "opencode" | "cursor" | "gemini"` (`types.ts:8`), each with exactly one adapter (`registry.ts:8-14`). Initial/terminal states — N/A. Events — the three exported function calls only; no timers, webhooks, queues, or operator mutations. Guards — `id` match (`registry.ts:17`), `projectDir` presence (`:38,43,74`). Actions — pure object/array construction only; no filesystem or environment reads. Rejection behaviour — unknown host throws (`registry.ts:18-20`), explicitly tested (`registry.test.ts:115`); no other rejection path. Persistence — none; every call recomputes from arguments and module constants. Writer reconciliation — no writers exist (no state fields assigned); all producers are the static adapter literals and constant array, mapped to rows 1, 10.

Passes credited: all five hosts present with unique IDs (`types.ts:8`, `registry.ts:8-14`); shared-root write labels match research and FR-004 — Codex `globalRootShared`/`projectRootShared` both `true` (`codex.ts:26-27`) while Claude, OpenCode, Cursor, Gemini are both `false` (`claude.ts:11-12`, `opencode.ts:17-18`, `cursor.ts:19-20`, `gemini.ts:15-16`), and the human plan formatter renders `[shared root: all-or-nothing]` when `sharedRoot` is true (`format.ts:117`), covered indirectly by `plan.test.ts:76-83,114-115`; native write roots follow research §1.6 (`claude.ts:7-8`, `cursor.ts:7-8`, `gemini.ts:9-10`, `opencode.ts:7-8`, `codex.ts:18-21`); descriptor enumeration is deterministic, side-effect-free, and documents cross-host duplicate physical roots (`registry.ts:49-53`); unknown host rejected (`registry.ts:18-20`, `registry.test.ts:115`); root functions depend only on injected dirs, no hidden env/FS access; Claude/Codex verified budget constants match research (`claude.ts:13-20`, `codex.ts:28-35`, `registry.test.ts:68-85`); unverified hosts keep `verified: false` and omit `fractionOfContext` (`cursor.ts:21-25`, `gemini.ts:17-21`, `opencode.ts:19-23`, `registry.test.ts:80-84`).

## Layer verdicts

| Layer             | Verdict | Basis                                                                                                                                                                        |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structural        | PASS    | SM-001 (low), SM-002 (info), SM-003 (info) only; all five adapters declared once, all resolution branches handled, no dead-end or nondeterministic branch in the derivation. |
| Semantic / safety | FAIL    | SM-004 (medium), SM-005 (low).                                                                                                                                               |
| Verification      | PASS    | SM-006 (low) only; orchestrator `npm test` → 162 pass, 0 fail at this tree.                                                                                                  |

## Findings

### Structural findings

#### SM-001: Observation root inventory omits documented conditional, nested, and environment-derived roots

- Severity: low
- Confidence: confirmed — adapter code compared against research rung 2 (`docs/research/host-adapters.md`).
- Evidence: Codex observation root hardcodes `join(homeDir, ".codex", "skills")` (`src/hosts/codex.ts:9-13,22-25`), while research records the deprecated user root as `$CODEX_HOME/skills` (default `~/.codex/skills`) and lists admin `/etc/codex/skills` as observation-only (`docs/research/host-adapters.md:65,130-131`); Cursor project observation roots only return top-level `.agents/.claude/.codex` under `projectDir` (`src/hosts/cursor.ts:14-18`), while research documents nested `<subdir>/.cursor/skills` and `.agents/skills` anywhere in the repo for the Agents Window surface (`docs/research/host-adapters.md:107`); OpenCode observation roots return only `.claude` and `.agents` at each scope (`src/hosts/opencode.ts:9-16`), omitting the V2 legacy `.opencode/skill/` root and the `skills` config-array roots that research records as read by the host (`docs/research/host-adapters.md:86,131`).
- Affected: `hostRootDescriptors` output facets for codex/cursor/opencode observation roots; import/doctor/search discovery consumers (`src/core/import-plan.ts:172-180`, `src/core/doctor.ts:206-214`, `src/cli/commands/search.ts:97`, `src/cli/commands/import.ts:78`). Not a transition-table row; descriptor inventory completeness.
- Impact: Skills placed in `$CODEX_HOME/skills` (non-default Codex home), nested Cursor/Agents-Window roots, legacy OpenCode `.opencode/skill/`, or OpenCode config `skills` entries are invisible to import preview and doctor discovery, so existing placements can be misclassified as absent or overlooked. No write-target or persisted-state corruption.
- Recommendation: Either encode the documented conditional/nested/env-derived roots in the adapter contract (for example an env-aware observation root function or additional descriptor facets) or explicitly scope them out in adapter notes/contract so the omission is deliberate and traceable to the open decisions in research §5.2.

#### SM-002: Host ID validation set is duplicated outside the registry and can drift from adapters

- Severity: info
- Confidence: confirmed — code inspection; no current divergence (`manifest.ts:30-36` matches `types.ts:8` and `registry.ts:8-14`).
- Evidence: `HostId` union at `src/hosts/types.ts:8`, adapter array at `src/hosts/registry.ts:8-14`, separate literal `HOST_IDS` set at `src/core/manifest.ts:30-36` consumed at `:78-81`.
- Affected: static host ID declaration/validation domain; manifest parsing precondition for `getHostAdapter` in `src/core/plan.ts:165`.
- Impact: Adding or renaming a host requires three synchronized edits; a missed manifest-set edit causes valid registry hosts to be rejected at manifest parse, or a missed adapter edit causes a manifest-valid host to throw `unknown agent host` at plan time.
- Recommendation: Derive the validation set from one exported source (for example `HOST_ADAPTERS.map(a => a.id)` or an exported `HOST_IDS` constant used by both registry and manifest) and add an exhaustiveness check against `HostId`.

#### SM-003: Exported `resolveHostRoots` is unused in production and duplicates descriptor root resolution

- Severity: info
- Confidence: confirmed — repo-wide grep `resolveHostRoots` finds only its definition (`src/hosts/registry.ts:31-47`) and tests (`test/hosts/registry.test.ts:7,89-100`); no `src/` consumer.
- Evidence: `src/hosts/registry.ts:31-47`, `test/hosts/registry.test.ts:87-100`, parallel logic in `hostRootDescriptors` at `src/hosts/registry.ts:54-92`.
- Affected: static resolution API surface; not a state/transition.
- Impact: Two root-resolution entry points must be kept consistent if the adapter contract changes; tests exercise a production-unused function while real consumers use `hostRootDescriptors`, giving a false sense of coverage for descriptor shape.
- Recommendation: Remove `resolveHostRoots` if unused, or adopt it in `hostRootDescriptors`/consumers so a single resolution path is tested and used.

### Semantic / safety findings

#### SM-004: Codex global write descriptor aliases the default Library root with no library-membership marker or placement guard

- Severity: medium
- Confidence: confirmed — adapter root, default Library resolution, research definition, and plan target computation all directly evidenced.
- Evidence: `codexAdapter.globalWriteRoot` returns `join(homeDir, ".agents", "skills")` (`src/hosts/codex.ts:18-19`); research defines this as the Library itself — "`~/.agents/skills` = Library itself (global Codex projection ≡ Library membership)" (`docs/research/host-adapters.md:130`, `:447-450`); the manager default Library is the same path (`src/cli/context.ts:20-26`, `src/cli/projection.ts:108`); `hostRootDescriptors` emits the Codex global root as an ordinary `{scope:"global", kind:"write"}` descriptor (`src/hosts/registry.ts:59-65`); `buildPlacementPlan` computes `targetPath = join(adapter.globalWriteRoot(homeDir), entry.name)` and classifies/creates a placement (`src/core/plan.ts:165-174,199-219`); `test/core/plan.test.ts:76-83,114-115` exercises a global Codex entry (`zeta`) and expects `action: "link"` with `sharedRoot: true`, confirming it is treated as a creatable filesystem placement rather than membership/no-op.
- Affected: Codex `global` write facet; global-scope placement planning/apply/rollback for manifest entries with `host: "codex"` (transition-table rows 1, 6, 10; descriptor emission `registry.ts:60-65`). Normal same-name Library entries classify as `no-op` because existing hash equals revision hash (`plan.ts:214`), but the descriptor itself carries no signal that a filesystem placement must never be created.
- Impact: When a global Codex manifest entry points at a name absent from the Library directory (for example a snapshot-only revision or a Library entry renamed/removed after manifest creation), `buildPlacementPlan` classifies `link`/`copy` and `apply` creates a symlink/junction or copy at `~/.agents/skills/<name>` — inside the Library itself. That mutates Library inventory through a host projection (violating the Library-versus-projection separation and the research definition that global Codex projection is Library membership), and a receipt-driven rollback could subsequently remove that path from the Library.
- Recommendation: Make the contract explicit for library-aliasing write roots (for example a declarative flag such as "global write root is the Library / no placement" on the adapter and in `HostRootDescriptor`), and have planning treat global Codex assignments as membership/no-op with no target creation rather than deriving a path under the Library.

#### SM-005: Codex budget descriptor omits the source-verified per-entry truncation cap and two-mode listing behaviour

- Severity: low
- Confidence: confirmed — research records the source-verified constants and required estimator modes; adapter descriptor lacks them.
- Evidence: `codexAdapter.budget` sets `verified: true`, `fractionOfContext: 0.02`, `fallbackChars: 8000`, `maxCustomTokens: 10000`, and a note about 0.176.0 descriptions omitted, but sets no `perEntryDescriptionCapChars` (`src/hosts/codex.ts:28-35`); research records source-verified catalog description truncation of 1,024 chars (`render.rs`) and states the estimator must model two modes (names+locations vs names+locations+descriptions) (`docs/research/host-adapters.md:67,71-74`). Consumer `estimateProjectionCost` maps missing cap to `null`/empty `entriesOverCap` and uses only `fallbackChars` for threshold, ignoring `fractionOfContext`/`maxCustomTokens` (`src/core/budget.ts:79-101`).
- Affected: `codex` budget descriptor; `estimateProjectionCost` output for Codex (`perEntryCapChars`, `entriesOverCap`, `budgetChars`). Not a transition row.
- Impact: Doctor budget reporting cannot flag Codex descriptions exceeding the source-verified 1,024-char catalog truncation and cannot model the default descriptions-omitted listing mode, so Codex listing-cost estimates are less complete than the research record; warnings remain informational and non-blocking (FR-021), so no correctness or data impact.
- Recommendation: Align the Codex budget descriptor with the research record (populate the source-verified per-entry cap where adopted, and add an explicit mode or documented contract for names-only versus descriptions-included estimation) or record in the adapter note that these source-verified constants are intentionally deferred.

### Verification findings

#### SM-006: Registry data and descriptor enumeration have incomplete test coverage across hosts and modes

- Severity: low
- Confidence: confirmed — test file inspection and repo-wide grep for shared-root label assertions.
- Evidence: `test/hosts/registry.test.ts:13-116` asserts Claude global/project write and Codex/OpenCode/Gemini/Claude global write roots, but never asserts: Cursor `globalWriteRoot` (`src/hosts/cursor.ts:7`) or any Cursor observation roots (`cursor.ts:9-18`); Gemini `projectWriteRoot` and project observation root (`src/hosts/gemini.ts:10,12-14`); OpenCode project observation roots or `.claude` observation roots (`src/hosts/opencode.ts:10,13-16`); `globalRootShared`/`projectRootShared` false for OpenCode/Cursor/Gemini (`opencode.ts:17-18`, `cursor.ts:19-20`, `gemini.ts:15-16`); exact contents of observation-root arrays (most assertions use `.includes`, `registry.test.ts:31-35,48-55,61-65`); `hostRootDescriptors` global-only mode omitting project descriptors (`registry.ts:74-92`), descriptor counts/order, or observation descriptor emission (only `.some()` for one Codex project write descriptor, `registry.test.ts:106-114`); `resolveHostRoots` project observation values (`registry.test.ts:93-100` does not assert them). The FR-004 human label at `src/cli/format.ts:117` (`[shared root: all-or-nothing]`) has no test assertion in `test/` (grep returned no match).
- Affected: all adapter root/flag data rows (table rows 4-10), descriptor enumeration rows 6-9, and the human shared-root label. Negative case (unknown host throw) is tested (`registry.test.ts:115`); budget verified/unverified cases are tested (`registry.test.ts:68-85`, `test/core/budget.test.ts:28-60`).
- Impact: Regressions in unasserted host paths or shared-root flags (for example a Cursor global write root changed to a shared directory, or descriptor project-filtering broken) would not be caught by the suite; current code matches research, so there is no present behaviour defect.
- Recommendation: Add table-driven assertions for all five adapters over every root function and both shared flags, assert exact descriptor lists for global-only and project calls (including observation descriptors and counts), and add one formatter test for the shared-root label.

## Cross-machine interactions

- Registry → placement planning: `buildPlacementPlan` reads `globalWriteRoot`/`projectWriteRoot` and `globalRootShared`/`projectRootShared` (`src/core/plan.ts:165-174`) and carries `sharedRoot` into `PlacementPlanItem` (`plan.ts:194`), rendered as `[shared root: all-or-nothing]` in human output (`src/cli/format.ts:117`). For Codex global scope the write root equals the default Library path (`src/hosts/codex.ts:19`, `src/cli/context.ts:25`, `src/cli/projection.ts:108`), producing the library-inside-placement hazard in SM-004.
- Registry descriptors → discovery/import/doctor/search: `hostRootDescriptors` output is passed to `scanHostPlacements` in doctor (`src/core/doctor.ts:206-214`), import (`src/cli/commands/import.ts:78`, `src/core/import-plan.ts:172-180`), and search (`src/cli/commands/search.ts:97`). Duplicate physical roots across hosts are deliberate (`registry.ts:49-53`); doctor skips paths resolving into `libraryDir` and prefers `kind === "write"` dedupe (`doctor.ts:164-195`), while import dedupe keeps the Library facet (`import-plan.ts:273-285`). Missing observation roots (SM-001) propagate as missing discovery facets.
- Adapter budget → budget estimator: `estimateProjectionCost` reads `budget.verified`, `perEntryDescriptionCapChars`, and `fallbackChars` only (`src/core/budget.ts:79-101`); `fractionOfContext`, `maxCustomTokens`, and Codex mode/1,024-char truncation are not consumed (`src/hosts/codex.ts:28-35`; SM-005).
- Manifest validation → registry lookup: manifest parser validates `host` against duplicated `HOST_IDS` (`src/core/manifest.ts:30-36,78-81`) before planning calls `getHostAdapter(entry.host)` (`src/core/plan.ts:165`); drift risk recorded as SM-002.
- No emitted events, shared persisted fields, timers, or ordering dependencies exist in the audited module itself.

## Coverage and limitations

- Not verifiable: no runtime host probes were performed to re-verify the external host facts in `docs/research/host-adapters.md` (the research report is treated as fixed rung 2); `npm run typecheck`, lint, and build were not run by this audit; the placement/apply/rollback and discovery machines were inspected only for interaction context, not audited here.
- Inferred intent: comments in `src/hosts/types.ts:1-6,31-34` and adapter notes (`codex.ts:4-8,18-20,36-39`, `gemini.ts:7-8,22-25`, `cursor.ts:26-30`, `opencode.ts:24-27`) were used as supporting intent where labelled _inferred_ / lower-rung evidence; primary intent is spec FR-004 and the research report. No finding depends solely on inferred intent.
- Commands not run: this subagent ran no `npm test`, `tsc`, eslint, or build command (concurrent-run collision constraint); the orchestrator's `npm test` result at commit `97ae8e7` (162 tests, 162 pass, 0 fail, exit 0, duration_ms 6314.3956) is cited as supplied evidence.
- Audit date: 2026-12-16
