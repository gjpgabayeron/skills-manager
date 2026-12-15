/** `prismctl update` — check or apply a guarded upstream update. */

import { Command } from "commander";

import { applyGuardedUpdate, checkGuardedUpdate } from "../../core/update.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame, formatSecuritySummary } from "../format.js";
import { withSpinner } from "../style.js";

interface UpdateOptions {
  from: string;
  apply?: boolean;
  acknowledgeRisk?: boolean;
  folder?: string;
  ref?: string;
  commit?: string;
  baseHash?: string;
  home?: string;
  library?: string;
  json?: boolean;
}

export function updateCommand(): Command {
  return new Command("update")
    .description("Check/apply a guarded upstream update for a Library skill")
    .argument("<name>", "Library skill name")
    .requiredOption("--from <spec>", "Upstream source (required)")
    .option("--apply", "Apply upstream-only changes (default: check only)")
    .option(
      "--acknowledge-risk",
      "Proceed despite high-severity security flags",
    )
    .option("--folder <path>", "Folder inside the source repo")
    .option("--ref <value>", "Git ref to check out")
    .option("--commit <sha>", "Commit to check out")
    .option(
      "--base-hash <hash>",
      "Base snapshot hash (default: latest recorded)",
    )
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--json", "Machine-readable output")
    .action(async (name: string, options: UpdateOptions) => {
      const apply = options.apply ?? false;
      const json = options.json ?? false;
      const home = options.home ?? defaultHomeDir();
      const libraryDir = resolveLibraryDir(home, options.library);
      const paths = getPaths();
      const input = {
        name,
        libraryDir,
        paths,
        spec: options.from,
        ...(options.folder ? { folderPath: options.folder } : {}),
        ...(options.ref ? { ref: options.ref } : {}),
        ...(options.commit ? { commit: options.commit } : {}),
        ...(options.baseHash ? { baseHash: options.baseHash } : {}),
      };
      const updateTask = async (): Promise<
        Awaited<ReturnType<typeof checkGuardedUpdate>>
      > =>
        apply
          ? await applyGuardedUpdate({
              ...input,
              ...(options.acknowledgeRisk ? { acknowledgeRisk: true } : {}),
            })
          : await checkGuardedUpdate(input);
      const result = json
        ? await updateTask()
        : await withSpinner(
            style,
            `${apply ? "Applying" : "Checking"} update for ${name}`,
            updateTask,
          );
      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        emitFrame(style.intro("prismctl update"));
        console.log(
          `update ${result.name}: base ${style.dim(result.baseHash.slice(0, 12))} local ${style.dim(result.localHash.slice(0, 12))} upstream ${style.dim(result.upstreamHash.slice(0, 12))} ${result.blocked ? style.red(`BLOCKED by ${result.conflicts.length} conflict(s)`) : "no conflicts"}`,
        );
        if (result.upstreamChanges.length > 0) {
          console.log(
            `upstream changes (${result.upstreamChanges.length}): ${result.upstreamChanges.join(", ")}`,
          );
        }
        if (result.localChanges.length > 0) {
          console.log(
            `local changes kept (${result.localChanges.length}): ${result.localChanges.join(", ")}`,
          );
        }
        if (result.conflicts.length > 0) {
          console.log(
            `conflicts (${result.conflicts.length}): ${result.conflicts.join(", ")}`,
          );
        }
        console.log(formatSecuritySummary(result.security));
        emitFrame(
          style.outro(
            result.blocked
              ? "blocked \u2014 nothing applied"
              : apply
                ? "update applied"
                : "check complete",
          ),
        );
      }
    });
}
