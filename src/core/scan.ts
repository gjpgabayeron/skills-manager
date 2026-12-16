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

/**
 * Library staging directories (`.name.staging-pid-time`) are never skills.
 * The predicate and the name builder live together so the writer and this
 * scanner cannot drift apart (SM-003).
 */
const STAGING_DIR_NAME = /^\..+\.staging-\d+-\d+$/;

/** Build a Library staging directory name for one operation. */
export function libraryStagingName(
  name: string,
  pid: number,
  timestamp: number,
): string {
  return `.${name}.staging-${String(pid)}-${String(timestamp)}`;
}

/** Whether a Library child name is a staging directory. */
export function isStagingDirName(name: string): boolean {
  return STAGING_DIR_NAME.test(name);
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
}

async function isDirectoryOrThrow(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    throw new Error(`failed to inspect library entry: ${path}`, {
      cause: error,
    });
  }
}

async function hasSkillFile(dir: string): Promise<boolean> {
  try {
    await access(join(dir, "SKILL.md"));
    return true;
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw new Error(`failed to inspect SKILL.md in ${dir}`, { cause: error });
  }
}

export async function scanLibrary(
  libraryRoot: string,
): Promise<SkillInventoryEntry[]> {
  const rootStat = await stat(libraryRoot).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") {
      throw new Error(
        `library not found: ${libraryRoot} — create it or pass --library <path>`,
        { cause: error },
      );
    }
    throw new Error(`failed to inspect library root: ${libraryRoot}`, {
      cause: error,
    });
  });
  if (!rootStat.isDirectory()) {
    throw new Error(`library is not a directory: ${libraryRoot}`);
  }

  const dirents = await readdir(libraryRoot, { withFileTypes: true });
  const entries: SkillInventoryEntry[] = [];
  for (const dirent of dirents) {
    if (isStagingDirName(dirent.name)) continue;
    const childPath = join(libraryRoot, dirent.name);
    if (!(await isDirectoryOrThrow(childPath))) continue;
    const result = await hashTree(childPath);
    const warnings = [...result.warnings];
    if (!(await hasSkillFile(childPath))) {
      warnings.push("missing SKILL.md");
    }
    let targetPath: string | undefined;
    try {
      targetPath = await realpath(childPath);
    } catch (error) {
      warnings.push(
        `target path unresolved: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    entries.push({
      name: dirent.name,
      path: childPath,
      ...(targetPath !== undefined ? { targetPath } : {}),
      hash: result.hash,
      fileCount: result.files.length,
      ignoredVolatile: result.ignoredVolatile,
      warnings,
    });
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return entries;
}
