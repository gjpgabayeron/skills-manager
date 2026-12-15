# Host adapters, skills.sh / `gh skill`, tree-hash rules, and npm names

Phase 0 research (tasks T001–T004) for
[Skills Manager v1](../specs/skills-manager-v1.md), checked **2026-12-15**.
This document is research findings and one explicitly labelled proposal
(T003). It changes no specification by itself; the closing section maps each
finding to the spec's two NEEDS CLARIFICATION items as _resolved_,
_proposal ready for acceptance_, or _still open_.

Method: primary/official documentation and official source repositories were
fetched directly (Anthropic Claude Code docs, OpenAI Codex docs and
`openai/codex` source, OpenCode docs, Cursor docs, Gemini CLI docs and
`google-gemini/gemini-cli` source, `vercel-labs/skills` docs via Context7
(`/vercel-labs/skills`) and raw GitHub, skills.sh documented API, GitHub CLI
manual). Read-only observations on the reference Windows machine are marked
_local observation_. Anything not verifiable from a primary source is marked
**UNVERIFIED** with what was searched. Estimates are labelled as such;
verified constants are not estimates.

Portable-path convention used below: `~/` is the user's home directory
(`%USERPROFILE%` on Windows); project paths are relative to the registered
project root unless a host is documented to walk ancestors from the current
working directory (cwd).

## Summary matrix (documented roots)

| Host        | Global placement root (documented)              | Project placement root (documented)                      | Listing budget (documented)                                                                                                                                       | Reads `~/ .agents/skills` / `<project>/.agents/skills`?         |
| ----------- | ----------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Claude Code | `~/.claude/skills/`                             | `.claude/skills/` (cwd and every parent up to repo root) | **1% of context** (`skillListingBudgetFraction` default `0.01`); 8,000-char fallback when window unknown; per-entry description+`when_to_use` cap **1,536 chars** | No `.agents/skills` location documented (see §1.1)              |
| Codex       | `~/.agents/skills/`                             | `.agents/skills/` in every dir cwd→repo root             | **2% of context** for names+locations; **8,000 chars** when window unknown; custom cap ≤10,000 tokens. From 0.176.0 descriptions omitted by default               | Yes — this _is_ its documented root (shared)                    |
| OpenCode    | `~/.config/opencode/skills/`                    | `.opencode/skills/`                                      | **None published / none found** — UNVERIFIED (see §1.3)                                                                                                           | Yes, as compatibility root (lower precedence than native roots) |
| Cursor      | `~/.cursor/skills/`                             | `.cursor/skills/`                                        | **None published / none found** — UNVERIFIED (see §1.4)                                                                                                           | Yes, documented project+user root (shared)                      |
| Gemini CLI  | `~/.gemini/skills/` (alias `~/.agents/skills/`) | `.gemini/skills/` (alias `.agents/skills/`)              | **None published / none found** — UNVERIFIED (see §1.5)                                                                                                           | Yes, documented alias at both levels (shared)                   |

On the reference machine (local observation, 2026-12-15): `~/.agents/skills`
holds 80 real folders; `~/.agents/.skill-lock.json` is version 3 with 75
entries from 18 distinct sources; `~/.claude/skills` holds 7 junctions into
`~/.agents/skills`; `figma-ai-guidance` is junctioned into
`.codex/skills`, `.config/opencode/skills`, `.cursor/skills`, and
`.gemini/skills`. Those junctions are how the reference machine achieves
per-host placement; they are **not** evidence that the hosts read
`~/.agents/skills` natively (Claude Code does not, per §1.1).

## 1. Per-host findings (T001)

### 1.1 Claude Code

| Item             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global path      | `~/.claude/skills/<skill-name>/SKILL.md` ("Personal")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Project path     | `.claude/skills/<skill-name>/SKILL.md` in the startup directory and **every parent directory up to the repository root**; nested `<subdir>/.claude/skills/` loads once Claude works in/below `<subdir>`; `--add-dir <dir>` loads `<dir>/.claude/skills/`                                                                                                                                                                                                                                                                                                                                                                         |
| Listing / budget | A listing of skill **names + descriptions** (description plus `when_to_use`) is loaded into context. Budget scales at **1% of the model context window** by default (`skillListingBudgetFraction`, default `0.01`, configurable in `settings.json`); `SLASH_COMMAND_TOOL_CHAR_BUDGET` overrides with a fixed character count, with an **8,000-character fallback** when the window is unknown. Each entry's combined description+`when_to_use` text is capped at **1,536 characters** (`skillListingMaxDescChars` default). On overflow every skill **name is kept** and descriptions of the least-used skills are dropped first |
| Shared-root?     | **No documented `.agents/skills` location.** The skills page's location table lists Enterprise (managed settings dir `.claude/skills/`), Personal, Project, Nested, `--add-dir`, Plugin, and claude.ai-synced (`~/.claude/skills/synced/`) only. A site search for `.agents/skills` on code.claude.com returned no skills-page hit. Per-host placement therefore requires junctions/symlinks into `~/.claude/skills` or `<project>/.claude/skills` (symlinked folders are explicitly supported and read once even if several locations point at the same target)                                                                 |
| Sources          | https://code.claude.com/docs/en/skills · https://code.claude.com/docs/en/settings-reference (`skillListingBudgetFraction`, `skillListingMaxDescChars`) · https://code.claude.com/docs/en/env-vars (`SLASH_COMMAND_TOOL_CHAR_BUDGET`, 8,000 fallback)                                                                                                                                                                                                                                                                                                                                                                             |

The spec-era estimates ("~1% context / 1536 chars per entry") are **verified
correct**, with the additional verified facts that the percentage is
configurable, that a fixed-character override exists, and that overflow
drops descriptions (least-used first) rather than skills.

### 1.2 Codex

| Item             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global path      | `~/.agents/skills/` (`$HOME/.agents/skills`), scope USER. Additionally, **deprecated but still loaded**: `$CODEX_HOME/skills` (default `~/.codex/skills`) — source comment: "Deprecated user skills location (`$CODEX_HOME/skills`), kept for backward compatibility" (`host_roots.rs`). Admin scope `/etc/codex/skills` (POSIX path as documented; Windows admin path UNVERIFIED), plus bundled SYSTEM skills                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Project path     | `.agents/skills/` scanned in **every directory from cwd up to the repository root** (documented REPO rows: `$CWD/.agents/skills`, parents, `$REPO_ROOT/.agents/skills`). Source also resolves **project `.codex/skills`** roots from project config layers (`<project>/.codex/skills`, `host_roots_tests.rs` asserts the root incl. for untrusted projects) — **source-verified but not in the user-docs table** (see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Listing / budget | Progressive disclosure: initial list of **names + locations**. Verified budget: **up to 2% of the model's context window** for names+locations combined; descriptions count toward the same limit when included; **8,000 characters when the window size is unknown**; `skills.max_context_tokens` customisable up to **10,000 tokens**. Overflow: descriptions shortened first, then skills omitted with a warning. **Version change:** 0.175.0 included name+location+description by default; **starting 0.176.0 descriptions are omitted from the initial list by default** (`omit_skill_descriptions = false` under `[features]` in `~/.codex/config.toml` restores them). Source constants (`render.rs`): default 8,000 chars, 2%, max configured 10,000 tokens, catalog description truncation 1,024 chars, 256-byte name / 1,024-byte path caps — source-verified, the 1,024-char catalog truncation is not stated in user docs |
| Shared-root?     | **Yes — `.agents/skills` is Codex's primary documented root at both levels.** A placement in `<project>/.agents/skills` or in the Library (`~/.agents/skills`) is visible to every other `.agents` reader (Cursor, Gemini, OpenCode compatibility). It cannot be toggled Codex-only through that root. Symlinked skill folders are supported and followed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Sources          | https://developers.openai.com/codex/skills (locations table, budget section, 0.176.0 note) · https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs · https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/render.rs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

The spec-era estimate ("~2% / 8,000-char fallback") is **verified correct**,
subject to the 0.176.0 descriptions-off default, which a budget estimator
must model as two modes (names+locations only vs names+locations+
descriptions). The undocumented project `.codex/skills` root matters: it is
the only candidate **Codex-only project placement root** found. Relying on
it is a risk (undocumented; the user-level `$CODEX_HOME/skills` root is
explicitly deprecated in source). This research does **not** resolve whether
v1 should write Codex placements there or label Codex all-or-nothing via
`.agents/skills` — see §5.

### 1.3 OpenCode

| Item             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global path      | `~/.config/opencode/skills/` (documented literally with `~/.config/...`; on the reference Windows machine this resolves to `%USERPROFILE%\.config\opencode\skills`, local observation). Compatibility globals: `~/.claude/skills`, `~/.agents/skills`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Project path     | `.opencode/skills/`; compatibility `.claude/skills`, `.agents/skills`. For project sources OpenCode searches **from cwd to the filesystem root**, including matching directories at every level. V2 also discovers the legacy `.opencode/skill/` form (V2 migrate docs via Context7). Additional roots can be added via the `skills` array in `opencode.json`/`opencode.jsonc` (local dirs, `~/` paths, absolute paths, HTTP catalogs) — manager placement should not use these by default                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Listing / budget | At each model step, OpenCode lists permitted skills that have a description: **only ID + name + description**, never the body; skills without a description, with `opencode/autoinvoke: false` / `disable-model-invocation: true`, or denied by a `skill` permission rule are omitted. **No listing budget or truncation limit was found in the official docs** (current V2 docs state V2 "does not enforce … a maximum description length"; older v1 docs stated a 1–1,024-char description rule — version-dependent). **UNVERIFIED:** what the installed version enumerates without limit was not runtime-probed; searched official skills docs, config docs, and `anomalyco/opencode` `skill/instructions.ts` (Context7), which renders all eligible summaries with no cap in the code shown. Treat any OpenCode budget constant as **none verified**; report total listing characters informationally only |
| Shared-root?     | Reads `.agents/skills` (and `.claude/skills`) as compatibility roots at both levels, at **lower precedence** than native roots. Precedence, low→high: built-in < `.claude/skills` < `.agents/skills` < `~/.config/opencode/skills` < project `.opencode/skills` < explicit `skills` config entries. A same-ID skill in a higher-precedence source replaces a `.agents` one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Sources          | https://opencode.ai/docs/skills/ (discovery table, precedence, loading, 6-level search depth, hidden/`node_modules` skipped) · https://opencode.ai/docs/config ( `skills` array)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Note for the adapter: OpenCode's ID is **path-derived and case-sensitive**
(frontmatter `name` is only a display label), unlike Claude/Codex where the
frontmatter/directory name is the invoked name. Discovery stops six
directories below a source root; a directory containing `SKILL.md` is one
skill and is not searched for nested skills.

### 1.4 Cursor

Cursor's docs (fetched 2026-12-15 at cursor.com/docs/skills) are now branded
"Grok Build" (the former Cursor app); the `.cursor/...` paths are retained.
The two documentation surfaces read **different** roots — this matters for
which surface the manager targets (still-open item, §5).

| Item             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global path      | Agents Window/editor+CLI: `~/.cursor/skills/` and `~/.agents/skills/`. Compatibility: `~/.claude/skills/`, `~/.codex/skills/`. Terminal UI surface: `~/.grok/skills/` and `~/.agents/skills/` — `~/.agents/skills/` is documented as "the only directory both surfaces read"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Project path     | Agents Window: `.cursor/skills/` and `.agents/skills/` (repo-wide, plus nested `<subdir>/.cursor/skills/` or `.agents/skills/` anywhere in the repo, scoped to files under that subdirectory; roots are walked recursively). Terminal UI: `./.grok/skills/`, plugin skills, and `[skills] paths` config. Compatibility: `.claude/skills/`, `.codex/skills/`                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Listing / budget | Docs state only that on startup Cursor "discovers skills from skill directories and makes them available to Agent", which "decides when they are relevant based on context" (description-driven; `paths` frontmatter scopes surfacing to matching files; `disable-model-invocation: true` makes a skill manual-only). **No listing budget, character cap, or truncation behaviour is published in the official Cursor skills docs — UNVERIFIED.** Searched: cursor.com/docs/skills (full fetch), site-restricted search for listing-budget terms (no results). The Agent Skills _specification_ caps an authored `description` at 1,024 characters (https://agentskills.io/specification); that is an authoring constraint, **not** a verified Cursor listing budget, and is recorded here only as an estimate input |
| Shared-root?     | Yes: `.agents/skills` / `~/.agents/skills` are documented Cursor roots (and the only cross-surface global root). Host-native per-host roots are `.cursor/skills` (Agents Window) and `.grok/skills` (Terminal UI). Cloud Agents do **not** read `~/.agents/skills`; only synced `~/.cursor/skills` content reaches them (§1.4 source)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Sources          | https://cursor.com/docs/skills (skill directories table, per-surface table, nested directories, frontmatter) · https://cursor.com/docs/customize-cursor (per-surface home-folder table, via search fetch)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### 1.5 Gemini CLI

| Item             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Global path      | `~/.gemini/skills/` **or** alias `~/.agents/skills/` (USER tier)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Project path     | `.gemini/skills/` **or** alias `.agents/skills/` "within your current directory" (WORKSPACE tier). The docs do not state an ancestor walk for workspace skills — **UNVERIFIED** whether parents up to a repo root are scanned; searched the skills overview, creating-skills, and using-agent-skills pages plus `skillLoader.ts` (Context7)                                                                                                                                                                                                                                                   |
| Listing / budget | Discovery "injects the name and description of all enabled skills into the system prompt" at session start; body loads only on `activate_skill` (+ user consent). **No listing budget, cap, or truncation behaviour is documented — UNVERIFIED.** Searched the official skills/creating/using pages and the configuration reference (`skills.enabled`, `skills.disabled` are the only skill settings found). The loader globs `SKILL.md` and `*/SKILL.md` (one level down) ignoring `**/node_modules/**` and `**/.git/**` (source). Estimator: informational total only, no threshold claimed |
| Shared-root?     | Yes, as a documented alias at both levels. Precedence low→high: built-in < extension < user < workspace; **within a tier the `.agents/skills` alias beats `.gemini/skills`** — so a manager placement in `<project>/.agents/skills` shadows the same-named `.gemini/skills` entry for Gemini                                                                                                                                                                                                                                                                                                  |
| Sources          | https://geminicli.com/docs/cli/skills/ (discovery tiers, precedence/aliases, lifecycle) · https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/using-agent-skills.md · https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/creating-skills.md                                                                                                                                                                                                                                                                                                        |

### 1.6 Proposed manager placement roots (adapter rule, not a host fact)

For per-host toggling the manager should write into each host's **native**
root and treat compatibility/shared roots as observation-only:

| Host        | Global write root                                                                  | Project write root                                                                                                                | Observation-only (also read by host)                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | `~/.claude/skills`                                                                 | `<project>/.claude/skills`                                                                                                        | — (plus enterprise/plugin/synced, out of scope)                                                                                          |
| Codex       | `~/.agents/skills` = Library itself (global Codex projection ≡ Library membership) | `<project>/.agents/skills` **shared/all-or-nothing**, or `<project>/.codex/skills` per-host _if_ the §5 decision+probe accepts it | `~/.codex/skills` (deprecated), `/etc/codex/skills` (admin)                                                                              |
| OpenCode    | `~/.config/opencode/skills`                                                        | `<project>/.opencode/skills`                                                                                                      | `~/.claude/skills`, `~/.agents/skills`, `.claude/skills`, `.agents/skills`, config `skills` entries                                      |
| Cursor      | `~/.cursor/skills`                                                                 | `<project>/.cursor/skills`                                                                                                        | `~/.agents/skills`, `.agents/skills`, `.claude/skills`, `.codex/skills` (+ all `~/.grok`/`./.grok` roots if the Terminal UI is in scope) |
| Gemini CLI  | `~/.gemini/skills` (not the alias)                                                 | `<project>/.gemini/skills` (not the alias)                                                                                        | `~/.agents/skills`, `.agents/skills` (alias wins within tier — a same-name alias placement silently overrides the native one)            |

## 2. skills.sh catalogue and the `skills` / `gh skill` installers (T002)

### 2.1 skills.sh — website and documented API

- **Website (verified):** https://skills.sh is the catalogue/leaderboard
  (search, trending/hot/all-time views, per-skill pages, packs, audits).
  Skill pages offer the install command form `$ npx skills add <owner/repo>`.
- **Documented API v1 (verified from https://skills.sh/docs/api):** base
  `https://skills.sh`, endpoints under `/api/v1/`:
  `GET /api/v1/skills` (leaderboard; `view`, `page`, `per_page`/`limit`,
  repository-sync `source=owner/repo`),
  `GET /api/v1/skills/search` (`q` ≥2 chars, `limit` 1–200 default 50,
  `owner`; single-word = fuzzy, multi-word = semantic),
  `GET /api/v1/skills/curated`,
  `GET /api/v1/skills/{source}/{skill}` (detail incl. `hash` and `files[]`
  with full text contents when a snapshot exists),
  `GET /api/v1/skills/audit/{source}/{skill}` (partner audits: Gen Agent
  Trust Hub, Socket, Snyk, Runlayer, ZeroLeaks).
  Skill object fields: `id` (`{source}/{slug}`, stable), `slug`, `name`,
  `source`, `installs`, `sourceType` (`github` | `well-known`),
  `installUrl`, `url`, optional `isDuplicate`.
- **Authentication (verified, and runtime-checked):** the v1 API requires a
  **Vercel OIDC token** (`VERCEL_OIDC_TOKEN` / `x-vercel-oidc-token` /
  `Authorization: Bearer …`, 600 req/min per team+project). An
  unauthenticated request to `/api/v1/skills/search?q=react&limit=2` on
  2026-12-15 returned **401**. A thin local installer therefore cannot rely
  on the documented v1 API without Vercel-project OIDC credentials.
- **Observed legacy endpoint (UNVERIFIED stability):**
  `GET https://skills.sh/api/search?q=react` returned 200 JSON without auth
  on 2026-12-15: `{query, searchType:"fuzzy", searchVersion:"algolia",
skills:[{id, source, skillId, name, installs}…], count, …}`. This is the
  website's internal search surface; no stability/auth contract is
  documented. Recorded as a usable-but-unverified fallback, not a foundation.

### 2.2 `npx skills find` / `npx skills add` (vercel-labs/skills)

Verified from https://github.com/vercel-labs/skills/blob/main/docs/commands.md
and `docs/agents.md` (via Context7 `/vercel-labs/skills` and raw fetch):

- `skills find [query] [--owner <owner>]`: searches skills.sh (interactive
  picker with no query; keyword or GitHub-owner search otherwise).
- `skills add <source>`: sources include GitHub shorthand `owner/repo`,
  `@tag`/commit-SHA pins, full/tree URLs, well-known endpoints, packs,
  GitLab/Azure, any git URL, local paths, and direct `SKILL.md`/archive
  download URLs (caps: 10 MiB download / 25 MiB extracted / 1,000 files,
  env-overridable). Options include `-g/--global`, `-a/--agent ……` (or
  `--agent '*'`), `-s/--skill …` (globs, `'*'` for all), `-l/--list`,
  `--copy`, `--rename`, `-y`, `--all`, `--exclude`, `--gitignore`,
  `--bypass-audit`. Requires Node ≥22.20 per current README (note: the spec
  assumes Node 20+ locally; the _delegated_ CLI's requirement is its own).
- **What it writes.** One canonical copy is kept in the universal directory
  (`<cwd>/.agents/skills/<name>` for project installs,
  `~/.agents/skills/<name>` for `-g` installs — installer
  `getCanonicalSkillsDir`), and the default method **symlinks** each
  agent-specific directory to that copy; `--copy` writes independent copies
  instead (the programmatic API's `auto` mode symlinks when targets span
  several skills directories and copies otherwise). Per-agent directories
  (`docs/agents.md`, relevant rows): Claude Code `.claude/skills` /
  `~/.claude/skills`; Codex `.agents/skills` / `~/.agents/skills`; OpenCode
  `.agents/skills` / `~/.config/opencode/skills`; Cursor `.agents/skills` /
  `~/.cursor/skills`; Gemini CLI `.agents/skills` / `~/.gemini/skills`.
  So a delegated global install for Claude lands as the real folder in
  `~/.agents/skills` **plus** a link/copy in `~/.claude/skills` — exactly the
  reference-machine layout. Project installs analogously write
  `<cwd>/.agents/skills` plus per-agent links/copies.
- **Side effects that bypass per-host projection granularity:** `--all` and
  `--agent '*'` install to every targeted/detected agent at once; detected
  agents are prompted/selected automatically; `skills update`, `skills
install` (restore from lock, relinks all recorded agents), and `skills
sync` re-create agent links and rewrite locks without a per-placement
  plan; `--gitignore` edits the project's `.gitignore`; telemetry is on by
  default (`DISABLE_TELEMETRY=1` opts out); the CLI also performs skills.sh
  security-audit checks on update/use paths. **Conclusion for the thin
  installer:** delegate fetch+lock-writing to `skills add` only as a
  _fetch_ mechanism (spec FR-010: import and snapshot the placed result,
  lower-confidence provenance), then manage placements itself. Do not use
  `skills add/update/install/sync` as the placement engine.

### 2.3 Lock files (verified shapes)

Project lock `skills-lock.json` (under the project root; version 2;
intentionally timestamp-free so git branches auto-merge entries). Entry
fields (`LocalSkillLockEntry`): `source`, `sourceUrl?`, `ref?`, `commit?`,
`sourceType`, `skillPath?`, `skillName?` (original name when `--rename`d),
`version?` (npm sources), `via?`, `computedHash` (SHA-256 of installed
files, algorithm in §3), `subagents?`, `eveHash?`, `wellKnownDigest?`,
`installMode?: "copy"`.

Global lock `~/.agents/.skill-lock.json`: top level observed on the
reference machine (v3): `{version: 3, skills: {<name>: entry}, lastSelectedAgents, dismissed}`.
Entry fields (`SkillLockEntry`): `source`, `sourceType`, `sourceUrl`,
`ref?`, `commit?`, `skillPath?`, `skillName?`, `skillFolderHash` (GitHub
tree SHA of the skill folder — **not** the same algorithm as the project
`computedHash`), `installedAt`, `updatedAt`, `pluginName?`,
`sourceBaseUrl?`, `wellKnownDigest?`, `installMode?: "copy"`. Local
observation agrees: 75 entries, 18 sources, entries carry
`source/sourceType/sourceUrl/commit/skillPath/skillFolderHash/installedAt/updatedAt`
(`pluginName` on some). `skills list` cross-checks project skills against
`skills-lock.json` (`tracked`/`modified`/`untracked`/`missing`).

### 2.4 `gh skill` (GitHub CLI ≥2.90.0, public preview)

Verified from the GitHub CLI manual (https://cli.github.com/manual/gh_skill,
`gh_skill_install`, `gh_skill_update`, `gh_skill_publish`) and GitHub docs
(https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/create-skills):

- Subcommands: `search` (query, `--owner`, `--limit`, `--json`/jq),
  `preview <owner/repo> <skill>` (renders `SKILL.md` + file tree, installs
  nothing), `install`, `list`, `update`, `publish`.
- `install <repository> [<skill[@version]>]`: version resolution is latest
  tagged release, else default-branch HEAD. Pinning: `@TAG`/`@SHA` **or**
  `--pin <tag|sha>` (mutually exclusive); pinned skills are skipped by
  `update` (`--unpin` re-includes them). Flags: `--agent`, `--scope
project|user` (default `project`; default agent `github-copilot`
  non-interactively), `--dir` (custom directory, overrides agent+scope),
  `--from-local` (copies files, injects local-path tracking metadata),
  `--force`, `--all`, `--allow-hidden-dirs`.
- **Placement side effect:** "Skills are placed in a host-specific
  directory"; at project scope several hosts (incl. Copilot, Cursor, Codex,
  Gemini CLI, Antigravity, Amp, Cline, OpenCode, Warp) **share
  `.agents/skills`** and a skill installed for multiple such hosts is
  written there once. The manual does not enumerate each host's user-scope
  directory — any specific table (e.g. Codex user = `~/.codex/skills`) from
  secondary sources is **UNVERIFIED** here.
- **Provenance side effect (important):** install **injects tracking
  metadata into the installed `SKILL.md` frontmatter** (source repository,
  ref, tree SHA; `metadata.github-*` keys), which travels with copies.
  Consequence: a `gh skill`-placed copy's content hash differs from the
  pristine upstream folder by that injected frontmatter. `publish --fix`
  strips install metadata; `update` compares the injected local tree SHA
  against upstream, `--force` re-downloads over local edits (extra local
  files survive), `--dry-run` is read-only, and skills without metadata are
  prompted for a source interactively or skipped non-interactively.
- `publish [<dir>]`: validates against the agentskills.io spec (name rules,
  name=directory, required frontmatter, `allowed-tools` string form,
  strips install metadata), then interactively guides adding the
  `agent-skills` topic, choosing a semver tag, and creating a GitHub
  release (`--dry-run` validate-only, `--tag` non-interactive).
- **Bypass granularity:** `install` writes directly into host directories
  (shared `.agents/skills` at project scope) and `update` scans **all**
  known host directories in both scopes and rewrites placements in place —
  no per-host/per-project plan, no receipt. Same conclusion as §2.2: usable
  as a delegated fetch (then import/snapshot, FR-010), not as the placement
  engine. Unlike `skills add`, `gh skill` writes **no lock file of its own**
  in the material reviewed: provenance lives in frontmatter (the searched
  manual pages state this explicitly; absence of a lock file beyond that is
  **UNVERIFIED-by-omission**, not independently probed).

## 3. Canonical tree hash — PROPOSED rules (T003)

Everything in this section was a **proposal** for the manager's identity
hash, labelled `sm-tree-sha256-v1` below — **accepted by the maintainer on
2026-12-15** as the v1 identity-hash rule set, including the §3.2
volatile-exclusion list and the two-hash rule. It is deliberately built on the
upstream `skills-lock.json` v2 `computedHash` algorithm (verified text in
the vercel-labs/skills README via Context7) so that a manager hash can be
cross-checked against upstream locks, with two recorded divergences:
(a) an expanded volatile-exclusion list, and (b) upstream-compatibility
hashing kept as a separate recomputation (see "Two hashes" below).

### 3.1 Framing (adopt upstream v2 `computedHash` framing)

1. Walk the skill folder recursively; collect **files only** (empty
   directories contribute nothing — upstream behaviour, kept knowingly: an
   added bare directory does not change identity).
2. Relative path per file: relative to the skill folder, `/` separators on
   every OS (Windows backslashes never enter the hash).
3. Sort by the **UTF-8 bytes** of the relative path (ordinal byte order;
   never locale-aware collation).
4. Text vs binary: a file is **text iff it contains no NUL byte** (upstream
   rule). For text files replace each CRLF with LF before hashing; binary
   files are hashed byte-for-byte. (Known limitation, accepted for upstream
   compatibility: UTF-16 text contains NULs and is therefore treated as
   binary, so its CRLFs are not normalised.)
5. Feed one SHA-256 stream, per file in sorted order:
   `relativePath (UTF-8) ‖ 0x00 ‖ <byte length after normalisation, decimal ASCII> ‖ 0x00 ‖ content`.
   Length is counted **after** LF normalisation. Digest is lowercase hex.
   Empty tree ⇒ SHA-256 of empty input
   (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).
   Upstream test vectors: `SKILL.md="# hi\n"` →
   `93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55`;
   `SKILL.md="a\n", docs/b.md="b\n"` →
   `b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24`.
6. File modes/executable bits are **not** hashed (portable across Windows;
   upstream also ignores them). If executable-bit drift ever matters, record
   it as separate metadata, never in this hash.
7. No `.gitignore` semantics: exclusions are the fixed, versioned list in
   §3.2 only, so hashing is host- and repo-independent.

### 3.2 Volatile-file exclusion list (proposed, applied at any depth)

| Excluded                                                                                                                                                                                            | Justification                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.git/`                                                                                                                                                                                             | VCS metadata (index, hooks, packed refs change without any skill-content change; installer does not copy it)                                                                                                                                                                                 |
| `node_modules/`                                                                                                                                                                                     | Installed dependencies: reproducible from manifests/locks, can be enormous, and are regenerated locally (OpenCode discovery and Gemini's loader both skip it; upstream installer does not copy it)                                                                                           |
| `__pycache__/`, `__pypackages__/`, `*.pyc`, `*.pyo`                                                                                                                                                 | Python bytecode caches, regenerated on import (first two already excluded upstream; observed once in the reference Library)                                                                                                                                                                  |
| `.venv/`, `venv/`, `.tox/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`                                                                                                                        | Local Python environments/caches, machine-specific by construction                                                                                                                                                                                                                           |
| `.cache/`, `.turbo/`, `.parcel-cache/`, `.next/`, `.nuxt/`, `.svelte-kit/`, `coverage/`, `.nyc_output/`, `*.tsbuildinfo`, `.eslintcache`                                                            | Tool/build caches and coverage output: regenerated, machine/time-varying                                                                                                                                                                                                                     |
| `metadata.json` (basename, any depth)                                                                                                                                                               | Upstream installer metadata that `skills` does not copy into the installed folder (upstream computedHash excludes it). Caveat recorded: if a skill references a `metadata.json` as runtime data, excluding it is a false-negative risk inherited from upstream — flag, don't silently change |
| Generated lockfiles: `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lockb`, `bun.lock`, `poetry.lock`, `Pipfile.lock`, `uv.lock`, `composer.lock`, `Gemfile.lock`, `Cargo.lock`, `go.sum` | Machine/regenerated resolution output, reproducible from the manifest (`package.json`, `Cargo.toml`, `go.mod`, …); including them makes every dependency refresh look like a skill Fork                                                                                                      |
| `skills-lock.json`, `.skill-lock.json`                                                                                                                                                              | Upstream/manager lock state, not skill content; including them would make identity change whenever provenance is merely re-recorded                                                                                                                                                          |
| `.DS_Store`, `Thumbs.db`, `ehthumbs.db`, `desktop.ini`                                                                                                                                              | OS folder-view junk (macOS/Windows), never authored content                                                                                                                                                                                                                                  |
| `*.swp`, `*.swo`, `*~`, `*.tmp`, `*.temp`                                                                                                                                                           | Editor/temporary-file residue                                                                                                                                                                                                                                                                |
| `.idea/`                                                                                                                                                                                            | IDE project state (local, machine-specific)                                                                                                                                                                                                                                                  |

Explicitly **not** excluded by blanket rule: `dist/`, `build/`, `target/`,
`assets/`, generated docs, or any authored output — skills may ship built
artefacts as content, so no blanket build-output exclusion is proposed.
Excluded files should still be _listed_ by scan/doctor as "ignored volatile"
so the exclusion is visible, never silent.

Reference-machine check (local observation): across `~/.agents/skills`
(80 folders, 2,369 files) the only listed volatile present was one
`__pycache__/`; no `.git/`, `node_modules/`, lockfiles, `.DS_Store`, or
`Thumbs.db` were found inside skill folders. The list is therefore
forward-looking insurance, not a description of current Library contents.

### 3.3 Symlinks and junctions (proposed)

- **Inside** a skill folder, a symlink/junction counts as the file or
  directory it points to (upstream rule) — with limits: a link that is
  **broken, loops, or resolves outside the bounds** is excluded from the
  hash and reported as a scan warning. Bounds for the manager hash: the
  skill folder itself (upstream uses repo-root bounds for git sources and
  skill-folder bounds for local sources; the manager hashes an already
  placed folder, so skill-folder bounds are the safe analogue).
- The **skill entry itself** being a junction/symlink (the normal Placement
  case): resolve it and hash the target folder's tree; the link's own name
  and absolute target never enter the hash, so the same revision hashes
  identically in the Library and through any host placement.
- Windows junctions are treated identically to symlinks (reparse-point
  directory links). No administrator rights are assumed (reference-machine
  junctions already work per ADR-0001).
- A placement whose target moved (broken link) hashes as _missing_, which
  is what doctor should report — never as the empty-tree hash.

### 3.4 Two hashes (proposed reconciliation with upstream locks)

- **Manager identity hash** (`sm-tree-sha256-v1`): §3.1 framing + §3.2/§3.3
  rules. This is the revision identity per spec FR-005.
- **Upstream-compatibility hash**: recompute with upstream's narrower
  exclusion set only (`metadata.json`, `.git`, `__pycache__`,
  `__pypackages__`) so project `computedHash` values in `skills-lock.json`
  can be verified directly (FR-017). The two hashes coincide for a folder
  containing none of the extra excluded volatiles; when they differ, the
  difference is exactly the §3.2 extras and is reportable, not an error.
- The global lock's `skillFolderHash` is a GitHub tree SHA (different
  algorithm again) and is **not** recomputed by the manager; it is recorded
  as provenance only.
- Any future change to exclusions or framing bumps the algorithm version;
  hashes from different versions are never compared as equal/unequal.

## 4. npm package-name availability (T004)

Method: `npm view <name> name version` run 2026-12-15 against the public
registry. **TAKEN** = command succeeded and returned a name/version.
**FREE(404)** = registry returned E404/not-found. This records registry
state on this date only; it is **not** a claim of registration, reservation,
or future availability (names can be taken or freed at any time; scoped
names additionally depend on scope ownership).

| Name                    | Result (2026-12-15)                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `skills-manager`        | **TAKEN** — version 0.0.7 (unrelated existing package; `repository.url` = `github.com/jiakun-zhao/skills-manager`) |
| `skill-manager`         | TAKEN — 1.5.2                                                                                                      |
| `skillsmgr`             | TAKEN — 0.11.8                                                                                                     |
| `skillmgr`              | TAKEN — 0.2.2                                                                                                      |
| `agent-skills-manager`  | TAKEN — 2.0.0                                                                                                      |
| `skills-manager-cli`    | TAKEN — 2026.11.4                                                                                                  |
| `skill-manager-cli`     | TAKEN — 1.0.2                                                                                                      |
| `agent-skill-manager`   | TAKEN — 2.24.0                                                                                                     |
| `skillsctl`             | TAKEN — 1.1.0                                                                                                      |
| `skillctl`              | TAKEN — 0.0.9                                                                                                      |
| `agent-skills`          | TAKEN — 1.0.4                                                                                                      |
| `agents-skills-manager` | FREE (404)                                                                                                         |
| `skills-control`        | FREE (404)                                                                                                         |
| `skills-manager-bin`    | FREE (404)                                                                                                         |
| `skills-manager-dev`    | FREE(404)                                                                                                          |
| `@skills-manager/cli`   | FREE (404) — scope ownership not checked/claimed                                                                   |

Consequence recorded for the parent decision: the working title
`skills-manager` is **not** available as an unscoped npm package name.
Plausible fallbacks found free on the check date are the less-obvious
`agents-skills-manager`, `skills-control`, `skills-manager-bin`, or a
scoped name under an owned scope; binary name need not equal package name,
but every obvious variant above is taken, so the choice likely needs a
distinctive coined name (not exhaustively searched here).

## 5. Mapping back to the spec's NEEDS CLARIFICATION items

### 5.1 Volatile-file exclusion list for the canonical tree hash

**Resolved as a proposal, ready for acceptance** (§3). The exact list,
framing, text/binary rule, sorting, and symlink/junction handling are
specified in §3.1–§3.3 and are clearly labelled proposed rules, not verified
host facts. The one upstream-verified anchor is the `computedHash` framing
and its narrower exclusion set; the expanded list (lockfiles, OS junk,
caches, `node_modules/`, `.git/`, `skills-lock.json`/`.skill-lock.json`) is
justified per-group in §3.2, and §3.4 keeps lock verification honest if the
parent accepts the expansion (two-hash rule). Remaining parent decisions:
accept/amend the list (hash identity depends on it), and accept the
`metadata.json` inheritance caveat.

### 5.2 Per-host placement paths and listing-budget constants

**Paths: resolved** for the documented roots of all five hosts (§1.1–§1.5,
summary matrix), including the Claude/Codex estimates, which are now
**verified and corrected/expanded**:

- Claude Code: `~/.claude/skills`, `<project>/.claude/skills` (ancestors to
  repo root); budget 1% (configurable) + 1,536-char per-entry cap +
  8,000-char unknown-window fallback — spec estimate confirmed.
- Codex: `~/.agents/skills`, `<project>/.agents/skills` (ancestors to repo
  root); budget 2% + 8,000-char fallback + ≤10,000-token custom cap —
  spec estimate confirmed, **plus** the 0.176.0 descriptions-omitted-by-
  default mode the estimator must handle.

**Budgets for Cursor and Gemini: still open.** No listing budget, cap, or
truncation constant is published in either host's official documentation
(searched as recorded in §1.4/§1.5); Gemini's docs describe injecting _all_
enabled skills' name+description. OpenCode is in the same position
(bonus finding). For these three hosts v1 should implement the budget
warning as _informational listing-cost reporting with no claimed threshold_
until a constant is verified — the spec's "configured budget" for them has
no verified value to configure from.

**Still open (decisions/probes, not lookup failures):**

1. **Codex-only placement root.** Source-verified but undocumented project
   `.codex/skills` (and deprecated user `$CODEX_HOME/skills`) would allow
   Codex-only toggling; documented `.agents/skills` cannot. Decide whether
   v1 writes Codex placements to `.codex/skills` (accepting undocumented-
   path risk, to be probe-tested against the installed Codex in Phase 1/2)
   or ships Codex project placements shared-root/all-or-nothing per FR-004.
2. **Cursor surface scope.** The manager's "Cursor" spans two surfaces with
   different roots (Agents Window `.cursor` vs Terminal UI `.grok`); only
   `~/.agents/skills` is common. Decide whether v1 targets the Agents
   Window roots (§1.6), the Terminal UI roots, or both.
3. **Gemini ancestor walk.** Whether workspace `.gemini/skills`/
   `.agents/skills` are discovered above cwd is undocumented; §1.6 assumes
   project-root placement only. Probe or accept the limitation.
4. **skills.sh search surface for a thin unauthenticated installer.** The
   documented v1 API needs Vercel OIDC (401 verified); the working legacy
   `/api/search` endpoint is undocumented. Decide the fallback order
   (e.g. legacy endpoint → `npx skills find` delegation → direct git fetch)
   before T018 is implemented.

### Sources index

- Claude Code: https://code.claude.com/docs/en/skills ·
  https://code.claude.com/docs/en/settings-reference ·
  https://code.claude.com/docs/en/env-vars
- Codex: https://developers.openai.com/codex/skills ·
  https://github.com/vercel-labs/skills/blob/main/docs/agents.md (skills-CLI
  agent table) ·
  https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/host_roots.rs ·
  https://github.com/openai/codex/blob/main/codex-rs/ext/skills/src/render.rs
- OpenCode: https://opencode.ai/docs/skills/ · https://opencode.ai/docs/config
- Cursor: https://cursor.com/docs/skills · https://cursor.com/docs/customize-cursor
- Gemini CLI: https://geminicli.com/docs/cli/skills/ ·
  https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/using-agent-skills.md ·
  https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/creating-skills.md
- Agent Skills specification: https://agentskills.io/specification
- skills.sh: https://skills.sh/docs/api · https://skills.sh/docs/cli ·
  https://github.com/vercel-labs/skills/blob/main/docs/commands.md ·
  https://github.com/vercel-labs/skills/blob/main/docs/agents.md ·
  https://github.com/vercel-labs/skills/blob/main/README.md (lock-hash algorithm)
- GitHub CLI: https://cli.github.com/manual/gh_skill ·
  https://cli.github.com/manual/gh_skill_install ·
  https://cli.github.com/manual/gh_skill_update ·
  https://cli.github.com/manual/gh_skill_publish ·
  https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/create-skills
- npm registry checks: `npm view <name> name version`, 2026-12-15 (§4)
