/** `prismctl import` — preview adoption of an existing skill collection. */

import { Command, Option } from "commander";
import { join } from "node:path";

import {
  buildImportPlan,
  scanHostPlacements,
  type ImportPlan,
} from "../../core/import-plan.js";
import {
  readGlobalSkillLock,
  readProjectSkillsLock,
} from "../../core/locks.js";
import {
  listReceiptIds,
  readReceipt,
  receiptFilePath,
  type ApplyReceipt,
} from "../../core/receipts.js";
import { scanLibrary } from "../../core/scan.js";
import { hostRootDescriptors } from "../../hosts/registry.js";
import { readJournalEntries } from "../../state/journal.js";
import { UsageError } from "../args.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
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
      const warnings: string[] = [];
      const prepareImport = async (): Promise<ImportPlan> => {
        const libraryEntries = await scanLibrary(library);
        const globalLock = await readGlobalSkillLock(
          join(homeDir, ".agents", ".skill-lock.json"),
        );
        const projectLock =
          options.project === undefined
            ? null
            : await readProjectSkillsLock(
                join(options.project, "skills-lock.json"),
              );
        // Project lock entries take precedence over global entries for the
        // same name (the project pin is the more specific provenance).
        const lockEntries = [
          ...(projectLock?.entries ?? []),
          ...(globalLock?.entries ?? []),
        ];
        const placements = await scanHostPlacements(
          hostRootDescriptors({
            homeDir,
            ...(options.project === undefined
              ? {}
              : { projectDir: options.project }),
          }),
        );
        const paths = getPaths();
        const managedHashes = new Set<string>();
        const removedTargets = new Set<string>();
        const rolledBackReceipts = new Set<string>();
        for (const entry of await readJournalEntries(paths)) {
          const type = entry["type"];
          const hash = entry["hash"];
          if (
            (type === "install" ||
              type === "delegated-import" ||
              type === "update" ||
              type === "fork-adopt") &&
            typeof hash === "string"
          ) {
            managedHashes.add(hash);
          }
          if (type === "rollback") {
            const removedTargetsRaw = entry["removedTargets"];
            if (Array.isArray(removedTargetsRaw)) {
              for (const target of removedTargetsRaw) {
                if (typeof target === "string") removedTargets.add(target);
              }
            } else {
              const receiptId = entry["receiptId"];
              if (typeof receiptId === "string") {
                rolledBackReceipts.add(receiptId);
              }
            }
          }
        }
        // Placement receipts record managed Library revisions only for
        // entries that still own a placement: created entries not removed
        // by a rollback journal record (mirrors doctor's ownership fold).
        for (const receiptId of await listReceiptIds(paths)) {
          if (rolledBackReceipts.has(receiptId)) continue;
          let receipt: ApplyReceipt;
          try {
            receipt = await readReceipt(receiptFilePath(paths, receiptId));
          } catch (error) {
            warnings.push(
              `skipping receipt ${receiptId}: ${error instanceof Error ? error.message : String(error)}`,
            );
            continue;
          }
          for (const [index, entry] of receipt.entries.entries()) {
            if (!entry.created) continue;
            if (removedTargets.has(entry.targetPath)) continue;
            const revisionHash: unknown = entry.revisionHash;
            if (typeof revisionHash !== "string") {
              warnings.push(
                `skipping receipt ${receiptId} entry ${String(index)}: revisionHash is not a string`,
              );
              continue;
            }
            if (revisionHash.length > 0) {
              managedHashes.add(revisionHash);
            }
          }
        }
        return buildImportPlan({
          libraryEntries,
          placements,
          managedHashes,
          lockEntries,
        });
      };
      const plan = options.json
        ? await prepareImport()
        : await withSpinner(style, "Previewing import", prepareImport);
      for (const warning of warnings) {
        process.stderr.write(`${style.warn(`warning: ${warning}`)}\n`);
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl import"));
        process.stdout.write(formatImportHuman(plan));
        emitFrame(style.outro(`${plan.summary.total} name(s) previewed`));
      }
    });
}
