/**
 * Per-host listing-cost estimation (T024, FR-021). Agent hosts spend part
 * of the context window listing available skills (name + description);
 * over-budget skills silently stop triggering, so doctor estimates each
 * projection's listing cost and warns — never blocks (FR-021). Budgets come
 * from the host adapters (T009); hosts with no published budget report
 * their cost with no threshold.
 */

import { getHostAdapter } from "../hosts/registry.js";
import type { HostId } from "../hosts/types.js";

export interface BudgetSkillInput {
  name: string;
  description: string;
}

export interface BudgetEstimate {
  hostId: HostId;
  label: string;
  skillCount: number;
  /** Estimated listing characters: name + description per skill. */
  totalChars: number;
  /** Verified fallback budget, or null when the host publishes none. */
  budgetChars: number | null;
  verified: boolean;
  overBudget: boolean;
  /** Per-entry description cap from the adapter, when published. */
  perEntryCapChars: number | null;
  /** Skills whose description alone exceeds the per-entry cap (truncated
   * by the host, so their triggering text never fully reaches the model). */
  entriesOverCap: string[];
}

/**
 * Extract the `description` frontmatter value from SKILL.md text. Handles
 * plain and quoted scalars plus simple block scalars (`>`/`|`); returns ""
 * when absent — hosts then list the name only.
 */
export function extractDescription(skillMdText: string): string {
  const lines = skillMdText.split(/\r?\n/);
  if (lines[0] !== "---") return "";
  let i = 1;
  for (; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line === "---") break;
    const match = /^description:\s*(.*)$/.exec(line);
    if (!match) continue;
    const raw = (match[1] as string).trim();
    if (raw === ">" || raw === "|" || raw === ">-" || raw === "|-") {
      const parts: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j] as string;
        if (next === "---" || /^[^ \t]/.test(next)) break;
        parts.push(next.trim());
      }
      return parts.join(" ");
    }
    if (
      (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
      (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
    ) {
      return raw.slice(1, -1);
    }
    return raw;
  }
  return "";
}

/** Estimated listing cost of one skill entry (name + description + separators). */
export function estimateEntryCost(skill: BudgetSkillInput): number {
  return skill.name.length + skill.description.length + 4;
}

export function estimateProjectionCost(
  hostId: HostId,
  skills: BudgetSkillInput[],
): BudgetEstimate {
  const adapter = getHostAdapter(hostId);
  const budget = adapter.budget;
  const cap = budget.perEntryDescriptionCapChars ?? null;
  const totalChars = skills.reduce((sum, s) => sum + estimateEntryCost(s), 0);
  const budgetChars = budget.fallbackChars ?? null;
  return {
    hostId,
    label: adapter.label,
    skillCount: skills.length,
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
            .filter((s) => s.description.length > cap)
            .map((s) => s.name)
            .sort(),
  };
}
