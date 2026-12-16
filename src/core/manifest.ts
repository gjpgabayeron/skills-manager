import { HOST_IDS } from "../hosts/registry.js";
import type { HostId } from "../hosts/types.js";

/**
 * Prism's thin committed manifest (T012, FR-016). It records ONLY what the
 * upstream locks do not model: per-assignment host + link/copy mode, Forks,
 * and manual no-source skills. Pins (source/commit/hash of upstream
 * content) stay in `skills-lock.json` / `.skill-lock.json` — never
 * duplicated here. Portable: no absolute paths, no secrets.
 */

export type PlacementMode = "link" | "copy";

export interface ManifestEntry {
  name: string;
  host: HostId;
  mode: PlacementMode;
  /** Content hash of the assigned Skill Revision (identity, not a pin). */
  revisionHash: string;
  /** Base revision hash when this assignment is a deliberate Fork. */
  forkOf?: string;
  /** True for manual skills with no upstream source. */
  manual?: boolean;
}

export interface PrismManifest {
  version: 1;
  entries: ManifestEntry[];
}

const HOST_ID_SET: ReadonlySet<string> = new Set(HOST_IDS);

function isHostId(value: string): value is HostId {
  return HOST_ID_SET.has(value);
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(
      `manifest entry field '${field}' must be a non-empty string`,
    );
  }
  return value;
}

function optionalHash(
  record: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) {
    throw new Error(
      `manifest entry field '${field}' must be a 64-hex content hash`,
    );
  }
  return value;
}

function parseEntry(raw: unknown): ManifestEntry {
  if (!isRecord(raw)) {
    throw new Error("manifest entry must be an object");
  }
  const name = requireString(raw, "name");
  if (name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error(
      `manifest entry name '${name}' must be a plain skill name, not a path`,
    );
  }
  const host = requireString(raw, "host");
  if (!isHostId(host)) {
    throw new Error(`manifest entry host '${host}' is not a known agent host`);
  }
  const mode = requireString(raw, "mode");
  if (mode !== "link" && mode !== "copy") {
    throw new Error(`manifest entry mode '${mode}' must be 'link' or 'copy'`);
  }
  const revisionHash = requireString(raw, "revisionHash");
  if (!HASH_PATTERN.test(revisionHash)) {
    throw new Error(
      "manifest entry revisionHash must be a 64-hex content hash",
    );
  }
  const entry: ManifestEntry = {
    name,
    host,
    mode,
    revisionHash,
  };
  const forkOf = optionalHash(raw, "forkOf");
  if (forkOf !== undefined) entry.forkOf = forkOf;
  const manual = raw["manual"];
  if (manual !== undefined) {
    if (typeof manual !== "boolean") {
      throw new Error("manifest entry field 'manual' must be a boolean");
    }
    entry.manual = manual;
  }
  return entry;
}

function compareEntries(a: ManifestEntry, b: ManifestEntry): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.host < b.host ? -1 : a.host > b.host ? 1 : 0;
}

/** Validate/normalize an unknown value into a PrismManifest (sorted). */
export function validateManifest(input: unknown): PrismManifest {
  if (!isRecord(input)) {
    throw new Error("manifest must be a JSON object");
  }
  if (input["version"] !== 1) {
    throw new Error("manifest version must be 1");
  }
  const rawEntries = input["entries"];
  if (!Array.isArray(rawEntries)) {
    throw new Error("manifest entries must be an array");
  }
  const entries = rawEntries.map((raw) => parseEntry(raw));
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.name}\0${entry.host}`;
    if (seen.has(key)) {
      throw new Error(
        `duplicate manifest entry for '${entry.name}' on host '${entry.host}'`,
      );
    }
    seen.add(key);
  }
  entries.sort(compareEntries);
  return { version: 1, entries };
}

export function parseManifest(text: string): PrismManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("manifest is not valid JSON");
  }
  return validateManifest(parsed);
}

/** Deterministic serialization: sorted entries, 2-space indent, trailing LF. */
export function serializeManifest(manifest: PrismManifest): string {
  const normalized = validateManifest(manifest);
  return `${JSON.stringify(normalized, null, 2)}\n`;
}
