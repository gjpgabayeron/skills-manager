import { access, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { hashTree } from "./hash.js";

/**
 * Read-only Library scan: one inventory entry per skill folder in the
 * Library root, identified by canonical content hash. Never writes.
 * Provenance and host-placement detail arrive with the Phase 2 adapters
 * and lockfile reading; Phase 1 reports hash identity and file counts.
 *
 * Scans fail fast: any non-staging child that cannot be inspected (broken
 * symlink, permission or IO error) rejects the whole scan with an explicit
 * error naming the entry so the operator repairs it rather than receiving a
 * silently partial inventory (R-001). Non-directory children are deliberately
 * skipped because only directories can be skill folders (R-002).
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
 * The naming/predicate helpers and the shared staging parser used by stale
 * cleanup all derive from one format so writer, scanner, and cleanup cannot
 * drift apart (SM-003, R-004).
 */
const STAGING_INFIX = ".staging-";
const STAGING_SUFFIX = /^(\d+)-(\d+)$/;

export interface StagingNameParts {
  base: string;
  pid: number;
  timestamp: number;
}

/** Build `<base>.staging-<pid>-<timestamp>`. */
export function stagingName(
  base: string,
  pid: number,
  timestamp: number,
): string {
  return `${base}${STAGING_INFIX}${String(pid)}-${String(timestamp)}`;
}

/** Prefix shared by all staging entries for `<base>`. */
export function stagingPrefix(base: string): string {
  return `${base}${STAGING_INFIX}`;
}

/** Parse `<base>.staging-<pid>-<timestamp>`; null when not a staging name. */
export function parseStagingName(entryName: string): StagingNameParts | null {
  const markerIndex = entryName.lastIndexOf(STAGING_INFIX);
  if (markerIndex <= 0) return null;
  const match = STAGING_SUFFIX.exec(
    entryName.slice(markerIndex + STAGING_INFIX.length),
  );
  if (!match) return null;
  const pid = Number(match[1]);
  const timestamp = Number(match[2]);
  if (!Number.isInteger(pid) || !Number.isInteger(timestamp)) return null;
  return { base: entryName.slice(0, markerIndex), pid, timestamp };
}

/** Prefix for Library staging directories of one skill name. */
export function libraryStagingPrefix(name: string): string {
  return stagingPrefix(`.${name}`);
}

/** Build a Library staging directory name for one operation. */
export function libraryStagingName(
  name: string,
  pid: number,
  timestamp: number,
): string {
  return stagingName(`.${name}`, pid, timestamp);
}

/** Whether a Library child name is a staging directory. */
export function isStagingDirName(name: string): boolean {
  const parsed = parseStagingName(name);
  return (
    parsed !== null && parsed.base.startsWith(".") && parsed.base.length > 1
  );
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
}

export interface ScanLibraryDeps {
  stat?: (path: string) => Promise<{ isDirectory(): boolean }>;
  access?: (path: string) => Promise<void>;
  realpath?: (path: string) => Promise<string>;
}

async function isDirectoryOrThrow(
  path: string,
  statFn: (path: string) => Promise<{ isDirectory(): boolean }>,
): Promise<boolean> {
  try {
    return (await statFn(path)).isDirectory();
  } catch (error) {
    throw new Error(`failed to inspect library entry: ${path}`, {
      cause: error,
    });
  }
}

async function hasSkillFile(
  dir: string,
  accessFn: (path: string) => Promise<void>,
): Promise<boolean> {
  try {
    await accessFn(join(dir, "SKILL.md"));
    return true;
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw new Error(`failed to inspect SKILL.md in ${dir}`, { cause: error });
  }
}

export async function scanLibrary(
  libraryRoot: string,
  deps: ScanLibraryDeps = {},
): Promise<SkillInventoryEntry[]> {
  const statFn = deps.stat ?? ((path: string) => stat(path));
  const accessFn = deps.access ?? ((path: string) => access(path));
  const realpathFn = deps.realpath ?? ((path: string) => realpath(path));
  const rootStat = await statFn(libraryRoot).catch((error: unknown) => {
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
    if (!(await isDirectoryOrThrow(childPath, statFn))) continue;
    const result = await hashTree(childPath);
    const warnings = [...result.warnings];
    if (!(await hasSkillFile(childPath, accessFn))) {
      warnings.push("missing SKILL.md");
    }
    let targetPath: string | undefined;
    try {
      targetPath = await realpathFn(childPath);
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
