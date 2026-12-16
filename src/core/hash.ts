import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

/**
 * Canonical tree hashing (`sm-tree-sha256-v1`), adopted from the upstream
 * `skills` CLI `computedHash` framing with the expanded volatile-exclusion
 * list accepted on 2026-12-15. See docs/research/host-adapters.md §3.
 */

const EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  "__pypackages__",
  ".venv",
  "venv",
  ".tox",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".cache",
  ".turbo",
  ".parcel-cache",
  ".next",
  ".nuxt",
  ".svelte-kit",
  "coverage",
  ".nyc_output",
  ".idea",
]);

const EXCLUDED_FILES = new Set([
  "metadata.json",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "poetry.lock",
  "Pipfile.lock",
  "uv.lock",
  "composer.lock",
  "Gemfile.lock",
  "Cargo.lock",
  "go.sum",
  "skills-lock.json",
  ".skill-lock.json",
  ".DS_Store",
  "Thumbs.db",
  "ehthumbs.db",
  "desktop.ini",
  ".eslintcache",
]);

const EXCLUDED_SUFFIXES = [
  ".pyc",
  ".pyo",
  ".swp",
  ".swo",
  ".tmp",
  ".temp",
  ".tsbuildinfo",
];

function isExcludedFile(name: string): boolean {
  if (EXCLUDED_FILES.has(name)) return true;
  if (name.endsWith("~")) return true;
  return EXCLUDED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Whether a directory name is volatile-excluded at any depth (T003 list). */
export function isVolatileDirName(name: string): boolean {
  return EXCLUDED_DIRS.has(name);
}

/** Whether a file name is volatile-excluded at any depth (T003 list). */
export function isVolatileFileName(name: string): boolean {
  return isExcludedFile(name);
}

export interface HashedFile {
  /** Relative path with `/` separators on every OS. */
  path: string;
  /** Byte length after CRLF normalization. */
  size: number;
}

export interface TreeHashResult {
  hash: string;
  files: HashedFile[];
  /** Relative paths excluded as volatile (listed, never silent). */
  ignoredVolatile: string[];
  /** Non-fatal problems, e.g. broken or escaping links. */
  warnings: string[];
}

export interface HashFileHandle {
  readFile(): Promise<Buffer>;
  close(): Promise<void>;
}

/** Optional filesystem seams used by tests to exercise error branches. */
export interface HashTreeDeps {
  stat?: (path: string) => Promise<Stats>;
  lstat?: (path: string) => Promise<Stats>;
  realpath?: (path: string) => Promise<string>;
  readdir?: (path: string) => Promise<Dirent[]>;
  open?: (path: string, flags: number) => Promise<HashFileHandle>;
}

interface ResolvedHashDeps {
  stat: (path: string) => Promise<Stats>;
  lstat: (path: string) => Promise<Stats>;
  realpath: (path: string) => Promise<string>;
  readdir: (path: string) => Promise<Dirent[]>;
  open: (path: string, flags: number) => Promise<HashFileHandle>;
}

function resolveDeps(deps: HashTreeDeps): ResolvedHashDeps {
  return {
    stat: deps.stat ?? ((path: string) => stat(path)),
    lstat: deps.lstat ?? ((path: string) => lstat(path)),
    realpath: deps.realpath ?? ((path: string) => realpath(path)),
    readdir:
      deps.readdir ??
      ((path: string) => readdir(path, { withFileTypes: true })),
    open:
      deps.open ??
      (async (path: string, flags: number) => {
        const handle = await open(path, flags);
        return {
          readFile: () => handle.readFile(),
          close: () => handle.close(),
        };
      }),
  };
}

const EMPTY_TREE_HASH =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/**
 * Open the resolved path without following a final symlink where the
 * platform supports it (POSIX `O_NOFOLLOW`). Combined with reading through
 * the handle, this narrows the R-002 validation/read race; an intermediate
 * directory swap or non-POSIX platform can still race between realpath and
 * open because Node exposes no portable openat-style segment walk. Content
 * changing between walk and read remains an accepted snapshot race.
 */
const READ_FLAGS =
  process.platform === "win32"
    ? fsConstants.O_RDONLY
    : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW;

function normalizeCrlf(content: Buffer): Buffer {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < content.length - 1; i++) {
    if (content[i] === 0x0d && content[i + 1] === 0x0a) {
      parts.push(content.subarray(start, i), Buffer.from([0x0a]));
      start = i + 2;
      i++;
    }
  }
  if (parts.length === 0) return content;
  parts.push(content.subarray(start));
  return Buffer.concat(parts);
}

function isInside(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + sep);
}

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
}

/** Whether an fs error means the path (or a target) does not exist. */
export function isMissingPathError(error: unknown): boolean {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

interface CollectedFile {
  rel: string;
  abs: string;
}

async function readHashedFile(
  file: CollectedFile,
  fileReal: string,
  deps: ResolvedHashDeps,
): Promise<Buffer> {
  try {
    const handle = await deps.open(fileReal, READ_FLAGS);
    try {
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw new Error(`failed to read file during hash: ${file.rel}`, {
      cause: error,
    });
  }
}

async function walk(
  currentAbs: string,
  relDir: string,
  rootReal: string,
  ancestors: Set<string>,
  files: CollectedFile[],
  ignoredVolatile: string[],
  warnings: string[],
  deps: ResolvedHashDeps,
): Promise<void> {
  const entries = await deps.readdir(currentAbs);
  for (const entry of entries) {
    const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
    const abs = join(currentAbs, entry.name);
    const entryStat = await deps.lstat(abs);

    if (entryStat.isSymbolicLink()) {
      let targetStat;
      try {
        targetStat = await deps.stat(abs);
      } catch (error) {
        if (isMissingPathError(error)) {
          warnings.push(`broken link excluded from hash: ${rel}`);
          continue;
        }
        throw new Error(`failed to inspect symlink target: ${rel}`, {
          cause: error,
        });
      }
      const targetReal = await deps.realpath(abs).catch((error: unknown) => {
        throw new Error(`failed to resolve symlink target: ${rel}`, {
          cause: error,
        });
      });
      if (!isInside(rootReal, targetReal)) {
        warnings.push(`link escapes skill folder, excluded: ${rel}`);
        continue;
      }
      if (targetStat.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) {
          ignoredVolatile.push(rel);
          continue;
        }
        if (ancestors.has(targetReal)) {
          warnings.push(`link loop excluded from hash: ${rel}`);
          continue;
        }
        ancestors.add(targetReal);
        await walk(
          abs,
          rel,
          rootReal,
          ancestors,
          files,
          ignoredVolatile,
          warnings,
          deps,
        );
        ancestors.delete(targetReal);
      } else if (targetStat.isFile()) {
        if (isExcludedFile(entry.name)) {
          ignoredVolatile.push(rel);
        } else {
          files.push({ rel, abs });
        }
      }
      continue;
    }

    if (entryStat.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        ignoredVolatile.push(rel);
        continue;
      }
      const dirReal = await deps.realpath(abs);
      ancestors.add(dirReal);
      await walk(
        abs,
        rel,
        rootReal,
        ancestors,
        files,
        ignoredVolatile,
        warnings,
        deps,
      );
      ancestors.delete(dirReal);
      continue;
    }

    if (entryStat.isFile()) {
      if (isExcludedFile(entry.name)) {
        ignoredVolatile.push(rel);
      } else {
        files.push({ rel, abs });
      }
    }
  }
}

export async function hashTree(
  root: string,
  inputDeps: HashTreeDeps = {},
): Promise<TreeHashResult> {
  const deps = resolveDeps(inputDeps);
  const rootStat = await deps.stat(root).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") {
      throw new Error(`hash root not found: ${root}`, { cause: error });
    }
    throw new Error(`failed to inspect hash root: ${root}`, { cause: error });
  });
  if (!rootStat.isDirectory()) {
    throw new Error(`hash root is not a directory: ${root}`);
  }
  const rootReal = await deps.realpath(root).catch((error: unknown) => {
    throw new Error(`failed to resolve hash root: ${root}`, { cause: error });
  });
  const collected: CollectedFile[] = [];
  const ignoredVolatile: string[] = [];
  const warnings: string[] = [];
  await walk(
    root,
    "",
    rootReal,
    new Set([rootReal]),
    collected,
    ignoredVolatile,
    warnings,
    deps,
  );

  collected.sort((a, b) =>
    Buffer.compare(Buffer.from(a.rel, "utf8"), Buffer.from(b.rel, "utf8")),
  );

  const digest = createHash("sha256");
  const hashedFiles: HashedFile[] = [];
  for (const file of collected) {
    const fileReal = await deps.realpath(file.abs).catch((error: unknown) => {
      throw new Error(`failed to resolve file during hash: ${file.rel}`, {
        cause: error,
      });
    });
    if (!isInside(rootReal, fileReal)) {
      warnings.push(
        `link escapes skill folder at read time, excluded: ${file.rel}`,
      );
      continue;
    }
    const raw = await readHashedFile(file, fileReal, deps);
    const isText = !raw.includes(0);
    const content = isText ? normalizeCrlf(raw) : raw;
    digest.update(Buffer.from(file.rel, "utf8"));
    digest.update(Buffer.from([0]));
    digest.update(Buffer.from(String(content.length), "ascii"));
    digest.update(Buffer.from([0]));
    digest.update(content);
    hashedFiles.push({ path: file.rel, size: content.length });
  }

  return {
    hash: collected.length === 0 ? EMPTY_TREE_HASH : digest.digest("hex"),
    files: hashedFiles,
    ignoredVolatile: ignoredVolatile.sort(),
    warnings: warnings.sort(),
  };
}
