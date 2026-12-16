/** `prismctl search` — search skills.sh and GitHub, annotated with Library state. */

import { Command, InvalidArgumentError, Option } from "commander";

import { scanHostPlacements } from "../../core/import-plan.js";
import { scanLibrary } from "../../core/scan.js";
import { hostRootDescriptors } from "../../hosts/registry.js";
import { searchGitHub } from "../../sources/github.js";
import { searchSkillsSh } from "../../sources/skills-sh.js";
import {
  annotateSearchResults,
  type LibraryProvenance,
  type SearchResult,
} from "../../sources/types.js";
import { readJournalEntries } from "../../state/journal.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { emitFrame } from "../format.js";
import { withSpinner } from "../style.js";

function journalLibraryProvenance(
  entries: readonly Record<string, unknown>[],
): LibraryProvenance[] {
  const records: LibraryProvenance[] = [];
  for (const entry of entries) {
    const type = entry["type"];
    if (
      type !== "install" &&
      type !== "delegated-import" &&
      type !== "update"
    ) {
      continue;
    }
    const name = entry["name"];
    if (typeof name !== "string") continue;
    const record: LibraryProvenance = { name };
    for (const field of [
      "source",
      "sourceUrl",
      "localPath",
      "placedPath",
      "folderPath",
      "owner",
      "repo",
    ] as const) {
      const value = entry[field];
      if (typeof value === "string") record[field] = value;
    }
    records.push(record);
  }
  return records;
}

interface SearchOptions {
  source: string;
  limit?: number;
  home?: string;
  library?: string;
  json?: boolean;
}

export function searchCommand(): Command {
  return new Command("search")
    .description("Search skills.sh and GitHub (annotated with Library state)")
    .argument("<query>", "Search terms")
    .addOption(
      new Option("--source <name>", "Source to search")
        .choices(["skills-sh", "github", "all"])
        .default("all"),
    )
    .option("--limit <n>", "Max results per source", (value: string) => {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new InvalidArgumentError("--limit must be a positive integer");
      }
      return parsed;
    })
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--json", "Machine-readable output")
    .action(async (query: string, options: SearchOptions) => {
      const source = options.source;
      const limit = options.limit;
      const json = options.json ?? false;
      const home = options.home ?? defaultHomeDir();
      const libraryDir = resolveLibraryDir(home, options.library);
      const runSearch = async () => {
        const libraryEntries = await scanLibrary(libraryDir);
        const placements = await scanHostPlacements(
          hostRootDescriptors({ homeDir: home }),
        );
        const results: SearchResult[] = [];
        const errors: string[] = [];
        let attempted = 0;
        const limitOpt = limit === undefined ? {} : { limit };
        if (source === "all" || source === "skills-sh") {
          attempted += 1;
          try {
            results.push(...(await searchSkillsSh(query, limitOpt)));
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "unknown error";
            errors.push(message);
            process.stderr.write(
              `prismctl: skills.sh search failed: ${message}\n`,
            );
          }
        }
        if (source === "all" || source === "github") {
          attempted += 1;
          try {
            results.push(...(await searchGitHub(query, limitOpt)));
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "unknown error";
            errors.push(message);
            process.stderr.write(
              `prismctl: github search failed: ${message}\n`,
            );
          }
        }
        if (attempted > 0 && results.length === 0 && errors.length > 0) {
          throw new Error(errors[0]);
        }
        const libraryProvenance = journalLibraryProvenance(
          await readJournalEntries(getPaths()),
        );
        return annotateSearchResults(results, {
          libraryEntries,
          placements,
          libraryProvenance,
        });
      };
      const searchMessage =
        source === "all"
          ? "Searching skills.sh and GitHub"
          : source === "skills-sh"
            ? "Searching skills.sh"
            : "Searching GitHub";
      const annotated = json
        ? await runSearch()
        : await withSpinner(style, searchMessage, runSearch);
      if (json) {
        console.log(JSON.stringify(annotated, null, 2));
      } else {
        emitFrame(style.intro("prismctl search"));
        for (const item of annotated) {
          const placements =
            item.library.placements.length > 0
              ? ` placements:${item.library.placements.join(",")}`
              : "";
          const state = item.library.installed
            ? item.library.ambiguous
              ? `name match (ambiguous)${placements}`
              : `installed ${(item.library.revisionHash ?? "").slice(0, 12)}${placements}`
            : `not installed${placements}`;
          const styled = item.library.installed
            ? item.library.ambiguous
              ? style.yellow(state)
              : style.green(state)
            : style.dim(state);
          console.log(
            `${item.source}\t${item.name}\t${styled}\t${item.description ?? ""}`,
          );
        }
        emitFrame(style.outro(`${annotated.length} result(s)`));
      }
    });
}
