/**
 * Agent Host adapter contract (T009). Each host places skills in its own
 * native root; shared/compatibility roots are observation-only so per-host
 * toggling stays possible. Roots and budgets come from
 * docs/research/host-adapters.md (T001).
 */

export type HostId = "claude" | "codex" | "opencode" | "cursor" | "gemini";

/** Per-entry fields a host includes in its skill listing. */
export type HostListingField =
  "name" | "skillId" | "location" | "description" | "whenToUse";

/**
 * Default lists what the host renders out of the box. `withDescriptions`
 * is the opt-in mode for hosts that omit descriptions by default (Codex
 * 0.176.0+); when absent, it equals `defaultFields`.
 */
export type HostListingMode = "default" | "withDescriptions";

export interface HostListingModel {
  defaultFields: readonly HostListingField[];
  /** Fields used in `withDescriptions` mode; defaults to `defaultFields`. */
  withDescriptionsFields?: readonly HostListingField[];
  /** True when descriptions are listed in the default mode. */
  descriptionsByDefault: boolean;
  /** Fields whose combined text is subject to the per-entry cap. */
  cappedFields: readonly HostListingField[];
}

export interface HostBudget {
  /**
   * False when the host publishes no listing budget (treated as unknown).
   * Invariant: `verified === (fallbackChars !== undefined)`.
   */
  verified: boolean;
  /** Fraction of the model context window spent on the skill listing. */
  fractionOfContext?: number;
  /** Character budget used when the context window size is unknown. */
  fallbackChars?: number;
  /** Per-entry cap on description (plus `when_to_use` where applicable). */
  perEntryDescriptionCapChars?: number;
  /** Customisable cap in tokens, where the host exposes one. */
  maxCustomTokens?: number;
  /** Which fields the host renders per listing entry. */
  listing: HostListingModel;
  notes: string;
}

export interface AgentHostAdapter {
  id: HostId;
  label: string;
  /**
   * Roots cover documented top-level write/observation paths only. Conditional
   * or nested roots that are intentionally out of scope for v1 (for example
   * `$CODEX_HOME/skills`, Cursor nested repo roots, or OpenCode config
   * `skills` entries) are recorded in `notes`.
   */
  globalWriteRoot(homeDir: string): string;
  projectWriteRoot(projectDir: string): string;
  globalObservationRoots(homeDir: string): string[];
  projectObservationRoots(projectDir: string): string[];
  /** True when the global primary root is a shared root (`.agents/skills`). */
  globalRootShared: boolean;
  /** True when the project write root is a shared root (all-or-nothing). */
  projectRootShared: boolean;
  /**
   * Default hint that the global write root aliases the default Library
   * itself (Codex `~/.agents/skills`), so a global assignment is Library
   * membership and never a creatable placement target. When a configured
   * `libraryDir` is supplied, membership is resolved by comparing the root
   * against that directory instead of relying on this flag.
   */
  globalWriteRootIsLibrary: boolean;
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
  /**
   * True only for write facets that alias the configured Library directory
   * (resolved against `libraryDir` when supplied; otherwise the adapter's
   * default hint); placements under such a root are Library membership and
   * must not be created.
   */
  libraryMembership: boolean;
}
