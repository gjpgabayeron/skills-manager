/** `prismctl doctor` — report drift, stale copies, broken links, budget overruns. */

import { Command } from "commander";

import { runDoctor } from "../../core/doctor.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame } from "../format.js";
import { withSpinner } from "../style.js";

interface DoctorOptions {
  home?: string;
  library?: string;
  project?: string;
  json?: boolean;
}

export function doctorCommand(): Command {
  return new Command("doctor")
    .description(
      "Report drift, stale copies, broken links, budget overruns. Exits 1 when findings exist",
    )
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--project <path>", "Also check placements under this project")
    .option("--json", "Machine-readable output")
    .action(async (options: DoctorOptions) => {
      const json = options.json ?? false;
      const homeDir = options.home ?? defaultHomeDir();
      const paths = getPaths();
      const doctorInput = {
        homeDir,
        libraryDir: resolveLibraryDir(homeDir, options.library),
        paths,
        ...(options.project !== undefined
          ? { projectDir: options.project }
          : {}),
      };
      const report = json
        ? await runDoctor(doctorInput)
        : await withSpinner(style, "Running doctor checks", () =>
            runDoctor(doctorInput),
          );
      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        emitFrame(style.intro("prismctl doctor"));
        console.log(
          `doctor: ${report.summary.totalFindings} finding(s) — ` +
            `${report.summary.driftedLinked} drifted-linked, ` +
            `${report.summary.staleCopies} stale-copy, ` +
            `${report.summary.divergedCopies} diverged-copy, ` +
            `${report.summary.brokenLinks} broken-link, ` +
            `${report.summary.budgetOverruns} budget overrun(s)`,
        );
        const displayPath = (p: string): string =>
          style.framed && p.startsWith(homeDir)
            ? `~${p.slice(homeDir.length)}`
            : p;
        const findingRows = report.findings.map((f) => [
          f.kind,
          f.name,
          displayPath(f.path),
          f.currentHash ? f.currentHash.slice(0, 12) : "broken",
          ...(f.snapshotDir
            ? [`snapshotted: ${displayPath(f.snapshotDir)}`]
            : []),
        ]);
        for (const line of style.table(findingRows, {
          styler: (column, text) => {
            if (column !== 0) return text;
            const kind = text.trim();
            return kind === "drifted-linked" || kind === "stale-copy"
              ? style.yellow(text)
              : style.red(text);
          },
        })) {
          console.log(line);
        }
        const budgetRows = report.budget.map((b) => [
          "budget",
          `${b.hostId} (${b.label})`,
          `${b.totalChars} chars / ${b.budgetChars ?? "unknown"} budget`,
          `${b.skillCount} skill(s)`,
          ...(b.overBudget ? ["OVER BUDGET"] : []),
          ...(b.entriesOverCap.length > 0
            ? [`descriptions over cap: ${b.entriesOverCap.join(", ")}`]
            : []),
        ]);
        for (const line of style.table(budgetRows, {
          styler: (column, text) =>
            column === 0 && text.trim() === "budget"
              ? style.dim(text)
              : column === 4 && text.trim() === "OVER BUDGET"
                ? style.red(text)
                : text,
        })) {
          console.log(line);
        }
        console.log(
          `snapshot store: ${report.snapshotStore.count} revision(s), ${report.snapshotStore.totalBytes} bytes at ${style.dim(report.snapshotStore.dir)}`,
        );
        if (!style.framed) {
          console.log(
            report.healthy
              ? style.success("doctor: healthy")
              : style.error("doctor: issues found"),
          );
        }
        emitFrame(style.outro(report.healthy ? "healthy" : "issues found"));
      }
      if (!report.healthy) process.exitCode = 1;
    });
}
