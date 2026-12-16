import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { isVolatileDirName, isVolatileFileName } from "./hash.js";

/**
 * Built-in security flag heuristics (T021, FR-020). Flag-only in v1:
 * findings never block by themselves except that high-risk results require
 * explicit acknowledgement before an install/update apply proceeds.
 */

export type SecuritySeverity = "high" | "medium" | "low";

export type SecurityFlagKind =
  | "dynamic-execution"
  | "broad-allowed-tools"
  | "bash-grant"
  | "bundled-script"
  | "network-url"
  | "external-instruction";

export interface SecurityFlag {
  kind: SecurityFlagKind;
  severity: SecuritySeverity;
  file: string;
  detail: string;
}

export interface ScanSkipCounts {
  /** Files skipped as binary (NUL byte present). */
  binary: number;
  /** Files skipped as larger than the text scan limit. */
  oversize: number;
  /** Symlinks whose target could not be stat'd. */
  brokenLinks: number;
  /** Symlinks whose target resolves outside the scanned root. */
  escapingLinks: number;
  /** Symlinks whose target could be stat'd but not realpath-resolved. */
  unresolvableLinks: number;
}

export interface SecurityScanResult {
  flags: SecurityFlag[];
  highRisk: boolean;
  counts: Partial<Record<SecurityFlagKind, number>>;
  /**
   * False when part of the tree could not be scanned (unreadable entries or
   * the flag cap was hit). Gates must treat an incomplete scan as requiring
   * acknowledgement.
   */
  complete: boolean;
  /**
   * Entries deliberately not scanned (binary/oversize files, broken,
   * escaping, or unresolvable symlinks). Counts only; they do not by
   * themselves make the scan incomplete, but they are surfaced so skipped
   * content is visible.
   */
  skipped: ScanSkipCounts;
}

interface ScanState {
  complete: boolean;
  skipped: ScanSkipCounts;
}

const SCRIPT_EXTENSIONS = new Set([
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".rb",
  ".pl",
  ".php",
  ".bat",
  ".cmd",
]);

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_FLAGS = 200;

const DYNAMIC_COMMAND = /!`([^`\n]+)`/g;
const URL_PATTERN = /https?:\/\/[^\s"'<>\])}]+/gi;
const EXTERNAL_VERB = /\b(fetch|import|include|download|curl|wget)\b|@/;

function rel(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + sep);
}

function addFlag(
  flags: SecurityFlag[],
  state: ScanState,
  flag: SecurityFlag,
): boolean {
  if (flags.length >= MAX_FLAGS) {
    state.complete = false;
    return false;
  }
  flags.push(flag);
  return true;
}

function scanText(
  relPath: string,
  text: string,
  flags: SecurityFlag[],
  state: ScanState,
): void {
  for (const match of text.matchAll(DYNAMIC_COMMAND)) {
    const command = match[1] ?? "";
    if (
      !addFlag(flags, state, {
        kind: "dynamic-execution",
        severity: "high",
        file: relPath,
        detail: `dynamic command execution: !\`${command.slice(0, 200)}\``,
      })
    ) {
      return;
    }
  }

  for (const line of text.split(/\r?\n/)) {
    if (/allowed-tools\s*:/i.test(line)) {
      if (line.includes("*")) {
        if (
          !addFlag(flags, state, {
            kind: "broad-allowed-tools",
            severity: "high",
            file: relPath,
            detail: `broad tool grant: ${line.trim().slice(0, 160)}`,
          })
        ) {
          return;
        }
      } else if (/\bBash\b/.test(line)) {
        if (
          !addFlag(flags, state, {
            kind: "bash-grant",
            severity: "medium",
            file: relPath,
            detail: `shell grant: ${line.trim().slice(0, 160)}`,
          })
        ) {
          return;
        }
      }
    }
  }

  const seenUrls = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0];
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    if (
      !addFlag(flags, state, {
        kind: "network-url",
        severity: "low",
        file: relPath,
        detail: url.slice(0, 200),
      })
    ) {
      return;
    }
  }

  for (const line of text.split(/\r?\n/)) {
    if (URL_PATTERN.test(line)) {
      URL_PATTERN.lastIndex = 0;
      if (EXTERNAL_VERB.test(line)) {
        if (
          !addFlag(flags, state, {
            kind: "external-instruction",
            severity: "high",
            file: relPath,
            detail: `external instruction reference: ${line.trim().slice(0, 160)}`,
          })
        ) {
          return;
        }
      }
    }
  }
}

async function scanFile(
  relPath: string,
  entryName: string,
  fullPath: string,
  flags: SecurityFlag[],
  state: ScanState,
): Promise<void> {
  if (isVolatileFileName(entryName)) return;
  const ext = extname(entryName).toLowerCase();
  if (ext === ".exe") {
    addFlag(flags, state, {
      kind: "bundled-script",
      severity: "high",
      file: relPath,
      detail: `bundled executable binary: ${entryName}`,
    });
    return;
  }
  if (SCRIPT_EXTENSIONS.has(ext)) {
    if (
      !addFlag(flags, state, {
        kind: "bundled-script",
        severity: "medium",
        file: relPath,
        detail: `bundled script: ${entryName}`,
      })
    ) {
      return;
    }
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(fullPath);
  } catch {
    state.complete = false;
    return;
  }
  // Non-text assets and very large blobs are deliberately skipped: they are
  // not text instructions and must not force acknowledgement by themselves.
  // They are counted so skipped content stays visible in the result.
  if (bytes.length > MAX_TEXT_BYTES) {
    state.skipped.oversize += 1;
    return;
  }
  if (bytes.includes(0)) {
    state.skipped.binary += 1;
    return;
  }
  scanText(relPath, bytes.toString("utf8"), flags, state);
}

async function walk(
  rootReal: string,
  dir: string,
  relDir: string,
  flags: SecurityFlag[],
  state: ScanState,
  ancestors: Set<string>,
  resolveRealpath: (path: string) => Promise<string>,
): Promise<void> {
  if (flags.length >= MAX_FLAGS) {
    state.complete = false;
    return;
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    state.complete = false;
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (flags.length >= MAX_FLAGS) {
      state.complete = false;
      return;
    }
    const full = join(dir, entry.name);
    const relPath = rel(relDir, entry.name);
    let entryStat;
    try {
      entryStat = await lstat(full);
    } catch {
      state.complete = false;
      continue;
    }

    if (entryStat.isSymbolicLink()) {
      if (isVolatileDirName(entry.name) || isVolatileFileName(entry.name)) {
        continue;
      }
      const target = await stat(full).catch(() => null);
      if (target === null) {
        state.skipped.brokenLinks += 1;
        continue;
      }
      const targetReal = await resolveRealpath(full).catch(() => null);
      if (targetReal === null) {
        state.skipped.unresolvableLinks += 1;
        continue;
      }
      if (!isInsideRoot(rootReal, targetReal)) {
        state.skipped.escapingLinks += 1;
        continue;
      }
      if (target.isDirectory()) {
        if (ancestors.has(targetReal)) continue;
        ancestors.add(targetReal);
        await walk(
          rootReal,
          full,
          relPath,
          flags,
          state,
          ancestors,
          resolveRealpath,
        );
        ancestors.delete(targetReal);
        continue;
      }
      if (target.isFile()) {
        await scanFile(relPath, entry.name, full, flags, state);
      }
      continue;
    }

    if (entryStat.isDirectory()) {
      if (isVolatileDirName(entry.name)) continue;
      const dirReal = await resolveRealpath(full).catch(() => null);
      if (dirReal === null) {
        state.complete = false;
        continue;
      }
      if (ancestors.has(dirReal)) continue;
      ancestors.add(dirReal);
      await walk(
        rootReal,
        full,
        relPath,
        flags,
        state,
        ancestors,
        resolveRealpath,
      );
      ancestors.delete(dirReal);
      continue;
    }

    if (entryStat.isFile()) {
      await scanFile(relPath, entry.name, full, flags, state);
    }
  }
}

export interface ScanSkillFolderDeps {
  realpath?: (path: string) => Promise<string>;
}

export async function scanSkillFolder(
  dir: string,
  deps: ScanSkillFolderDeps = {},
): Promise<SecurityScanResult> {
  const resolveRealpath = deps.realpath ?? ((path: string) => realpath(path));
  const info = await stat(dir).catch((error: unknown) => {
    throw new Error(`failed to inspect scan root: ${dir}`, { cause: error });
  });
  if (!info.isDirectory()) {
    throw new Error(`scan root is not a directory: ${dir}`);
  }
  const rootReal = await resolveRealpath(dir).catch(() => dir);
  const flags: SecurityFlag[] = [];
  const state: ScanState = {
    complete: true,
    skipped: {
      binary: 0,
      oversize: 0,
      brokenLinks: 0,
      escapingLinks: 0,
      unresolvableLinks: 0,
    },
  };
  await walk(
    rootReal,
    dir,
    "",
    flags,
    state,
    new Set([rootReal]),
    resolveRealpath,
  );
  const counts: Partial<Record<SecurityFlagKind, number>> = {};
  for (const flag of flags) {
    counts[flag.kind] = (counts[flag.kind] ?? 0) + 1;
  }
  return {
    flags,
    highRisk: flags.some((flag) => flag.severity === "high"),
    counts,
    complete: state.complete && flags.length < MAX_FLAGS,
    skipped: state.skipped,
  };
}

/**
 * FR-020: high-risk results require explicit acknowledgement before apply.
 * An incomplete scan (content that could not be scanned, so the absence of
 * high-risk flags proves nothing) requires acknowledgement too.
 */
export function requiresAcknowledgement(result: SecurityScanResult): boolean {
  return result.highRisk || result.complete === false;
}
