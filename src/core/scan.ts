import { access, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { hashTree } from "./hash.js";

/**
 * Read-only Library scan: one inventory entry per skill folder in the
 * Library root, identified by canonical content hash. Never writes.
 * Provenance and host-placement detail arrive with the Phase 2 adapters
 * and lockfile reading; Phase 1 reports hash identity and file counts.
 */

export interface SkillInventoryEntry {
  /** Folder name — a mutable label, never identity. */
  name: string;
  path: string;
  /** Physical folder this path resolves to, for cross-root dedupe. */
  targetPath?: string;
  hash: string;
  fileCount: number;
  ignoredVolatile: string[];
  warnings: string[];
}

/** Library staging directories (`.name.staging-pid-time`) are never skills. */
const STAGING_DIR_NAME = /^\..+\.staging-\d+-\d+$/;

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function hasSkillFile(dir: string): Promise<boolean> {
  try {
    await access(join(dir, "SKILL.md"));
    return true;
  } catch {
    return false;
  }
}

export async function scanLibrary(
  libraryRoot: string,
): Promise<SkillInventoryEntry[]> {
  const rootStat = await stat(libraryRoot).catch(() => undefined);
  if (rootStat === undefined) {
    throw new Error(
      `library not found: ${libraryRoot} — create it or pass --library <path>`,
    );
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`library is not a directory: ${libraryRoot}`);
  }

  const dirents = await readdir(libraryRoot, { withFileTypes: true });
  const entries: SkillInventoryEntry[] = [];
  for (const dirent of dirents) {
    if (STAGING_DIR_NAME.test(dirent.name)) continue;
    const childPath = join(libraryRoot, dirent.name);
    if (!(await isDirectory(childPath))) continue;
    const result = await hashTree(childPath);
    const warnings = [...result.warnings];
    if (!(await hasSkillFile(childPath))) {
      warnings.push("missing SKILL.md");
    }
    entries.push({
      name: dirent.name,
      path: childPath,
      targetPath: await realpath(childPath).catch(() => childPath),
      hash: result.hash,
      fileCount: result.files.length,
      ignoredVolatile: result.ignoredVolatile,
      warnings,
    });
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return entries;
}
