import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createStyle, detectStyle, withSpinner } from "../../src/cli/style.js";

const ESCAPE = "";

function stripSequences(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    if (s.charAt(i) === ESCAPE && s.charAt(i + 1) === "[") {
      i += 2;
      while (i < s.length && s.charAt(i) !== "m") i += 1;
      i += 1;
    } else {
      out += s.charAt(i);
      i += 1;
    }
  }
  return out;
}

const stripAnsi = (s: string): string => stripSequences(s);

describe("createStyle (disabled)", () => {
  const style = createStyle({ framed: false, colored: false });

  test("frame helpers produce no lines", () => {
    assert.deepEqual(style.intro("prismctl scan"), []);
    assert.deepEqual(style.outro("done"), []);
    assert.deepEqual(style.note("body", "Title"), []);
  });

  test("bar and log lines pass through unchanged", () => {
    assert.deepEqual(style.bar(["a", ""]), ["a", ""]);
    assert.equal(style.success("ok"), "ok");
    assert.equal(style.warn("careful"), "careful");
    assert.equal(style.error("bad"), "bad");
    assert.equal(style.info("note"), "note");
  });

  test("color functions are identity", () => {
    for (const fn of [
      style.bold,
      style.dim,
      style.green,
      style.yellow,
      style.red,
      style.cyan,
    ]) {
      assert.equal(fn("x"), "x");
    }
  });

  test("table tab-joins cells (legacy piped format)", () => {
    assert.deepEqual(
      style.table([
        ["a", "bb"],
        ["ccc", "d"],
      ]),
      ["a\tbb", "ccc\td"],
    );
  });
});

describe("createStyle (framed, no color)", () => {
  const style = createStyle({ framed: true, colored: false });

  test("intro/outro use the bar frame", () => {
    assert.deepEqual(style.intro("prismctl scan"), ["│  prismctl scan", "│"]);
    assert.deepEqual(style.outro("done"), ["│", "└  done"]);
  });

  test("note prefixes title and body under the bar", () => {
    assert.deepEqual(style.note("line1\nline2", "Title"), [
      "│    Title",
      "│    line1",
      "│    line2",
    ]);
    assert.deepEqual(style.note("only"), ["│    only"]);
  });

  test("log lines carry glyphs without ANSI codes", () => {
    assert.equal(style.success("ok"), "◆ ok");
    assert.equal(style.warn("careful"), "▲ careful");
    assert.equal(style.error("bad"), "■ bad");
    assert.equal(style.info("note"), "◆ note");
    for (const line of style.intro("t")) {
      assert.ok(!line.includes("["));
    }
  });

  test("table aligns columns with a two-space gutter", () => {
    assert.deepEqual(
      style.table([
        ["a", "bb"],
        ["ccc", "d"],
      ]),
      ["a    bb", "ccc  d"],
    );
  });
});

describe("createStyle (framed, colored)", () => {
  // Node's util.styleText suppresses ANSI on non-TTY stdout unless
  // FORCE_COLOR is set; tests run piped, so opt in explicitly.
  process.env["FORCE_COLOR"] = "1";
  const style = createStyle({ framed: true, colored: true });

  test("semantic colors emit ANSI codes", () => {
    assert.ok(style.green("x").includes("["));
    assert.ok(style.red("x").includes("["));
    assert.ok(style.dim("x").includes("["));
    assert.ok(style.bold("x").includes("["));
  });

  test("table styler colors padded cells", () => {
    const lines = style.table([["name", "ok"]], {
      styler: (_column, text) => style.green(text),
    });
    assert.equal(lines.length, 1);
    assert.ok((lines[0] ?? "").includes("["));
    assert.equal(stripAnsi(lines[0] ?? ""), "name  ok");
  });
});

describe("withSpinner", () => {
  const disabled = createStyle({ framed: false, colored: false });

  test("disabled: runs the task and returns its value", async () => {
    const value = await withSpinner(disabled, "Working", () =>
      Promise.resolve(42),
    );
    assert.equal(value, 42);
  });

  test("disabled: propagates task rejection", async () => {
    await assert.rejects(
      withSpinner(disabled, "Working", () => Promise.reject(new Error("boom"))),
      /boom/,
    );
  });
});

describe("detectStyle", () => {
  test("reports boolean framing/coloring consistent with stdout TTY", () => {
    const style = detectStyle();
    assert.equal(typeof style.framed, "boolean");
    assert.equal(typeof style.colored, "boolean");
    assert.equal(style.framed, process.stdout.isTTY === true);
    if (!style.framed) assert.equal(style.colored, false);
  });
});
