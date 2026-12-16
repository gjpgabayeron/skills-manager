import { join } from "node:path";
import type { AgentHostAdapter } from "./types.js";

export const cursorAdapter: AgentHostAdapter = {
  id: "cursor",
  label: "Cursor",
  globalWriteRoot: (homeDir) => join(homeDir, ".cursor", "skills"),
  projectWriteRoot: (projectDir) => join(projectDir, ".cursor", "skills"),
  globalObservationRoots: (homeDir) => [
    join(homeDir, ".agents", "skills"),
    join(homeDir, ".claude", "skills"),
    join(homeDir, ".codex", "skills"),
  ],
  projectObservationRoots: (projectDir) => [
    join(projectDir, ".agents", "skills"),
    join(projectDir, ".claude", "skills"),
    join(projectDir, ".codex", "skills"),
  ],
  globalRootShared: false,
  projectRootShared: false,
  globalWriteRootIsLibrary: false,
  budget: {
    verified: false,
    listing: {
      defaultFields: ["name", "description"],
      descriptionsByDefault: true,
      cappedFields: ["description"],
    },
    notes:
      "No listing budget published; discovery is description-driven. Report totals informationally.",
  },
  notes: [
    "v1 targets the Agents Window/editor surface (`.cursor` roots).",
    "Terminal UI (`.grok`) roots are out of scope pending a surface decision.",
    "`.agents/skills` is a documented shared root and the only cross-surface global root.",
    "Nested repo-wide `<subdir>/.cursor/skills` and `.agents/skills` roots are intentionally out of scope for v1 observation discovery; only top-level project roots are observed.",
  ],
};
