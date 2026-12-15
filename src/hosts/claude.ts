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
  budget: {
    verified: true,
    fractionOfContext: 0.01,
    fallbackChars: 8000,
    perEntryDescriptionCapChars: 1536,
    notes:
      "1% of context by default (configurable); on overflow least-used descriptions are dropped, names kept.",
  },
  notes: [
    "No documented `.agents/skills` location; per-host placement needs links into the native roots.",
  ],
};
