import { join } from "node:path";
import type { AgentHostAdapter } from "./types.js";

export const geminiAdapter: AgentHostAdapter = {
  id: "gemini",
  label: "Gemini CLI",
  // Write the native root, never the `.agents/skills` alias: within a tier
  // the alias wins, so an alias placement would shadow the native one.
  globalWriteRoot: (homeDir) => join(homeDir, ".gemini", "skills"),
  projectWriteRoot: (projectDir) => join(projectDir, ".gemini", "skills"),
  globalObservationRoots: (homeDir) => [join(homeDir, ".agents", "skills")],
  projectObservationRoots: (projectDir) => [
    join(projectDir, ".agents", "skills"),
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
      "No listing budget documented; name+description of all enabled skills are injected at session start.",
  },
  notes: [
    "`.agents/skills` alias beats `.gemini/skills` within the same tier (observation-only here).",
    "Whether workspace skills walk ancestors to a repo root is unverified; v1 observes the project root only.",
  ],
};
