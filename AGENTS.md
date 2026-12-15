# Agent instructions

## Git handoff rule (binding)

**Agents never commit or push in this repository.**

An agent must not run `git commit`, `git push`, amend commits, create or
delete tags, or alter remotes. The maintainer reviews and owns every commit,
push, and tag.

An agent may:

- Edit files.
- Stage only the intended files with `git add` (never stage the private,
  gitignored `.handoff-context.local.md`, dependencies under `node_modules/`,
  or unrelated changes).
- Inspect `git status --short` and `git diff --cached` to verify exactly
  what is staged.
- Run the validation gates in `AUTHORING.md` §7.

When the work is ready, the agent stops, reports the staged files, and
suggests **exactly one commit title, with no body or footer**:

```text
<type>(<scope>): <lowercase imperative subject>
```

Title requirements (enforced locally by commitlint via Husky):

- A scope is required, lowercase kebab-case — typically the skill name
  (e.g. `write-safe-powershell`) or an area such as `repo`, `authoring`,
  `docs`, or `ci`.
- Subject is a concise lowercase imperative phrase, no trailing period,
  header ≤ 72 characters.
- No commit body and no footer — the suggested title is the whole message.

Example: `feat(write-safe-powershell): add initial skill`

Never bypass commitlint/Husky (e.g. `--no-verify`) to force a commit
through; if a title fails lint, suggest a corrected title instead.
