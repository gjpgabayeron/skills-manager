/** `prismctl scan` — inventory the Library (read-only). */

import { Command } from "commander";

import { scanLibrary } from "../../core/scan.js";
import { defaultHomeDir, resolveLibraryDir, style } from "../context.js";
import { emitFrame, formatScanHuman } from "../format.js";
import { withSpinner } from "../style.js";

interface ScanOptions {
  library?: string;
  json?: boolean;
}

export function scanCommand(): Command {
  return new Command("scan")
    .description("Inventory the Library (read-only)")
    .option("--library <path>", "Library directory (default ~/.agents/skills)")
    .option("--json", "Machine-readable output")
    .action(async (options: ScanOptions) => {
      const library = resolveLibraryDir(defaultHomeDir(), options.library);
      const entries = options.json
        ? await scanLibrary(library)
        : await withSpinner(style, "Scanning Library", () =>
            scanLibrary(library),
          );
      if (options.json) {
        process.stdout.write(`${JSON.stringify(entries, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl scan"));
        process.stdout.write(formatScanHuman(entries));
        emitFrame(style.outro(`${entries.length} skill(s) in Library`));
      }
    });
}
