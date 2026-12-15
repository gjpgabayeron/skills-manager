/**
 * Agent Host adapter contract (T009). Each host places skills in its own
 * native root; shared/compatibility roots are observation-only so per-host
 * toggling stays possible. Roots and budgets come from
 * docs/research/host-adapters.md (T001).
 */

export type HostId = "claude" | "codex" | "opencode" | "cursor" | "gemini";

export interface HostBudget {
  /** False when the host publishes no listing budget (treated as unknown). */
  verified: boolean;
  /** Fraction of the model context window spent on the skill listing. */
  fractionOfContext?: number;
  /** Character budget used when the context window size is unknown. */
  fallbackChars?: number;
  /** Per-entry cap on description (plus `when_to_use` where applicable). */
  perEntryDescriptionCapChars?: number;
  /** Customisable cap in tokens, where the host exposes one. */
  maxCustomTokens?: number;
  notes: string;
}

export interface AgentHostAdapter {
  id: HostId;
  label: string;
  globalWriteRoot(homeDir: string): string;
  projectWriteRoot(projectDir: string): string;
  globalObservationRoots(homeDir: string): string[];
  projectObservationRoots(projectDir: string): string[];
  /** True when the global primary root is a shared root (`.agents/skills`). */
  globalRootShared: boolean;
  /** True when the project write root is a shared root (all-or-nothing). */
  projectRootShared: boolean;
  budget: HostBudget;
  notes: readonly string[];
}

export type HostRootScope = "global" | "project";
export type HostRootKind = "write" | "observation";

export interface HostRootDescriptor {
  hostId: HostId;
  scope: HostRootScope;
  kind: HostRootKind;
  root: string;
}
