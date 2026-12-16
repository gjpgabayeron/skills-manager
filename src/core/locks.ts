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
  /**
   * Researched field whose shape is not yet verified; deliberately preserved
   * verbatim as `unknown` (any JSON value) and never treated as identity.
   * Validation is deferred until the researched shape is confirmed (R-002).
   */
  subagents?: unknown;
  eveHash?: string;
}

const COMPUTED_HASH = /^[0-9a-f]{64}$/i;
const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

function assertValidFolderHash(
  entryName: string,
  hashField: string,
  kind: FolderHashKind,
  value: string,
): void {
  const valid =
    kind === "computed-hash"
      ? COMPUTED_HASH.test(value)
      : TREE_HASH.test(value);
  if (!valid) {
    const expected =
      kind === "computed-hash"
        ? "64 hex characters (SHA-256)"
        : "40 or 64 hex characters (Git tree SHA)";
    throw new Error(
      `lock entry '${entryName}' has invalid '${hashField}' format (expected ${expected})`,
    );
  }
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
  entryName: string,
  record: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new Error(
      `lock entry '${entryName}' field '${field}' must be a string`,
    );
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
    [Exclude<keyof UpstreamLockEntry, "folderHashKind" | "subagents">, string]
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
    ["eveHash", "eveHash"],
  ];
  for (const [key, field] of fields) {
    const value = optionalString(name, raw, field);
    if (value !== undefined) entry[key] = value;
  }
  // R-002: shape is unverified in the research; preserve verbatim without
  // validation and never use it for identity or provenance decisions.
  const subagents = raw["subagents"];
  if (subagents !== undefined) entry.subagents = subagents;
  const folderHash = optionalString(name, raw, hashField);
  if (folderHash === undefined || folderHash.trim().length === 0) {
    throw new Error(
      `lock entry '${name}' is missing required non-empty '${hashField}'`,
    );
  }
  assertValidFolderHash(name, hashField, kind, folderHash);
  entry.folderHash = folderHash;
  entry.folderHashKind = kind;
  return entry;
}

function parseLockRoot(
  input: unknown,
  kind: FolderHashKind,
  expectedVersion: number,
): ParsedLock {
  if (!isRecord(input)) {
    throw new Error("lock file must contain a JSON object");
  }
  const rawVersion = input["version"];
  if (typeof rawVersion !== "number" || !Number.isInteger(rawVersion)) {
    throw new Error(
      `lock file version must be an integer (expected ${String(expectedVersion)})`,
    );
  }
  if (rawVersion !== expectedVersion) {
    throw new Error(
      `unsupported lock file version ${String(rawVersion)} (expected ${String(expectedVersion)})`,
    );
  }
  const skillsRaw = input["skills"];
  if (!isRecord(skillsRaw)) {
    throw new Error("lock file 'skills' must be an object");
  }
  const entries = Object.entries(skillsRaw)
    .map(([name, raw]) => parseEntry(name, raw, kind))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const agentsRaw = input["lastSelectedAgents"];
  let lastSelectedAgents: string[] = [];
  if (agentsRaw !== undefined) {
    if (
      !Array.isArray(agentsRaw) ||
      !agentsRaw.every((value): value is string => typeof value === "string")
    ) {
      throw new Error(
        "lock file 'lastSelectedAgents' must be an array of strings",
      );
    }
    lastSelectedAgents = [...agentsRaw];
  }
  return { version: rawVersion, entries, lastSelectedAgents };
}

/** Parse the global lock (`~/.agents/.skill-lock.json`, v3). */
export function parseGlobalSkillLock(input: unknown): ParsedLock {
  return parseLockRoot(input, "github-tree-sha", 3);
}

/** Parse the project lock (`skills-lock.json`, v2). */
export function parseProjectSkillsLock(input: unknown): ParsedLock {
  return parseLockRoot(input, "computed-hash", 2);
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
