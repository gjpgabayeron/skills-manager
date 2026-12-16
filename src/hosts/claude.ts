import { join } from "node:path";
import type { AgentHostAdapter } from "./types.js";

export const claudeAdapter: AgentHostAdapter = {
  id: "claude",
  label: "Claude Code",
  globalWriteRoot: (homeDir) => join(homeDir, ".claude", "skills"),
  projectWriteRoot: (projectDir) => join(projectDir, ".claude", "skills"),
  globalObservationRoots: () => [],
  projectObservationRoots: () => [],
  globalRootShared: false,
  projectRootShared: false,
  globalWriteRootIsLibrary: false,
  budget: {
    verified: true,
    fractionOfContext: 0.01,
    fallbackChars: 8000,
    perEntryDescriptionCapChars: 1536,
    listing: {
      defaultFields: ["name", "description", "whenToUse"],
      descriptionsByDefault: true,
      cappedFields: ["description", "whenToUse"],
    },
    notes:
      "1% of context by default (configurable); on overflow least-used descriptions are dropped, names kept. Combined description+when_to_use is capped at 1,536 chars per entry.",
  },
  notes: [
    "No documented `.agents/skills` location; per-host placement needs links into the native roots.",
    "Nested `<subdir>/.claude/skills`, `--add-dir`, plugin, enterprise, and claude.ai-synced roots are intentionally out of scope for v1 observation discovery.",
  ],
};
