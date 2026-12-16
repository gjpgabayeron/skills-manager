/**
 * Per-host listing-cost estimation (T024, FR-021). Agent hosts spend part
 * of the context window listing available skills; the shape of each entry
 * is host-specific (Claude lists description + `when_to_use`, Codex lists
 * names + locations and omits descriptions by default since 0.176.0,
 * OpenCode lists ID + name + description). Over-budget skills silently stop
 * triggering, so doctor estimates each projection's listing cost and warns
 * — never blocks (FR-021). Budgets come from the host adapters (T009);
 * hosts with no published budget report their cost with no threshold.
 */

import { getHostAdapter } from "../hosts/registry.js";
import type {
  HostId,
  HostListingField,
  HostListingMode,
  HostListingModel,
  HostRootScope,
} from "../hosts/types.js";

export interface BudgetSkillInput {
  name: string;
  description: string;
  /** Claude's optional `when_to_use` frontmatter text. */
  whenToUse?: string;
  /** Codex's listed skill location (path to the skill). */
  location?: string;
  /** OpenCode's path-derived skill ID (distinct from display name). */
  skillId?: string;
  /** True when SKILL.md was missing or unreadable and description is empty. */
  unreadable?: boolean;
}

export interface ProjectionEstimateOptions {
  /** Manifest projection scope carried onto the estimate (FR-021). */
  scope?: HostRootScope;
  /** Manifest path for the evaluated projection, when known. */
  manifestPath?: string;
  /** Listing mode override; defaults to the host's default listing mode. */
  listingMode?: HostListingMode;
}

export interface BudgetEstimate {
  hostId: HostId;
  label: string;
  scope?: HostRootScope;
  manifestPath?: string;
  skillCount: number;
  listingMode: HostListingMode;
  /** Fields included per entry in the estimated listing mode. */
  listedFields: HostListingField[];
  /** Estimated listing characters for the host's listing composition. */
  totalChars: number;
  /** Verified fallback budget, or null when the host publishes none. */
  budgetChars: number | null;
  verified: boolean;
  overBudget: boolean;
  /** Per-entry description cap from the adapter, when published. */
  perEntryCapChars: number | null;
  /** Skills whose capped text exceeds the per-entry cap (truncated by the
   * host, so their triggering text never fully reaches the model). */
  entriesOverCap: string[];
  /** Skills whose SKILL.md could not be read; their cost is understated. */
  unreadableSkills: string[];
}

const ENTRY_SEPARATOR_CHARS = 4;

const FIELD_ACCESSORS: Record<
  HostListingField,
  (skill: BudgetSkillInput) => string
> = {
  name: (skill) => skill.name,
  skillId: (skill) => skill.skillId ?? "",
  location: (skill) => skill.location ?? "",
  description: (skill) => skill.description,
  whenToUse: (skill) => skill.whenToUse ?? "",
};

function resolveListingFields(
  model: HostListingModel,
  requested: HostListingMode | undefined,
): { mode: HostListingMode; fields: HostListingField[] } {
  if (requested === "withDescriptions") {
    return {
      mode: "withDescriptions",
      fields: [...(model.withDescriptionsFields ?? model.defaultFields)],
    };
  }
  return { mode: "default", fields: [...model.defaultFields] };
}

function costForFields(
  skill: BudgetSkillInput,
  fields: readonly HostListingField[],
): number {
  return (
    fields.reduce(
      (sum, field) => sum + FIELD_ACCESSORS[field](skill).length,
      0,
    ) + ENTRY_SEPARATOR_CHARS
  );
}

function capTextLength(
  skill: BudgetSkillInput,
  fields: readonly HostListingField[],
  cappedFields: readonly HostListingField[],
): number {
  const active = new Set(fields);
  return cappedFields.reduce(
    (sum, field) =>
      active.has(field) ? sum + FIELD_ACCESSORS[field](skill).length : sum,
    0,
  );
}

type BlockChomp = "" | "-" | "+";

interface BlockHeader {
  style: ">" | "|";
  chomp: BlockChomp;
  indent?: number;
}

function parseBlockHeader(raw: string): BlockHeader | null {
  const first = raw[0];
  if (first !== ">" && first !== "|") return null;
  const rest = raw.slice(1);
  const match = /^(?:([+-])(\d)?|(\d)([+-])?)?\s*(?:#.*)?$/.exec(rest);
  if (!match) return null;
  const chompText = match[1] ?? match[4] ?? "";
  const chomp: BlockChomp =
    chompText === "-" || chompText === "+" ? chompText : "";
  const indentText = match[2] ?? match[3];
  const indent = indentText !== undefined ? Number(indentText) : undefined;
  return {
    style: first,
    chomp,
    ...(indent !== undefined ? { indent } : {}),
  };
}

function foldLines(lines: readonly string[]): string {
  let out = "";
  let hasText = false;
  let pendingBreaks = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      pendingBreaks++;
      continue;
    }
    if (!hasText) {
      out = trimmed;
      hasText = true;
    } else if (pendingBreaks > 0) {
      out += `${"\n".repeat(pendingBreaks)}${trimmed}`;
    } else {
      out += ` ${trimmed}`;
    }
    pendingBreaks = 0;
  }
  return out;
}

function parseBlockScalar(
  lines: readonly string[],
  lineIndex: number,
  header: BlockHeader,
): string {
  const rawLines: string[] = [];
  for (let j = lineIndex + 1; j < lines.length; j++) {
    const next = lines[j] ?? "";
    if (next === "---") break;
    if (next.trim() === "") {
      rawLines.push("");
      continue;
    }
    if (!/^[ \t]/.test(next)) break;
    rawLines.push(next);
  }
  let trailingBlanks = 0;
  while (
    rawLines.length > 0 &&
    (rawLines[rawLines.length - 1] ?? "").trim() === ""
  ) {
    rawLines.pop();
    trailingBlanks++;
  }
  if (rawLines.length === 0) return "";

  let stripIndent: number;
  if (header.indent !== undefined) {
    stripIndent = header.indent;
  } else {
    let minIndent = Number.POSITIVE_INFINITY;
    for (const line of rawLines) {
      if (line.trim() === "") continue;
      const leading = /^[ \t]*/.exec(line)?.[0].length ?? 0;
      if (leading < minIndent) minIndent = leading;
    }
    stripIndent = Number.isFinite(minIndent) ? minIndent : 0;
  }

  const processed = rawLines.map((line) => {
    if (line.trim() === "") return "";
    const stripped = line.slice(Math.min(stripIndent, line.length));
    return stripped.replace(/[ \t]+$/, "");
  });
  const body =
    header.style === "|" ? processed.join("\n") : foldLines(processed);
  if (header.chomp === "-") return body;
  if (header.chomp === "+") {
    return `${body}${"\n".repeat(trailingBlanks + 1)}`;
  }
  return body;
}

function parseDoubleQuoted(raw: string): string | null {
  let end = -1;
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === '"') {
      end = i;
      break;
    }
  }
  if (end === -1) return null;
  const trailing = raw.slice(end + 1).trim();
  if (trailing !== "" && !trailing.startsWith("#")) return null;
  const inner = raw.slice(1, end);
  let out = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i] ?? "";
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const escaped = inner[i + 1];
    if (escaped === undefined) {
      out += "\\";
      break;
    }
    i++;
    switch (escaped) {
      case "n":
        out += "\n";
        break;
      case "t":
        out += "\t";
        break;
      case "r":
        out += "\r";
        break;
      case '"':
        out += '"';
        break;
      case "\\":
        out += "\\";
        break;
      case "/":
        out += "/";
        break;
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "u": {
        const hex = inner.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCodePoint(parseInt(hex, 16));
          i += 4;
        } else {
          out += "\\u";
        }
        break;
      }
      case "x": {
        const hex = inner.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCodePoint(parseInt(hex, 16));
          i += 2;
        } else {
          out += "\\x";
        }
        break;
      }
      default:
        out += `\\${escaped}`;
    }
  }
  return out;
}

function parseSingleQuoted(raw: string): string | null {
  let end = -1;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i] === "'") {
      if (raw[i + 1] === "'") {
        i++;
        continue;
      }
      end = i;
      break;
    }
  }
  if (end === -1) return null;
  const trailing = raw.slice(end + 1).trim();
  if (trailing !== "" && !trailing.startsWith("#")) return null;
  return raw.slice(1, end).replace(/''/g, "'");
}

function parseQuotedScalar(raw: string): string | null {
  if (raw.startsWith('"')) return parseDoubleQuoted(raw);
  if (raw.startsWith("'")) return parseSingleQuoted(raw);
  return null;
}

function stripPlainComment(value: string): string {
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "#" && (i === 0 || /\s/.test(value[i - 1] ?? ""))) {
      return value.slice(0, i);
    }
  }
  return value;
}

function parsePlainScalar(
  raw: string,
  lines: readonly string[],
  lineIndex: number,
): string {
  const first = stripPlainComment(raw).trim();
  const continuation: string[] = [];
  for (let j = lineIndex + 1; j < lines.length; j++) {
    const next = lines[j] ?? "";
    if (next === "---") break;
    if (next.trim() === "") {
      continuation.push("");
      continue;
    }
    if (!/^[ \t]/.test(next)) break;
    continuation.push(stripPlainComment(next).trim());
  }
  while (
    continuation.length > 0 &&
    (continuation[continuation.length - 1] ?? "") === ""
  ) {
    continuation.pop();
  }
  if (first === "" && continuation.length === 0) return "";
  const combined = first === "" ? continuation : [first, ...continuation];
  return foldLines(combined);
}

function parseFieldValue(
  raw: string,
  lines: readonly string[],
  lineIndex: number,
): string {
  const blockHeader = parseBlockHeader(raw);
  if (blockHeader !== null) {
    return parseBlockScalar(lines, lineIndex, blockHeader);
  }
  const quoted = parseQuotedScalar(raw);
  if (quoted !== null) return quoted;
  return parsePlainScalar(raw, lines, lineIndex);
}

function extractFrontmatterField(skillMdText: string, key: string): string {
  const lines = skillMdText.split(/\r?\n/);
  if ((lines[0] ?? "") !== "---") return "";
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escapedKey}:[ \\t]*(.*)$`);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line === "---") break;
    const match = pattern.exec(line);
    if (!match) continue;
    const raw = (match[1] ?? "").trim();
    return parseFieldValue(raw, lines, i);
  }
  return "";
}

/**
 * Extract the `description` frontmatter value from SKILL.md text. Handles
 * YAML subset forms used by skills: plain single- and multi-line scalars
 * (inline comments stripped), double-quoted with escapes, single-quoted
 * with `''` escaping, and `>`/`|` block scalars with chomping indicators;
 * returns "" when absent.
 */
export function extractDescription(skillMdText: string): string {
  return extractFrontmatterField(skillMdText, "description");
}

/**
 * Extract Claude's optional `when_to_use` frontmatter value using the same
 * YAML subset as `extractDescription`.
 */
export function extractWhenToUse(skillMdText: string): string {
  return extractFrontmatterField(skillMdText, "when_to_use");
}

/** Estimated listing cost of one skill entry for a host's listing model. */
export function estimateEntryCost(
  skill: BudgetSkillInput,
  hostId: HostId,
  options: { listingMode?: HostListingMode } = {},
): number {
  const adapter = getHostAdapter(hostId);
  const { fields } = resolveListingFields(
    adapter.budget.listing,
    options.listingMode,
  );
  return costForFields(skill, fields);
}

export function estimateProjectionCost(
  hostId: HostId,
  skills: BudgetSkillInput[],
  options: ProjectionEstimateOptions = {},
): BudgetEstimate {
  const adapter = getHostAdapter(hostId);
  const budget = adapter.budget;
  const fallbackChars = budget.fallbackChars;
  if (budget.verified && fallbackChars === undefined) {
    throw new Error(
      `host ${hostId} declares a verified budget without fallbackChars`,
    );
  }
  if (!budget.verified && fallbackChars !== undefined) {
    throw new Error(
      `host ${hostId} declares fallbackChars without a verified budget`,
    );
  }
  const { mode, fields } = resolveListingFields(
    budget.listing,
    options.listingMode,
  );
  const cap = budget.perEntryDescriptionCapChars ?? null;
  const totalChars = skills.reduce(
    (sum, skill) => sum + costForFields(skill, fields),
    0,
  );
  const budgetChars =
    budget.verified && fallbackChars !== undefined ? fallbackChars : null;
  return {
    hostId,
    label: adapter.label,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
    ...(options.manifestPath !== undefined
      ? { manifestPath: options.manifestPath }
      : {}),
    skillCount: skills.length,
    listingMode: mode,
    listedFields: fields,
    totalChars,
    budgetChars,
    verified: budget.verified,
    overBudget:
      budget.verified && budgetChars !== null && totalChars > budgetChars,
    perEntryCapChars: cap,
    entriesOverCap:
      cap === null
        ? []
        : skills
            .filter(
              (skill) =>
                capTextLength(skill, fields, budget.listing.cappedFields) > cap,
            )
            .map((skill) => skill.name)
            .sort(),
    unreadableSkills: skills
      .filter((skill) => skill.unreadable === true)
      .map((skill) => skill.name)
      .sort(),
  };
}
