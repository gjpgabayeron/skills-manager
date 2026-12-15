/** `prismctl install` — fetch a skill into the Library only (unplaced). */

import { Command } from "commander";

import { installSkill } from "../../sources/install.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame, formatSecuritySummary } from "../format.js";
import { withSpinner } from "../style.js";

interface InstallOptions {
  folder?: string;
  ref?: string;
  commit?: string;
  name?: string;
  home?: string;
  library?: string;
  acknowledgeRisk?: boolean;
  json?: boolean;
}

export function installCommand(): Command {
  return new Command("install")
    .description("Fetch a skill into the Library only (unplaced)")
    .argument(
      "<spec>",
      "Skill source: skills.sh id, GitHub ref, local folder, or git URL",
    )
    .option("--folder <path>", "Folder inside the source repo")
    .option("--ref <value>", "Git ref to check out")
    .option("--commit <sha>", "Commit to check out")
    .option("--name <name>", "Override the skill name")
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option(
      "--acknowledge-risk",
      "Proceed despite high-severity security flags",
    )
    .option("--json", "Machine-readable output")
    .action(async (spec: string, options: InstallOptions) => {
      const json = options.json ?? false;
      const home = options.home ?? defaultHomeDir();
      const libraryDir = resolveLibraryDir(home, options.library);
      const paths = getPaths();
      const installTask = (): Promise<
        Awaited<ReturnType<typeof installSkill>>
      > =>
        installSkill({
          spec,
          libraryDir,
          paths,
          ...(options.folder ? { folderPath: options.folder } : {}),
          ...(options.ref ? { ref: options.ref } : {}),
          ...(options.commit ? { commit: options.commit } : {}),
          ...(options.name ? { name: options.name } : {}),
          ...(options.acknowledgeRisk ? { acknowledgeRisk: true } : {}),
        });
      const result = json
        ? await installTask()
        : await withSpinner(style, `Installing ${spec}`, installTask);
      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        emitFrame(style.intro("prismctl install"));
        console.log(
          `installed ${result.name} ${style.dim(result.hash.slice(0, 12))} -> ${style.dim(result.libraryPath)}${result.alreadyInstalled ? " (already installed)" : ""}`,
        );
        console.log(`${style.dim("snapshot:")} ${result.snapshotDir}`);
        console.log(formatSecuritySummary(result.security));
        emitFrame(style.outro("installed to Library (unplaced)"));
      }
    });
}
