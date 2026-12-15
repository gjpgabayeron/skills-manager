import { claudeAdapter } from "./claude.js";
import { codexAdapter } from "./codex.js";
import { cursorAdapter } from "./cursor.js";
import { geminiAdapter } from "./gemini.js";
import { opencodeAdapter } from "./opencode.js";
import type { AgentHostAdapter, HostId, HostRootDescriptor } from "./types.js";

export const HOST_ADAPTERS: readonly AgentHostAdapter[] = [
  claudeAdapter,
  codexAdapter,
  opencodeAdapter,
  cursorAdapter,
  geminiAdapter,
];

export function getHostAdapter(id: string): AgentHostAdapter {
  const adapter = HOST_ADAPTERS.find((candidate) => candidate.id === id);
  if (adapter === undefined) {
    throw new Error(`unknown agent host: ${id}`);
  }
  return adapter;
}

export interface ResolvedHostRoots {
  globalWriteRoot: string;
  projectWriteRoot: string | null;
  globalObservationRoots: string[];
  projectObservationRoots: string[];
}

export function resolveHostRoots(
  adapter: AgentHostAdapter,
  dirs: { homeDir: string; projectDir?: string },
): ResolvedHostRoots {
  return {
    globalWriteRoot: adapter.globalWriteRoot(dirs.homeDir),
    projectWriteRoot:
      dirs.projectDir === undefined
        ? null
        : adapter.projectWriteRoot(dirs.projectDir),
    globalObservationRoots: adapter.globalObservationRoots(dirs.homeDir),
    projectObservationRoots:
      dirs.projectDir === undefined
        ? []
        : adapter.projectObservationRoots(dirs.projectDir),
  };
}

/**
 * Every root facet worth observing for discovery: each adapter's write and
 * observation roots, global and (when given) project. The same physical
 * root may appear under several hosts; callers dedupe by path.
 */
export function hostRootDescriptors(dirs: {
  homeDir: string;
  projectDir?: string;
}): HostRootDescriptor[] {
  const descriptors: HostRootDescriptor[] = [];
  for (const adapter of HOST_ADAPTERS) {
    descriptors.push({
      hostId: adapter.id,
      scope: "global",
      kind: "write",
      root: adapter.globalWriteRoot(dirs.homeDir),
    });
    for (const root of adapter.globalObservationRoots(dirs.homeDir)) {
      descriptors.push({
        hostId: adapter.id,
        scope: "global",
        kind: "observation",
        root,
      });
    }
    if (dirs.projectDir !== undefined) {
      descriptors.push({
        hostId: adapter.id,
        scope: "project",
        kind: "write",
        root: adapter.projectWriteRoot(dirs.projectDir),
      });
      for (const root of adapter.projectObservationRoots(dirs.projectDir)) {
        descriptors.push({
          hostId: adapter.id,
          scope: "project",
          kind: "observation",
          root,
        });
      }
    }
  }
  return descriptors;
}

export type { AgentHostAdapter, HostId, HostRootDescriptor };
