import assert from "node:assert/strict";
import { test } from "node:test";

import {
  estimateProjectionCost,
  extractDescription,
} from "../../src/core/budget.js";

test("extractDescription reads plain, quoted, and block scalars", () => {
  assert.equal(
    extractDescription("---\nname: x\ndescription: Does things.\n---\nbody"),
    "Does things.",
  );
  assert.equal(
    extractDescription('---\ndescription: "Quoted desc"\n---\n'),
    "Quoted desc",
  );
  assert.equal(
    extractDescription(
      "---\ndescription: >\n  folded text\n  continues\n---\n",
    ),
    "folded text continues",
  );
  assert.equal(extractDescription("# no frontmatter\ndescription: nope\n"), "");
  assert.equal(extractDescription("---\nname: x\n---\n"), "");
});

test("estimateProjectionCost flags over-budget for verified hosts", () => {
  const skills = Array.from({ length: 10 }, (_, i) => ({
    name: `skill-${i}`,
    description: "d".repeat(900),
  }));
  const est = estimateProjectionCost("claude", skills);
  assert.equal(est.verified, true);
  assert.equal(est.budgetChars, 8000);
  assert.ok(
    est.totalChars > 8000,
    `total ${est.totalChars} should exceed budget`,
  );
  assert.equal(est.overBudget, true);
});

test("estimateProjectionCost has no threshold for unverified hosts", () => {
  const est = estimateProjectionCost("opencode", [
    { name: "big", description: "x".repeat(50_000) },
  ]);
  assert.equal(est.verified, false);
  assert.equal(est.budgetChars, null);
  assert.equal(est.overBudget, false);
});

test("estimateProjectionCost lists descriptions over the per-entry cap", () => {
  const est = estimateProjectionCost("claude", [
    { name: "long", description: "y".repeat(2000) },
    { name: "short", description: "tiny" },
  ]);
  assert.equal(est.perEntryCapChars, 1536);
  assert.deepEqual(est.entriesOverCap, ["long"]);
  assert.equal(est.overBudget, false);
});
