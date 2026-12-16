/**
 * Human-readable formatters for command output. Each degrades to the legacy
 * tab-joined layout when the terminal is not framed (pipes, CI, tests), so
 * piped output stays byte-identical; `--json` output never reaches here.
 */

import type { ImportPlan } from "../core/import-plan.js";
import type { PlacementPlan } from "../core/plan.js";
import type { SkillInventoryEntry } from "../core/scan.js";
import {
  requiresAcknowledgement,
  type SecurityScanResult,
} from "../core/security-flags.js";
import { style } from "./context.js";

export function formatScanHuman(entries: SkillInventoryEntry[]): string {
  if (entries.length === 0) return "(library is empty)\n";
  const rows = entries.map((entry) => {
    const cells = [
      entry.name,
      entry.hash.slice(0, 12),
      `files=${String(entry.fileCount)}`,
    ];
    if (entry.ignoredVolatile.length > 0) {
      cells.push(`volatile=${String(entry.ignoredVolatile.length)}`);
    }
    return cells;
  });
  const lines = style.table(rows, {
    styler: (column, text) => (column === 1 ? style.dim(text) : text),
  });
  for (const entry of entries) {
    for (const warning of entry.warnings) {
      lines.push(style.warn(`${entry.name}: warning: ${warning}`));
    }
  }
  return `${lines.join("\n")}\n`;
}

export function formatImportHuman(plan: ImportPlan): string {
  const { summary } = plan;
  const conflictText =
    summary.conflict > 0
      ? style.red(`${String(summary.conflict)} conflict`)
      : `${String(summary.conflict)} conflict`;
  const lines = [
    `import preview (read-only): ${String(summary.total)} names — ` +
      `${String(summary.adopt)} adopt, ${String(summary.alreadyManaged)} already-managed, ` +
      conflictText,
  ];
  const rows = plan.items.map((item) => [
    item.name,
    item.action,
    item.hash !== null
      ? item.hash.slice(0, 12)
      : item.hashes.length > 1
        ? "diverged"
        : "unresolved",
    `locations=${String(item.locations.length)}`,
    item.provenance.manual ? "manual" : "locked",
  ]);
  const tableLines = style.table(rows, {
    styler: (column, text) => {
      if (column === 1) {
        if (text.startsWith("adopt")) return style.green(text);
        if (text.startsWith("conflict")) return style.red(text);
        return style.dim(text);
      }
      if (column === 2) return style.dim(text);
      return text;
    },
  });
  plan.items.forEach((item, i) => {
    lines.push(tableLines[i] ?? "");
    lines.push(`  ${item.reason}`);
    if (
      item.action === "conflict" ||
      item.locations.length > 1 ||
      item.hashes.length > 1
    ) {
      for (const location of item.locations) {
        const hashText =
          location.hash !== null
            ? location.hash.slice(0, 12)
            : location.brokenLink === true
              ? "broken-link"
              : "unresolved";
        const facetParts: string[] = [location.kind];
        if (location.hostId !== undefined) facetParts.push(location.hostId);
        if (location.scope !== undefined) facetParts.push(location.scope);
        const facet = facetParts.join("/");
        lines.push(`    - ${location.path} (${facet}) ${hashText}`);
      }
    }
  });
  return `${lines.join("\n")}\n`;
}

export function formatPlanHuman(plan: PlacementPlan, notes: string[]): string {
  const { summary } = plan;
  const lines = [...notes];
  lines.push(
    `placement plan (${plan.scope}): ${String(summary.total)} items — ` +
      `${String(summary.link)} link, ${String(summary.copy)} copy, ` +
      `${String(summary.noop)} no-op, ${String(summary.conflict)} conflict` +
      (plan.blocked ? ` — ${style.red("BLOCKED")}` : ""),
  );
  const rows = plan.items.map((item) => {
    const cells = [
      item.name,
      item.host,
      item.action,
      item.mode,
      item.revisionHash.slice(0, 12),
      item.targetPath,
    ];
    if (item.sharedRoot) cells.push("[shared root: all-or-nothing]");
    return cells;
  });
  const tableLines = style.table(rows, {
    styler: (column, text) => {
      if (column === 2) {
        if (text.startsWith("link")) return style.green(text);
        if (text.startsWith("copy")) return style.cyan(text);
        if (text.startsWith("conflict")) return style.red(text);
        return style.dim(text);
      }
      if (column === 4 || column === 5) return style.dim(text);
      return text;
    },
  });
  plan.items.forEach((item, i) => {
    lines.push(tableLines[i] ?? "");
    lines.push(`  ${item.reason}`);
  });
  return `${lines.join("\n")}\n`;
}

function formatSkippedSummary(result: SecurityScanResult): string {
  const skipped = result.skipped;
  if (skipped === undefined) return "";
  const parts: string[] = [];
  if (skipped.binary > 0) parts.push(`binary=${String(skipped.binary)}`);
  if (skipped.oversize > 0) parts.push(`oversize=${String(skipped.oversize)}`);
  if (skipped.brokenLinks > 0) {
    parts.push(`broken-links=${String(skipped.brokenLinks)}`);
  }
  if (skipped.escapingLinks > 0) {
    parts.push(`escaping-links=${String(skipped.escapingLinks)}`);
  }
  if (skipped.unresolvableLinks > 0) {
    parts.push(`unresolvable-links=${String(skipped.unresolvableLinks)}`);
  }
  return parts.length > 0 ? ` · skipped: ${style.dim(parts.join(" "))}` : "";
}

export function formatSecuritySummary(result: SecurityScanResult): string {
  const skipped = formatSkippedSummary(result);
  if (result.flags.length === 0) {
    return (
      (result.complete === false
        ? `security: ${style.yellow("no flags, but scan incomplete — acknowledgement required")}`
        : `security: ${style.green("no flags")}`) + skipped
    );
  }
  const bySeverity = new Map<string, number>();
  const byKind = new Map<string, number>();
  for (const flag of result.flags) {
    bySeverity.set(flag.severity, (bySeverity.get(flag.severity) ?? 0) + 1);
    byKind.set(flag.kind, (byKind.get(flag.kind) ?? 0) + 1);
  }
  const kinds = [...byKind.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, count]) => `${kind}=${count}`)
    .join(", ");
  const ack = requiresAcknowledgement(result)
    ? ` — ${style.red("acknowledgement required")}`
    : "";
  return (
    `security: ${result.flags.length} flag(s) ` +
    `high=${style.red(String(bySeverity.get("high") ?? 0))} ` +
    `medium=${style.yellow(String(bySeverity.get("medium") ?? 0))} ` +
    `low=${style.dim(String(bySeverity.get("low") ?? 0))} (${kinds})${ack}${skipped}`
  );
}

/** Print frame lines (intro/outro); empty when not framed. */
export function emitFrame(lines: string[]): void {
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
  }
}
