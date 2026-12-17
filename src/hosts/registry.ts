import { realpathSync } from "node:fs";
import { resolve } from "node:path";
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

/**
 * Single source of declared host IDs for consumers that need the list;
 * derived from the adapter registry so it cannot drift from HOST_ADAPTERS.
 */
export const HOST_IDS: readonly HostId[] = HOST_ADAPTERS.map(
  (adapter) => adapter.id,
);

export function getHostAdapter(id: string): AgentHostAdapter {
  const adapter = HOST_ADAPTERS.find((candidate) => candidate.id === id);
  if (adapter === undefined) {
    throw new Error(`unknown agent host: ${id}`);
  }
  return adapter;
}

export interface ResolvedHostRoots {
  globalWriteRoot: string;
  globalWriteRootIsLibrary: boolean;
  projectWriteRoot: string | null;
  globalObservationRoots: string[];
  projectObservationRoots: string[];
}

export interface ResolveHostRootsDirs {
  homeDir: string;
  projectDir?: string;
  /**
   * Configured Library directory. When given, a global write root is Library
   * membership only when it resolves to this directory; when omitted, the
   * adapter's `globalWriteRootIsLibrary` default hint applies.
   */
  libraryDir?: string;
}

function comparableRoot(path: string): string {
  const resolved = resolve(path);
  let physical = resolved;
  try {
    physical = realpathSync.native(resolved);
  } catch {
    // Non-existent paths fall back to lexical resolution; existing aliases
    // (symlinks, junctions, short names) resolve to the same physical path.
  }
  return process.platform === "win32" ? physical.toLowerCase() : physical;
}

function rootsAlias(left: string, right: string): boolean {
  return comparableRoot(left) === comparableRoot(right);
}

export function resolveHostRoots(
  adapter: AgentHostAdapter,
  dirs: ResolveHostRootsDirs,
): ResolvedHostRoots {
  const globalWriteRoot = adapter.globalWriteRoot(dirs.homeDir);
  const globalWriteRootIsLibrary =
    dirs.libraryDir !== undefined
      ? rootsAlias(globalWriteRoot, dirs.libraryDir)
      : adapter.globalWriteRootIsLibrary;
  return {
    globalWriteRoot,
    globalWriteRootIsLibrary,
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
 * root may appear under several hosts; callers dedupe by path. Write facets
 * that alias the Library (resolved against `libraryDir` when supplied)
 * carry `libraryMembership: true`.
 */
export function hostRootDescriptors(
  dirs: ResolveHostRootsDirs,
): HostRootDescriptor[] {
  const descriptors: HostRootDescriptor[] = [];
  for (const adapter of HOST_ADAPTERS) {
    const resolved = resolveHostRoots(adapter, dirs);
    descriptors.push({
      hostId: adapter.id,
      scope: "global",
      kind: "write",
      root: resolved.globalWriteRoot,
      libraryMembership: resolved.globalWriteRootIsLibrary,
    });
    for (const root of resolved.globalObservationRoots) {
      descriptors.push({
        hostId: adapter.id,
        scope: "global",
        kind: "observation",
        root,
        libraryMembership: false,
      });
    }
    if (dirs.projectDir !== undefined && resolved.projectWriteRoot !== null) {
      descriptors.push({
        hostId: adapter.id,
        scope: "project",
        kind: "write",
        root: resolved.projectWriteRoot,
        libraryMembership: false,
      });
      for (const root of resolved.projectObservationRoots) {
        descriptors.push({
          hostId: adapter.id,
          scope: "project",
          kind: "observation",
          root,
          libraryMembership: false,
        });
      }
    }
  }
  return descriptors;
}

export type { AgentHostAdapter, HostId, HostRootDescriptor };
