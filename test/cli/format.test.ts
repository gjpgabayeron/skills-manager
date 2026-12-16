import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSecuritySummary } from "../../src/cli/format.js";
import type { SecurityScanResult } from "../../src/core/security-flags.js";

const ZERO_SKIPPED = {
  binary: 0,
  oversize: 0,
  brokenLinks: 0,
  escapingLinks: 0,
  unresolvableLinks: 0,
};

function stripAnsi(value: string): string {
  let out = "";
  let i = 0;
  while (i < value.length) {
    if (value.charCodeAt(i) === 27 && value.charAt(i + 1) === "[") {
      i += 2;
      while (i < value.length && value.charAt(i) !== "m") i += 1;
      i += 1;
    } else {
      out += value.charAt(i);
      i += 1;
    }
  }
  return out;
}

function result(
  overrides: Partial<SecurityScanResult> = {},
): SecurityScanResult {
  return {
    flags: [],
    highRisk: false,
    counts: {},
    complete: true,
    skipped: ZERO_SKIPPED,
    ...overrides,
  };
}

test("formatSecuritySummary omits skipped suffix when nothing was skipped", () => {
  assert.equal(
    stripAnsi(formatSecuritySummary(result())),
    "security: no flags",
  );
  assert.equal(
    stripAnsi(formatSecuritySummary(result({ complete: false }))),
    "security: no flags, but scan incomplete — acknowledgement required",
  );
  const flagged = stripAnsi(
    formatSecuritySummary(
      result({
        flags: [
          {
            kind: "network-url",
            severity: "low",
            file: "SKILL.md",
            detail: "https://example.com",
          },
        ],
        counts: { "network-url": 1 },
      }),
    ),
  );
  assert.match(flagged, /^security: 1 flag\(s\) /);
  assert.ok(!flagged.includes("skipped:"));
});

test("formatSecuritySummary renders all skip counts in both branches", () => {
  const skipped = {
    binary: 1,
    oversize: 2,
    brokenLinks: 3,
    escapingLinks: 4,
    unresolvableLinks: 5,
  };
  const expected =
    " · skipped: binary=1 oversize=2 broken-links=3 escaping-links=4 unresolvable-links=5";

  const noFlags = stripAnsi(formatSecuritySummary(result({ skipped })));
  assert.equal(noFlags, `security: no flags${expected}`);

  const incompleteNoFlags = stripAnsi(
    formatSecuritySummary(result({ skipped, complete: false })),
  );
  assert.equal(
    incompleteNoFlags,
    `security: no flags, but scan incomplete — acknowledgement required${expected}`,
  );

  const flagged = stripAnsi(
    formatSecuritySummary(
      result({
        skipped,
        flags: [
          {
            kind: "bundled-script",
            severity: "medium",
            file: "run.sh",
            detail: "bundled script: run.sh",
          },
        ],
        counts: { "bundled-script": 1 },
      }),
    ),
  );
  assert.match(flagged, /^security: 1 flag\(s\) /);
  assert.ok(flagged.endsWith(expected));
});
