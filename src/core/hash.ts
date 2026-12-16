import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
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

const EMPTY_TREE_HASH =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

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

interface CollectedFile {
  rel: string;
  abs: string;
}

async function walk(
  currentAbs: string,
  relDir: string,
  rootReal: string,
  ancestors: Set<string>,
  files: CollectedFile[],
  ignoredVolatile: string[],
  warnings: string[],
): Promise<void> {
  const entries = await readdir(currentAbs, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
    const abs = join(currentAbs, entry.name);
    const entryStat = await lstat(abs);

    if (entryStat.isSymbolicLink()) {
      let targetStat;
      try {
        targetStat = await stat(abs);
      } catch (error) {
        const code = errorCode(error);
        if (code === "ENOENT" || code === "ENOTDIR") {
          warnings.push(`broken link excluded from hash: ${rel}`);
          continue;
        }
        throw new Error(`failed to inspect symlink target: ${rel}`, {
          cause: error,
        });
      }
      const targetReal = await realpath(abs).catch((error: unknown) => {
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
      const dirReal = await realpath(abs);
      ancestors.add(dirReal);
      await walk(
        abs,
        rel,
        rootReal,
        ancestors,
        files,
        ignoredVolatile,
        warnings,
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

export async function hashTree(root: string): Promise<TreeHashResult> {
  const rootStat = await stat(root).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") {
      throw new Error(`hash root not found: ${root}`, { cause: error });
    }
    throw new Error(`failed to inspect hash root: ${root}`, { cause: error });
  });
  if (!rootStat.isDirectory()) {
    throw new Error(`hash root is not a directory: ${root}`);
  }
  const rootReal = await realpath(root).catch((error: unknown) => {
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
  );

  collected.sort((a, b) =>
    Buffer.compare(Buffer.from(a.rel, "utf8"), Buffer.from(b.rel, "utf8")),
  );

  const digest = createHash("sha256");
  const hashedFiles: HashedFile[] = [];
  for (const file of collected) {
    const fileReal = await realpath(file.abs).catch((error: unknown) => {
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
    const raw = await readFile(file.abs);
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
