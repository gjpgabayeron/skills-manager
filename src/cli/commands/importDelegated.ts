/** `prismctl import-delegated` — import a delegated-CLI placement into the Library. */

import { Command } from "commander";

import { importDelegatedInstall } from "../../sources/delegated.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame, formatSecuritySummary } from "../format.js";

interface ImportDelegatedOptions {
  name?: string;
  source?: string;
  acknowledgeRisk?: boolean;
  home?: string;
  library?: string;
  json?: boolean;
}

export function importDelegatedCommand(): Command {
  return new Command("import-delegated")
    .description(
      "Import a delegated-CLI placement into the Library (lower confidence)",
    )
    .argument(
      "<path>",
      "Placed skill folder (e.g. an agent's skills directory entry)",
    )
    .option("--name <name>", "Skill name (default: folder name)")
    .option("--source <label>", "Provenance label, e.g. npm:@scope/name")
    .option(
      "--acknowledge-risk",
      "Proceed despite high-severity security flags",
    )
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--json", "Machine-readable output")
    .action(async (placedPath: string, options: ImportDelegatedOptions) => {
      const json = options.json ?? false;
      const home = options.home ?? defaultHomeDir();
      const libraryDir = resolveLibraryDir(home, options.library);
      const paths = getPaths();
      const result = await importDelegatedInstall({
        placedPath,
        libraryDir,
        paths,
        ...(options.name ? { name: options.name } : {}),
        ...(options.source ? { source: options.source } : {}),
        ...(options.acknowledgeRisk ? { acknowledgeRisk: true } : {}),
      });
      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        emitFrame(style.intro("prismctl import-delegated"));
        console.log(
          `imported ${result.name} ${result.hash.slice(0, 12)} -> ${result.libraryPath} (lower-confidence provenance)`,
        );
        console.log(formatSecuritySummary(result.security));
        emitFrame(style.outro("imported to Library (lower confidence)"));
      }
    });
}
