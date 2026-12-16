import assert from "node:assert/strict";
import { test } from "node:test";

import {
  estimateEntryCost,
  estimateProjectionCost,
  extractDescription,
  extractWhenToUse,
} from "../../src/core/budget.js";
import type { HostId } from "../../src/hosts/types.js";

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

test("extractDescription handles YAML scalar edge cases", () => {
  // Double-quoted escapes and trailing comment.
  assert.equal(
    extractDescription(
      '---\ndescription: "He said \\"hi\\" and left\\nnext" # note\n---\n',
    ),
    'He said "hi" and left\nnext',
  );
  // Single-quoted `''` escape.
  assert.equal(
    extractDescription("---\ndescription: 'It''s fine' # note\n---\n"),
    "It's fine",
  );
  // Plain scalar inline comment.
  assert.equal(
    extractDescription("---\ndescription: Does things. # ignored\n---\n"),
    "Does things.",
  );
  // Multi-line plain scalar continuation.
  assert.equal(
    extractDescription(
      "---\ndescription: First line\n  second line\n  third line\nname: x\n---\n",
    ),
    "First line second line third line",
  );
  // CRLF frontmatter.
  assert.equal(
    extractDescription("---\r\ndescription: Crlf desc\r\n---\r\n"),
    "Crlf desc",
  );
  // Empty description and comment-only description.
  assert.equal(extractDescription("---\ndescription:\n---\n"), "");
  assert.equal(extractDescription("---\ndescription: # none\n---\n"), "");
  // Folded strip, keep, and literal block scalars.
  assert.equal(
    extractDescription("---\ndescription: >-\n  strip folded\n  text\n---\n"),
    "strip folded text",
  );
  assert.equal(
    extractDescription("---\ndescription: >+\n  keep folded\n  text\n\n---\n"),
    "keep folded text\n\n",
  );
  assert.equal(
    extractDescription("---\ndescription: |\n  line one\n  line two\n---\n"),
    "line one\nline two",
  );
  assert.equal(
    extractDescription("---\ndescription: |-\n  line one\n  line two\n---\n"),
    "line one\nline two",
  );
  assert.equal(
    extractDescription("---\ndescription: |+\n  line one\n\n---\n"),
    "line one\n\n",
  );
  // Block stops at the next YAML key; indented `---` is content.
  assert.equal(
    extractDescription("---\ndescription: >\n  line one\nname: x\n---\n"),
    "line one",
  );
  assert.equal(
    extractDescription("---\ndescription: |\n  before\n  ---\n  after\n---\n"),
    "before\n---\nafter",
  );
});

test("extractWhenToUse reads the Claude optional field", () => {
  assert.equal(
    extractWhenToUse(
      "---\nname: x\nwhen_to_use: Use when testing.\ndescription: d\n---\n",
    ),
    "Use when testing.",
  );
  assert.equal(
    extractWhenToUse("---\nwhen_to_use: >\n  folded when\n  to use\n---\n"),
    "folded when to use",
  );
  assert.equal(extractWhenToUse("---\ndescription: only desc\n---\n"), "");
});

test("estimateEntryCost uses each host's listing composition", () => {
  assert.equal(
    estimateEntryCost(
      { name: "a", description: "b", whenToUse: "ccc" },
      "claude",
    ),
    9,
  );
  const codexSkill = {
    name: "a",
    description: "longer",
    location: "/p/a",
  };
  assert.equal(estimateEntryCost(codexSkill, "codex"), 9);
  assert.equal(
    estimateEntryCost(codexSkill, "codex", { listingMode: "withDescriptions" }),
    15,
  );
  assert.equal(
    estimateEntryCost(
      { name: "big", skillId: "dir/big", description: "x" },
      "opencode",
    ),
    15,
  );
  assert.throws(
    () => estimateEntryCost(codexSkill, "nope" as HostId),
    /unknown/,
  );
});

test("estimateProjectionCost flags over-budget for verified hosts", () => {
  const skills = Array.from({ length: 10 }, (_, i) => ({
    name: `skill-${i}`,
    description: "d".repeat(900),
  }));
  const est = estimateProjectionCost("claude", skills);
  assert.equal(est.verified, true);
  assert.equal(est.budgetChars, 8000);
  assert.equal(est.listingMode, "default");
  assert.deepEqual(est.listedFields, ["name", "description", "whenToUse"]);
  assert.ok(
    est.totalChars > 8000,
    `total ${est.totalChars} should exceed budget`,
  );
  assert.equal(est.overBudget, true);
});

test("estimateProjectionCost uses strict equality boundaries", () => {
  const exact = estimateProjectionCost("claude", [
    { name: "s", description: "d".repeat(7995) },
  ]);
  // 1 + 7995 + 4 = 8000 exactly.
  assert.equal(exact.totalChars, 8000);
  assert.equal(exact.overBudget, false);

  const over = estimateProjectionCost("claude", [
    { name: "s", description: "d".repeat(7996) },
  ]);
  assert.equal(over.totalChars, 8001);
  assert.equal(over.overBudget, true);
});

test("estimateProjectionCost has no threshold for unverified hosts", () => {
  const est = estimateProjectionCost("opencode", [
    { name: "big", skillId: "skills/big", description: "x".repeat(50_000) },
  ]);
  assert.equal(est.verified, false);
  assert.equal(est.budgetChars, null);
  assert.equal(est.overBudget, false);
  assert.deepEqual(est.listedFields, ["skillId", "name", "description"]);
  assert.equal(est.totalChars, 10 + 3 + 50_000 + 4);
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

test("Claude cap applies to combined description and when_to_use", () => {
  const exact = estimateProjectionCost("claude", [
    {
      name: "edge",
      description: "d".repeat(1000),
      whenToUse: "w".repeat(536),
    },
  ]);
  assert.equal(exact.totalChars, 4 + 1000 + 536 + 4);
  assert.deepEqual(exact.entriesOverCap, []);

  const over = estimateProjectionCost("claude", [
    {
      name: "combined",
      description: "d".repeat(1000),
      whenToUse: "w".repeat(600),
    },
  ]);
  assert.deepEqual(over.entriesOverCap, ["combined"]);
});

test("entry cap checks sort over-cap names and use strict boundary", () => {
  const est = estimateProjectionCost("claude", [
    { name: "zeta", description: "z".repeat(1537) },
    { name: "alpha", description: "a".repeat(1600) },
    { name: "edge", description: "e".repeat(1536) },
  ]);
  assert.deepEqual(est.entriesOverCap, ["alpha", "zeta"]);
});

test("Codex omits descriptions by default and counts names+locations", () => {
  const skills = Array.from({ length: 10 }, (_, i) => ({
    name: `skill-${i}`,
    description: "d".repeat(900),
    location: `/p/skill-${i}`,
  }));
  const defaultEst = estimateProjectionCost("codex", skills);
  assert.equal(defaultEst.listingMode, "default");
  assert.deepEqual(defaultEst.listedFields, ["name", "location"]);
  assert.equal(defaultEst.perEntryCapChars, 1024);
  // Each entry: name (7) + location (10 for /p/skill-0) + 4 = 21; 10 entries = 210.
  assert.equal(defaultEst.totalChars, 210);
  assert.equal(defaultEst.overBudget, false);
  assert.deepEqual(defaultEst.entriesOverCap, []);

  const withDescriptions = estimateProjectionCost("codex", skills, {
    listingMode: "withDescriptions",
  });
  assert.equal(withDescriptions.listingMode, "withDescriptions");
  assert.deepEqual(withDescriptions.listedFields, [
    "name",
    "location",
    "description",
  ]);
  assert.equal(withDescriptions.totalChars, 9210);
  assert.equal(withDescriptions.overBudget, true);
  assert.deepEqual(withDescriptions.entriesOverCap, []);
});

test("Codex applies its 1,024-char catalog cap only when descriptions are listed", () => {
  const skill = {
    name: "alpha",
    description: "z".repeat(1500),
    location: "/p/alpha",
  };
  const defaultEst = estimateProjectionCost("codex", [skill]);
  assert.equal(defaultEst.totalChars, 5 + 8 + 4);
  assert.deepEqual(defaultEst.entriesOverCap, []);

  const withDescriptions = estimateProjectionCost("codex", [skill], {
    listingMode: "withDescriptions",
  });
  assert.equal(withDescriptions.totalChars, 5 + 8 + 1500 + 4);
  assert.deepEqual(withDescriptions.entriesOverCap, ["alpha"]);
});

test("estimateProjectionCost carries projection scope and manifest path", () => {
  const est = estimateProjectionCost(
    "claude",
    [{ name: "alpha", description: "desc" }],
    { scope: "project", manifestPath: ".skill-manager.json" },
  );
  assert.equal(est.scope, "project");
  assert.equal(est.manifestPath, ".skill-manager.json");

  const unscoped = estimateProjectionCost("claude", []);
  assert.equal(unscoped.scope, undefined);
  assert.equal(unscoped.manifestPath, undefined);
});

test("estimateProjectionCost surfaces unreadable skill inputs", () => {
  const est = estimateProjectionCost("claude", [
    { name: "zeta", description: "", unreadable: true },
    { name: "readable", description: "desc" },
    { name: "alpha", description: "", unreadable: true },
  ]);
  assert.equal(est.skillCount, 3);
  assert.deepEqual(est.unreadableSkills, ["alpha", "zeta"]);
  // zeta (4+4) + readable (8+4+4) + alpha (5+4) = 33.
  assert.equal(est.totalChars, 33);
});
