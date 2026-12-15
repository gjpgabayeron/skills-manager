/** `prismctl status` — show managed state. */

import { Command } from "commander";

import { listReceiptIds } from "../../core/receipts.js";
import { scanLibrary } from "../../core/scan.js";
import { readJournalEntries } from "../../state/journal.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame } from "../format.js";

interface StatusOptions {
  home?: string;
  library?: string;
  json?: boolean;
}

export function statusCommand(): Command {
  return new Command("status")
    .description("Show managed state")
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--json", "Machine-readable output")
    .action(async (options: StatusOptions) => {
      const paths = getPaths();
      const homeDir = options.home ?? defaultHomeDir();
      const libraryPath = resolveLibraryDir(homeDir, options.library);
      const journal = await readJournalEntries(paths);
      const receiptIds = await listReceiptIds(paths);
      const latest = receiptIds[receiptIds.length - 1] ?? null;
      const libraryEntries = await scanLibrary(libraryPath);
      if (options.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              dataDir: paths.dataDir,
              libraryPath,
              libraryCount: libraryEntries.length,
              journalPath: paths.journalPath,
              journalEntries: journal.length,
              receiptsDir: paths.receiptsDir,
              receiptCount: receiptIds.length,
              latestReceiptId: latest,
            },
            null,
            2,
          )}\n`,
        );
      } else {
        emitFrame(style.intro("prismctl status"));
        process.stdout.write(
          [
            `data dir: ${paths.dataDir}`,
            `library: ${String(libraryEntries.length)} skills (${libraryPath})`,
            `journal: ${String(journal.length)} entries (${paths.journalPath})`,
            `receipts: ${String(receiptIds.length)} (latest: ${latest ?? "none"})`,
            "",
          ].join("\n"),
        );
        emitFrame(style.outro(`${receiptIds.length} receipt(s)`));
      }
    });
}
