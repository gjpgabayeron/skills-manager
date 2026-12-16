import { join } from "node:path";
import type { AgentHostAdapter } from "./types.js";

/**
 * Deprecated but still loaded by Codex (source-verified in
 * `host_roots.rs`, undocumented in user docs). Kept observation-only until
 * a runtime probe confirms Codex-only placement there is safe.
 */
export const codexDeprecatedGlobalRoot = (homeDir: string): string =>
  join(homeDir, ".codex", "skills");

export const codexDeprecatedProjectRoot = (projectDir: string): string =>
  join(projectDir, ".codex", "skills");

export const codexAdapter: AgentHostAdapter = {
  id: "codex",
  label: "Codex",
  // The Library itself is Codex's documented global root.
  globalWriteRoot: (homeDir) => join(homeDir, ".agents", "skills"),
  // Documented project root is the shared `.agents/skills`: all-or-nothing.
  projectWriteRoot: (projectDir) => join(projectDir, ".agents", "skills"),
  globalObservationRoots: (homeDir) => [codexDeprecatedGlobalRoot(homeDir)],
  projectObservationRoots: (projectDir) => [
    codexDeprecatedProjectRoot(projectDir),
  ],
  globalRootShared: true,
  projectRootShared: true,
  globalWriteRootIsLibrary: true,
  budget: {
    verified: true,
    fractionOfContext: 0.02,
    fallbackChars: 8000,
    perEntryDescriptionCapChars: 1024,
    maxCustomTokens: 10000,
    listing: {
      defaultFields: ["name", "location"],
      withDescriptionsFields: ["name", "location", "description"],
      descriptionsByDefault: false,
      cappedFields: ["description"],
    },
    notes:
      "2% of context for names+locations; from 0.176.0 descriptions are omitted from the initial list by default and can be restored via features.omit_skill_descriptions=false. Catalog descriptions truncate at 1,024 chars.",
  },
  notes: [
    "`~/.agents/skills` is the Library itself: global Codex projection is Library membership, not a creatable placement.",
    "`.agents/skills` is shared with Cursor/Gemini/OpenCode readers; cannot be toggled Codex-only through it.",
    "Project `.codex/skills` is the only candidate Codex-only root; pending runtime probe before any write use.",
    "Conditional `$CODEX_HOME/skills` (non-default Codex home), POSIX admin `/etc/codex/skills`, and bundled SYSTEM roots are intentionally out of scope for v1 observation discovery; only the default `~/.codex/skills` and `<project>/.codex/skills` are observed.",
  ],
};
