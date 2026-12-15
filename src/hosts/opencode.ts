import { join } from "node:path";
import type { AgentHostAdapter } from "./types.js";

export const opencodeAdapter: AgentHostAdapter = {
  id: "opencode",
  label: "OpenCode",
  globalWriteRoot: (homeDir) => join(homeDir, ".config", "opencode", "skills"),
  projectWriteRoot: (projectDir) => join(projectDir, ".opencode", "skills"),
  globalObservationRoots: (homeDir) => [
    join(homeDir, ".claude", "skills"),
    join(homeDir, ".agents", "skills"),
  ],
  projectObservationRoots: (projectDir) => [
    join(projectDir, ".claude", "skills"),
    join(projectDir, ".agents", "skills"),
  ],
  globalRootShared: false,
  projectRootShared: false,
  budget: {
    verified: false,
    notes:
      "No listing budget published; only ID+name+description are listed. Report totals informationally.",
  },
  notes: [
    "Skill ID is path-derived and case-sensitive; frontmatter name is a display label.",
    "Compatibility roots rank below native roots in precedence.",
  ],
};
