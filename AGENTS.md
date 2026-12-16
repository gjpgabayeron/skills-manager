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

## Audit document commit pairing (binding)

Audit documents under `docs/audits/` are historical evidence snapshots, not
trackers. Pair them with the change they justify whenever the same work
cycle both records the finding and fixes it:

- When an audit or re-audit produces findings that are fixed in the same
  work cycle, stage the audit document together with the code and test
  changes, and suggest one commit titled for the fix (for example
  `fix(import): wire managed state and revision-aware provenance`).
- Use a standalone `docs(audit)` commit only when the audit itself is the
  deliverable for that cycle (for example a `SOUND` re-audit with no code
  changes) or when the maintainer deliberately records the report before
  deciding on a fix.
- When a verification re-audit finds residuals that are fixed in the same
  cycle, pair the re-audit document with the residual-fix commit.
- Never rewrite, amend, squash, or rebase existing commits to regroup audit
  documents with older fixes. Existing snapshots are immutable; follow-up
  audits use new dated documents.
- Bundling changes the commit title, not the handoff rule: still suggest
  exactly one `<type>(<scope>): <lowercase imperative subject>` title with
  no body or footer.
