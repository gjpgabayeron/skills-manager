/** `prismctl search` — search skills.sh and GitHub, annotated with Library state. */

import { Command, InvalidArgumentError, Option } from "commander";

import { scanHostPlacements } from "../../core/import-plan.js";
import { scanLibrary } from "../../core/scan.js";
import { hostRootDescriptors } from "../../hosts/registry.js";
import { searchGitHub } from "../../sources/github.js";
import {
  searchSkillsSh,
  type FetchLike,
  type SearchRequestOptions,
} from "../../sources/skills-sh.js";
import {
  annotateSearchResults,
  type AnnotatedSearchResult,
  type LibraryProvenance,
  type SearchResult,
} from "../../sources/types.js";
import { readJournalEntries, type JournalEntry } from "../../state/journal.js";
import {
  defaultHomeDir,
  getPaths,
  resolveLibraryDir,
  style,
} from "../context.js";
import { withSpinner } from "../style.js";

/** Provenance extraction from install/update journal records (SM-001, R-002). */
export function journalLibraryProvenance(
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
      "hash",
      "libraryPath",
    ] as const) {
      const value = entry[field];
      if (typeof value === "string") record[field] = value;
    }
    records.push(record);
  }
  return records;
}

export interface SearchSourceError {
  source: "skills-sh" | "github";
  message: string;
}

export interface SearchDependencies {
  fetchFn?: FetchLike;
  readJournal?: () => Promise<JournalEntry[]>;
  stdout?: (line: string) => void;
  stderr?: (text: string) => void;
}

interface SearchOptions {
  source: string;
  limit?: number;
  home?: string;
  library?: string;
  json?: boolean;
}

export function searchCommand(deps: SearchDependencies = {}): Command {
  const writeOut =
    deps.stdout ??
    ((line: string): void => {
      console.log(line);
    });
  const writeErr =
    deps.stderr ??
    ((text: string): void => {
      process.stderr.write(text);
    });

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
      const runSearch = async (): Promise<{
        annotated: AnnotatedSearchResult[];
        errors: SearchSourceError[];
      }> => {
        const libraryEntries = await scanLibrary(libraryDir);
        const placements = await scanHostPlacements(
          hostRootDescriptors({ homeDir: home }),
        );
        const results: SearchResult[] = [];
        const errors: SearchSourceError[] = [];
        let attempted = 0;
        const clientOptions: SearchRequestOptions = {
          ...(limit === undefined ? {} : { limit }),
          ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
        };
        const runSource = async (
          kind: "skills-sh" | "github",
          label: string,
          search: () => Promise<SearchResult[]>,
        ): Promise<void> => {
          attempted += 1;
          try {
            results.push(...(await search()));
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "unknown error";
            errors.push({ source: kind, message });
            const detail = message.replace(
              /^(?:skills\.sh|GitHub) search failed:\s*/i,
              "",
            );
            writeErr(`prismctl: ${label} search failed: ${detail}\n`);
          }
        };
        if (source === "all" || source === "skills-sh") {
          await runSource("skills-sh", "skills.sh", () =>
            searchSkillsSh(query, clientOptions),
          );
        }
        if (source === "all" || source === "github") {
          await runSource("github", "github", () =>
            searchGitHub(query, clientOptions),
          );
        }
        // Only all-source failure is fatal; a partial result set (even an
        // explicit zero-result success from one source) exits 0 with the
        // per-source failures reported in stderr and JSON `errors` (SM-005).
        if (attempted > 0 && errors.length === attempted) {
          throw new Error(errors[0]?.message ?? "search failed");
        }
        let libraryProvenance: LibraryProvenance[] = [];
        try {
          const entries =
            deps.readJournal !== undefined
              ? await deps.readJournal()
              : await readJournalEntries(getPaths());
          libraryProvenance = journalLibraryProvenance(entries);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          writeErr(
            `prismctl: warning: journal provenance unavailable: ${message}\n`,
          );
        }
        return {
          annotated: annotateSearchResults(results, {
            libraryEntries,
            placements,
            libraryProvenance,
          }),
          errors,
        };
      };
      const searchMessage =
        source === "all"
          ? "Searching skills.sh and GitHub"
          : source === "skills-sh"
            ? "Searching skills.sh"
            : "Searching GitHub";
      const outcome = json
        ? await runSearch()
        : await withSpinner(style, searchMessage, runSearch);
      if (json) {
        writeOut(
          JSON.stringify(
            { results: outcome.annotated, errors: outcome.errors },
            null,
            2,
          ),
        );
      } else {
        for (const line of style.intro("prismctl search")) writeOut(line);
        for (const item of outcome.annotated) {
          const library = item.library;
          const placements =
            library.placements.length > 0
              ? ` placements:${library.placements.join(",")}`
              : "";
          let state: string;
          let styled: string;
          if (library.match === "identity") {
            state = `installed ${library.revisionHash.slice(0, 12)}${placements}`;
            styled = style.green(state);
          } else if (library.match === "name-only") {
            state = `name match (ambiguous)${placements}`;
            styled = style.yellow(state);
          } else {
            state = `not installed${placements}`;
            styled = style.dim(state);
          }
          writeOut(
            `${item.source}\t${item.name}\t${styled}\t${item.description ?? ""}`,
          );
        }
        for (const line of style.outro(
          `${String(outcome.annotated.length)} result(s)`,
        )) {
          writeOut(line);
        }
      }
    });
}
