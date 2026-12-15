import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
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

export interface SecurityScanResult {
  flags: SecurityFlag[];
  highRisk: boolean;
  counts: Partial<Record<SecurityFlagKind, number>>;
  /**
   * False when part of the tree could not be scanned (unreadable
   * entries, oversized/binary files skipped, or the flag cap was hit).
   * Gates must treat an incomplete scan as requiring acknowledgement.
   */
  complete: boolean;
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

const DYNAMIC_COMMAND = /!`([^`\n]{1,200})`/g;
const URL_PATTERN = /https?:\/\/[^\s"'<>\])}]+/gi;
const EXTERNAL_VERB = /\b(fetch|import|include|download|curl|wget)\b|@/;

function rel(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

function scanText(relPath: string, text: string, flags: SecurityFlag[]): void {
  for (const match of text.matchAll(DYNAMIC_COMMAND)) {
    flags.push({
      kind: "dynamic-execution",
      severity: "high",
      file: relPath,
      detail: `dynamic command execution: !\`${match[1]}\``,
    });
  }

  for (const line of text.split(/\r?\n/)) {
    if (/allowed-tools\s*:/i.test(line)) {
      if (line.includes("*")) {
        flags.push({
          kind: "broad-allowed-tools",
          severity: "high",
          file: relPath,
          detail: `broad tool grant: ${line.trim().slice(0, 160)}`,
        });
      } else if (/\bBash\b/.test(line)) {
        flags.push({
          kind: "bash-grant",
          severity: "medium",
          file: relPath,
          detail: `shell grant: ${line.trim().slice(0, 160)}`,
        });
      }
    }
  }

  const seenUrls = new Set<string>();
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0];
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    flags.push({
      kind: "network-url",
      severity: "low",
      file: relPath,
      detail: url.slice(0, 200),
    });
    if (seenUrls.size >= 10) break;
  }

  for (const line of text.split(/\r?\n/)) {
    if (URL_PATTERN.test(line)) {
      URL_PATTERN.lastIndex = 0;
      if (EXTERNAL_VERB.test(line)) {
        flags.push({
          kind: "external-instruction",
          severity: "high",
          file: relPath,
          detail: `external instruction reference: ${line.trim().slice(0, 160)}`,
        });
      }
    }
  }
}

async function walk(
  root: string,
  dir: string,
  relDir: string,
  flags: SecurityFlag[],
  state: { complete: boolean },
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
    if (entry.isDirectory()) {
      if (!isVolatileDirName(entry.name)) {
        await walk(root, full, relPath, flags, state);
      }
      continue;
    }
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    if (isVolatileFileName(entry.name)) continue;

    const ext = extname(entry.name).toLowerCase();
    if (ext === ".exe") {
      flags.push({
        kind: "bundled-script",
        severity: "high",
        file: relPath,
        detail: `bundled executable binary: ${entry.name}`,
      });
      continue;
    }
    if (SCRIPT_EXTENSIONS.has(ext)) {
      flags.push({
        kind: "bundled-script",
        severity: "medium",
        file: relPath,
        detail: `bundled script: ${entry.name}`,
      });
    }

    let bytes: Buffer;
    try {
      bytes = await readFile(full);
    } catch {
      // Unreadable entries (incl. symlinked directories, which readFile
      // rejects) were not scanned.
      state.complete = false;
      continue;
    }
    if (bytes.length > MAX_TEXT_BYTES || bytes.includes(0)) {
      state.complete = false;
      continue;
    }
    scanText(relPath, bytes.toString("utf8"), flags);
  }
}

export async function scanSkillFolder(
  dir: string,
): Promise<SecurityScanResult> {
  const flags: SecurityFlag[] = [];
  const state = { complete: true };
  await walk(dir, dir, "", flags, state);
  const counts: Partial<Record<SecurityFlagKind, number>> = {};
  for (const flag of flags) {
    counts[flag.kind] = (counts[flag.kind] ?? 0) + 1;
  }
  return {
    flags,
    highRisk: flags.some((flag) => flag.severity === "high"),
    counts,
    complete: state.complete && flags.length < MAX_FLAGS,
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
