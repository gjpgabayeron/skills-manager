/**
 * Shared CLI context: the terminal style singleton, the default Library
 * location, and the manager state paths. Every command module reads these
 * instead of re-deriving them.
 */

import { homedir } from "node:os";
import { join } from "node:path";

import {
  getStatePaths,
  resolveDataDir,
  type StatePaths,
} from "../state/paths.js";
import { detectStyle, type CliStyle } from "./style.js";

/** Terminal chrome for human output; plain when not framed (see style.ts). */
export const style: CliStyle = detectStyle();

/** Library directory: explicit override, else `<home>/.agents/skills`. */
export function resolveLibraryDir(
  homeDir: string,
  override: string | undefined,
): string {
  return override ?? join(homeDir, ".agents", "skills");
}

/** Home directory for flag defaults (the process user's home). */
export function defaultHomeDir(): string {
  return homedir();
}

/** Manager state paths under the resolved data directory. */
export function getPaths(): StatePaths {
  return getStatePaths(resolveDataDir());
}
