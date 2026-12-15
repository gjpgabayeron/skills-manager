/** `prismctl import` — preview adoption of an existing skill collection. */

import { Command, Option } from "commander";
import { join } from "node:path";

import {
  buildImportPlan,
  scanHostPlacements,
  type ImportPlan,
} from "../../core/import-plan.js";
import { readGlobalSkillLock } from "../../core/locks.js";
import { scanLibrary } from "../../core/scan.js";
import { hostRootDescriptors } from "../../hosts/registry.js";
import { UsageError } from "../args.js";
import { defaultHomeDir, resolveLibraryDir, style } from "../context.js";
import { emitFrame, formatImportHuman } from "../format.js";
import { withSpinner } from "../style.js";

interface ImportCommandOptions {
  home?: string;
  library?: string;
  project?: string;
  json?: boolean;
  apply?: boolean;
}

export function importCommand(): Command {
  return new Command("import")
    .description("Preview adoption of an existing skill collection (read-only)")
    .option("--home <path>", "Home directory to scan (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--project <path>", "Also scan placements under this project")
    .option("--json", "Machine-readable output")
    .addOption(new Option("--apply").hideHelp())
    .action(async (options: ImportCommandOptions) => {
      if (options.apply) {
        throw new UsageError(
          "import --apply is not available; use 'plan'/'apply' with a manifest (Phase 3 placement flow)",
        );
      }
      const homeDir = options.home ?? defaultHomeDir();
      const library = resolveLibraryDir(homeDir, options.library);
      const prepareImport = async (): Promise<ImportPlan> => {
        const libraryEntries = await scanLibrary(library);
        const lock = await readGlobalSkillLock(
          join(homeDir, ".agents", ".skill-lock.json"),
        );
        const placements = await scanHostPlacements(
          hostRootDescriptors({
            homeDir,
            ...(options.project === undefined
              ? {}
              : { projectDir: options.project }),
          }),
        );
        return buildImportPlan({
          libraryEntries,
          placements,
          lockEntries: lock?.entries ?? [],
        });
      };
      const plan = options.json
        ? await prepareImport()
        : await withSpinner(style, "Previewing import", prepareImport);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl import"));
        process.stdout.write(formatImportHuman(plan));
        emitFrame(style.outro(`${plan.summary.total} name(s) previewed`));
      }
    });
}
