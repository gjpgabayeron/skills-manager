import { readFile } from "node:fs/promises";

/**
 * Upstream lock parsing (T012; shapes verified in
 * docs/research/host-adapters.md §2.3). Prism reuses these files as the
 * pin/provenance layer instead of duplicating pins (FR-016/FR-017):
 *
 * - Project lock `skills-lock.json` (v2): entries carry `computedHash`
 *   (the upstream `computedHash` v2 of the installed files).
 * - Global lock `~/.agents/.skill-lock.json` (v3): entries carry
 *   `skillFolderHash` — a GitHub tree SHA, NOT the same algorithm, so it
 *   is recorded as provenance and never compared to our content hash.
 */

export type FolderHashKind = "computed-hash" | "github-tree-sha";

export interface UpstreamLockEntry {
  name: string;
  source?: string;
  sourceType?: string;
  sourceUrl?: string;
  ref?: string;
  commit?: string;
  skillPath?: string;
  skillName?: string;
  /** `skillFolderHash` (global) or `computedHash` (project). */
  folderHash?: string;
  folderHashKind?: FolderHashKind;
  via?: string;
  version?: string;
  installedAt?: string;
  updatedAt?: string;
  pluginName?: string;
  sourceBaseUrl?: string;
  wellKnownDigest?: string;
  installMode?: string;
}

export interface ParsedLock {
  version: number | null;
  entries: UpstreamLockEntry[];
  lastSelectedAgents: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(
  record: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(`lock entry field '${field}' must be a string`);
  }
  return value;
}

function parseEntry(
  name: string,
  raw: unknown,
  kind: FolderHashKind,
): UpstreamLockEntry {
  if (!isRecord(raw)) {
    throw new Error(`lock entry '${name}' must be an object`);
  }
  const entry: UpstreamLockEntry = { name };
  const hashField =
    kind === "computed-hash" ? "computedHash" : "skillFolderHash";
  const fields: Array<
    [Exclude<keyof UpstreamLockEntry, "folderHashKind">, string]
  > = [
    ["source", "source"],
    ["sourceType", "sourceType"],
    ["sourceUrl", "sourceUrl"],
    ["ref", "ref"],
    ["commit", "commit"],
    ["skillPath", "skillPath"],
    ["skillName", "skillName"],
    ["via", "via"],
    ["version", "version"],
    ["installedAt", "installedAt"],
    ["updatedAt", "updatedAt"],
    ["pluginName", "pluginName"],
    ["sourceBaseUrl", "sourceBaseUrl"],
    ["wellKnownDigest", "wellKnownDigest"],
    ["installMode", "installMode"],
  ];
  for (const [key, field] of fields) {
    const value = optionalString(raw, field);
    if (value !== undefined) entry[key] = value;
  }
  const folderHash = optionalString(raw, hashField);
  if (folderHash !== undefined) {
    entry.folderHash = folderHash;
    entry.folderHashKind = kind;
  }
  return entry;
}

function parseLockRoot(input: unknown, kind: FolderHashKind): ParsedLock {
  if (!isRecord(input)) {
    throw new Error("lock file must contain a JSON object");
  }
  const version =
    typeof input["version"] === "number" ? input["version"] : null;
  const skillsRaw = input["skills"];
  const skills = isRecord(skillsRaw) ? skillsRaw : input;
  const entries = Object.entries(skills)
    .filter(([key]) => key !== "version" && key !== "lastSelectedAgents")
    .map(([name, raw]) => parseEntry(name, raw, kind));
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const agentsRaw = input["lastSelectedAgents"];
  const lastSelectedAgents = Array.isArray(agentsRaw)
    ? agentsRaw.filter((value): value is string => typeof value === "string")
    : [];
  return { version, entries, lastSelectedAgents };
}

/** Parse the global lock (`~/.agents/.skill-lock.json`, v3). */
export function parseGlobalSkillLock(input: unknown): ParsedLock {
  return parseLockRoot(input, "github-tree-sha");
}

/** Parse the project lock (`skills-lock.json`, v2). */
export function parseProjectSkillsLock(input: unknown): ParsedLock {
  return parseLockRoot(input, "computed-hash");
}

async function readLockFile(
  path: string,
  parse: (input: unknown) => ParsedLock,
): Promise<ParsedLock | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`lock file is not valid JSON: ${path}`, { cause: error });
  }
  try {
    return parse(parsed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${path}: ${message}`, { cause: error });
  }
}

export function readGlobalSkillLock(path: string): Promise<ParsedLock | null> {
  return readLockFile(path, parseGlobalSkillLock);
}

export function readProjectSkillsLock(
  path: string,
): Promise<ParsedLock | null> {
  return readLockFile(path, parseProjectSkillsLock);
}

export function findLockEntry(
  lock: ParsedLock | null,
  name: string,
): UpstreamLockEntry | undefined {
  return lock?.entries.find((entry) => entry.name === name);
}
