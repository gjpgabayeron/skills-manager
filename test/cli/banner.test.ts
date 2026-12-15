import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createStyle,
  renderBanner,
  supportsTruecolor,
} from "../../src/cli/style.js";

const ESC = "\u001b";

function withEnv(
  updates: Record<string, string | undefined>,
  fn: () => void,
): void {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(updates)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe("renderBanner", () => {
  it("returns no lines when not framed (piped/CI stays clean)", () => {
    const style = createStyle({ framed: false, colored: false });
    assert.deepEqual(renderBanner(style), []);
  });

  it("renders plain block art when framed without color", () => {
    const style = createStyle({ framed: true, colored: false });
    const lines = renderBanner(style);
    assert.equal(lines.length, 6);
    assert.ok(lines.every((line) => !line.includes(ESC)));
    assert.ok((lines[0] ?? "").startsWith(" ██████╗"));
  });

  it("falls back to cyan (no truecolor escapes) without COLORTERM", () => {
    withEnv({ FORCE_COLOR: "1", COLORTERM: undefined }, () => {
      const style = createStyle({ framed: true, colored: true });
      const lines = renderBanner(style);
      assert.equal(lines.length, 6);
      assert.ok(lines.every((line) => !line.includes("38;2;")));
    });
  });

  it("renders the RGB gradient when COLORTERM advertises truecolor", () => {
    withEnv({ FORCE_COLOR: "1", COLORTERM: "truecolor" }, () => {
      const style = createStyle({ framed: true, colored: true });
      const lines = renderBanner(style);
      assert.equal(lines.length, 6);
      const first = lines[0] ?? "";
      assert.ok(first.startsWith(` ${ESC}[38;2;`));
      assert.ok(first.endsWith(`${ESC}[0m`));
      // Vertical gradient: top row pure white, bottom row deep blue.
      assert.ok(first.includes("38;2;255;255;255"));
      assert.ok((lines[5] ?? "").includes("38;2;11;22;201"));
      assert.ok((lines[5] ?? "").endsWith(`${ESC}[0m`));
    });
  });
});

describe("supportsTruecolor", () => {
  it("is true only for truecolor/24bit COLORTERM values", () => {
    withEnv({ COLORTERM: "truecolor" }, () => {
      assert.equal(supportsTruecolor(), true);
    });
    withEnv({ COLORTERM: "24bit" }, () => {
      assert.equal(supportsTruecolor(), true);
    });
    withEnv({ COLORTERM: undefined }, () => {
      assert.equal(supportsTruecolor(), false);
    });
    withEnv({ COLORTERM: "yes" }, () => {
      assert.equal(supportsTruecolor(), false);
    });
  });
});
