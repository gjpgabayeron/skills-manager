/**
 * Terminal chrome for human CLI output: clack-style bar framing, markers,
 * semantic color, aligned tables, and a stderr spinner.
 *
 * Pure formatting helpers. When framing is disabled (non-TTY, e.g. pipes,
 * CI, or test harnesses) every helper degrades to plain text and the frame
 * helpers return no lines, so piped and --json output stay byte-identical.
 * NO_COLOR / TERM=dumb suppress color only; framing and glyphs remain.
 * Color uses Node's util.styleText when available (Node >= 20.12);
 * engines admits >= 20.0, so absence degrades to identity gracefully.
 */

import util from "node:util";

export interface TableOptions {
  /** Per-cell styler applied after padding (cells measured unstyled). */
  styler?: (column: number, text: string) => string;
  /** Spaces between columns (default 2). */
  gutter?: number;
}

export interface CliStyle {
  /** Framing/glyphs/tables active (interactive terminal). */
  framed: boolean;
  /** ANSI color active (framed and not NO_COLOR/TERM=dumb). */
  colored: boolean;
  bold: (text: string) => string;
  dim: (text: string) => string;
  green: (text: string) => string;
  yellow: (text: string) => string;
  red: (text: string) => string;
  cyan: (text: string) => string;
  /** Opening frame line(s) for a command; [] when not framed. */
  intro: (title: string) => string[];
  /** Closing frame line(s) for a command; [] when not framed. */
  outro: (message: string) => string[];
  /** Titled note block under the bar; [] when not framed. */
  note: (body: string, title?: string) => string[];
  /** Prefix every line with the bar (unchanged when not framed). */
  bar: (lines: string[]) => string[];
  success: (message: string) => string;
  info: (message: string) => string;
  warn: (message: string) => string;
  error: (message: string) => string;
  /**
   * Aligned columns when framed; tab-joined cells (legacy format) when not.
   */
  table: (rows: string[][], options?: TableOptions) => string[];
}

const identity = (text: string): string => text;

function makeColorFn(
  format: Parameters<typeof util.styleText>[0],
): (text: string) => string {
  if (typeof util.styleText !== "function") return identity;
  const fn = util.styleText;
  return (text) => fn(format, text);
}

const BAR = "│";
const GLYPH_SUCCESS = "◆";
const GLYPH_INFO = "◆";
const GLYPH_WARN = "▲";
const GLYPH_ERROR = "■";

const BANNER_LINES = [
  " ██████╗ ██████╗ ██╗███████╗███╗   ███╗",
  " ██╔══██╗██╔══██╗██║██╔════╝████╗ ████║",
  " ██████╔╝██████╔╝██║███████╗██╔████╔██║",
  " ██╔═══╝ ██╔══██╗██║╚════██║██║╚██╔╝██║",
  " ██║     ██║  ██║██║███████║██║ ╚═╝ ██║",
  " ╚═╝     ╚═╝  ╚═╝╚═╝╚══════╝╚═╝     ╚═╝",
];

/** Banner gradient ends: white → deep prism blue (#0B16C9). */
const BANNER_GRADIENT_START: readonly [number, number, number] = [
  255, 255, 255,
];
const BANNER_GRADIENT_END: readonly [number, number, number] = [11, 22, 201];
const ANSI_RESET = "\x1b[0m";

function lerpChannel(start: number, end: number, t: number): number {
  return Math.round(start + (end - start) * t);
}

/**
 * Truecolor support advertised via COLORTERM (Windows Terminal, VS Code,
 * most modern terminals). Absent on classic conhost and older terminals,
 * where raw 38;2 sequences would render as garbage.
 */
export function supportsTruecolor(): boolean {
  const colorTerm = process.env["COLORTERM"];
  return colorTerm === "truecolor" || colorTerm === "24bit";
}

/**
 * ASCII-art Prism banner for root help. Returns no lines when not framed,
 * so piped/CI/test output stays clean. Truecolor gradient (top-to-bottom,
 * white → deep blue) when the terminal advertises it; otherwise the block
 * art in cyan when colored, plain when NO_COLOR.
 */
export function renderBanner(style: CliStyle): string[] {
  if (!style.framed) return [];
  const lines = BANNER_LINES.map((line) => line.trimEnd());
  if (!(style.colored && supportsTruecolor())) {
    return lines.map((line) => (style.colored ? style.cyan(line) : line));
  }
  const [startR, startG, startB] = BANNER_GRADIENT_START;
  const [endR, endG, endB] = BANNER_GRADIENT_END;
  return lines.map((line, lineIndex) => {
    const t = lines.length <= 1 ? 0 : lineIndex / (lines.length - 1);
    const r = lerpChannel(startR, endR, t);
    const g = lerpChannel(startG, endG, t);
    const b = lerpChannel(startB, endB, t);
    let out = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line.charAt(i);
      if (ch === " ") {
        out += " ";
        continue;
      }
      out += `\x1b[38;2;${r};${g};${b}m${ch}`;
    }
    return out + ANSI_RESET;
  });
}

export function createStyle(options: {
  framed: boolean;
  colored: boolean;
}): CliStyle {
  const { framed, colored } = options;
  const bold = colored ? makeColorFn("bold") : identity;
  const dim = colored ? makeColorFn("dim") : identity;
  const green = colored ? makeColorFn("green") : identity;
  const yellow = colored ? makeColorFn("yellow") : identity;
  const red = colored ? makeColorFn("red") : identity;
  const cyan = colored ? makeColorFn("cyan") : identity;

  const bar = (lines: string[]): string[] =>
    framed ? lines.map((l) => (l === "" ? BAR : `${BAR}  ${l}`)) : [...lines];

  const intro = (title: string): string[] =>
    framed ? [`${BAR}  ${bold(title)}`, BAR] : [];

  const outro = (message: string): string[] =>
    framed ? [BAR, `└  ${message}`] : [];

  const note = (body: string, title?: string): string[] => {
    if (!framed) return [];
    const bodyLines = body.split("\n").map((l) => `  ${l}`);
    const titled =
      title === undefined ? bodyLines : [`  ${bold(title)}`, ...bodyLines];
    return bar(titled);
  };

  const success = (message: string): string =>
    framed ? `${green(GLYPH_SUCCESS)} ${message}` : message;
  const info = (message: string): string =>
    framed ? `${cyan(GLYPH_INFO)} ${message}` : message;
  const warn = (message: string): string =>
    framed ? `${yellow(GLYPH_WARN)} ${message}` : message;
  const error = (message: string): string =>
    framed ? `${red(GLYPH_ERROR)} ${message}` : message;

  const table = (
    rows: string[][],
    tableOptions: TableOptions = {},
  ): string[] => {
    if (!framed) return rows.map((row) => row.join("\t"));
    const gutter = " ".repeat(tableOptions.gutter ?? 2);
    const columnCount = Math.max(0, ...rows.map((r) => r.length));
    const widths: number[] = [];
    for (let c = 0; c < columnCount; c++) {
      widths[c] = Math.max(...rows.map((r) => (r[c] ?? "").length));
    }
    const styler = tableOptions.styler;
    return rows.map((row) => {
      const cells: string[] = [];
      for (let c = 0; c < row.length; c++) {
        const raw = row[c] ?? "";
        const width = widths[c] ?? raw.length;
        // The last column is never padded: trailing spaces carry no
        // alignment value and survive trimEnd when a styler wraps them.
        const padded = c < row.length - 1 ? raw.padEnd(width) : raw;
        cells.push(styler === undefined ? padded : styler(c, padded));
      }
      return cells.join(gutter).trimEnd();
    });
  };

  return {
    framed,
    colored,
    bold,
    dim,
    green,
    yellow,
    red,
    cyan,
    intro,
    outro,
    note,
    bar,
    success,
    info,
    warn,
    error,
    table,
  };
}

/** Style derived from this process's stdout and environment. */
export function detectStyle(): CliStyle {
  const framed = process.stdout.isTTY === true;
  const colored =
    framed &&
    process.env["NO_COLOR"] === undefined &&
    process.env["TERM"] !== "dumb";
  return createStyle({ framed, colored });
}

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/**
 * Run `task` with a braille spinner on stderr while it works. Only spins
 * when stderr is an interactive terminal; otherwise runs the task directly.
 * The spinner line is cleared on completion; errors propagate unchanged.
 */
export async function withSpinner<T>(
  style: CliStyle,
  message: string,
  task: () => Promise<T>,
): Promise<T> {
  if (!style.framed || process.stderr.isTTY !== true) {
    return task();
  }
  let frameIndex = 0;
  const frame = (): string =>
    SPINNER_FRAMES[frameIndex++ % SPINNER_FRAMES.length] ?? "";
  process.stderr.write(`${style.cyan(frame())} ${message}`);
  const timer = setInterval(() => {
    process.stderr.write(`\r${style.cyan(frame())} ${message}`);
  }, 80);
  try {
    return await task();
  } finally {
    clearInterval(timer);
    process.stderr.write(`\r${" ".repeat(message.length + 2)}\r`);
  }
}
