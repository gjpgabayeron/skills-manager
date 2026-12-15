/**
 * Projection planning shared by the `plan` and `apply` commands: option
 * normalization (project/global scope selection) and the plan builder,
 * including `--adopt-conflicts` Fork adoption and manifest rewrite.
 */

import type { Command } from "commander";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { adoptUnmanagedAsFork } from "../core/forks.js";
import {
  parseManifest,
  serializeManifest,
  type PrismManifest,
} from "../core/manifest.js";
import { buildPlacementPlan, type PlacementPlan } from "../core/plan.js";
import { scanLibrary } from "../core/scan.js";
import type { StatePaths } from "../state/paths.js";
import { UsageError } from "./args.js";
import { getPaths } from "./context.js";

export interface ProjectionOptions {
  homeDir: string;
  library: string | null;
  projectDir: string | null;
  manifestPath: string | null;
  global: boolean;
  json: boolean;
  adoptConflicts: boolean;
}

/** Raw commander options for plan/apply before scope validation. */
export interface ProjectionRawOptions {
  project?: string;
  global?: boolean;
  manifest?: string;
  adoptConflicts?: boolean;
  home?: string;
  library?: string;
  json?: boolean;
}

/** Add the shared plan/apply options to a command builder. */
export function addProjectionOptions(command: Command): Command {
  return command
    .option(
      "--project <path>",
      "Project directory (mutually exclusive with --global)",
    )
    .option("--global", "Use global host roots instead of a project")
    .option(
      "--manifest <path>",
      "Manifest file (default <project>/.skill-manager.json)",
    )
    .option(
      "--adopt-conflicts",
      "Adopt occupied targets as Fork revisions, then re-plan",
    )
    .option("--home <path>", "Home directory (default ~)")
    .option(
      "--library <path>",
      "Library directory (default <home>/.agents/skills)",
    )
    .option("--json", "Machine-readable output");
}

/** Validate scope selection and normalize raw options for plan/apply. */
export function toProjectionOptions(
  raw: ProjectionRawOptions,
  command: string,
): ProjectionOptions {
  const projectDir = raw.project ?? null;
  const global = raw.global ?? false;
  if (global && projectDir !== null) {
    throw new UsageError(
      `${command}: --global and --project are mutually exclusive`,
    );
  }
  if (!global && projectDir === null) {
    throw new UsageError(`${command} requires --project <path> or --global`);
  }
  return {
    homeDir: raw.home ?? homedir(),
    library: raw.library ?? null,
    projectDir,
    manifestPath: raw.manifest ?? null,
    global,
    json: raw.json ?? false,
    adoptConflicts: raw.adoptConflicts ?? false,
  };
}

export interface BuiltProjection {
  plan: PlacementPlan;
  paths: StatePaths;
  manifest: PrismManifest;
  manifestPath: string;
  library: string;
  notes: string[];
}

export async function buildPlanForProjection(
  options: ProjectionOptions,
): Promise<BuiltProjection> {
  const paths = getPaths();
  const library = options.library ?? join(options.homeDir, ".agents", "skills");
  const scope = options.global ? "global" : "project";
  const manifestPath =
    options.manifestPath ??
    (scope === "project" && options.projectDir !== null
      ? join(options.projectDir, ".skill-manager.json")
      : join(paths.dataDir, "manifest.json"));
  let manifestText: string;
  try {
    manifestText = await readFile(manifestPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `no manifest found at ${manifestPath} — create one there or pass --manifest <path>`,
        { cause: err },
      );
    }
    throw err;
  }
  const manifest = parseManifest(manifestText);
  const libraryEntries = await scanLibrary(library);

  const makePlan = async (): Promise<PlacementPlan> =>
    buildPlacementPlan({
      manifest,
      libraryEntries,
      libraryDir: library,
      homeDir: options.homeDir,
      ...(scope === "project" && options.projectDir !== null
        ? { projectDir: options.projectDir }
        : {}),
      scope,
      paths,
    });

  let plan = await makePlan();
  const notes: string[] = [];

  if (options.adoptConflicts && plan.blocked) {
    let adopted = false;
    for (const item of plan.items) {
      if (item.action !== "conflict" || item.existing === "absent") {
        continue;
      }
      if (item.existing === "broken-link") {
        notes.push(
          `cannot adopt ${item.name}: target is a broken link; ` +
            "remove it manually, then re-plan",
        );
        continue;
      }
      const fork = await adoptUnmanagedAsFork({
        sourcePath: item.targetPath,
        name: item.name,
        baseHash: item.revisionHash,
        paths,
      });
      const entry = manifest.entries.find(
        (e) => e.name === item.name && e.host === item.host,
      );
      if (entry !== undefined) {
        entry.revisionHash = fork.revisionHash;
        if (fork.forkOf !== undefined) entry.forkOf = fork.forkOf;
      }
      notes.push(
        `adopted ${item.name} (${item.host}) as Fork revision ` +
          `${fork.revisionHash.slice(0, 12)}; snapshot at ${fork.snapshotDir}`,
      );
      adopted = true;
    }
    if (adopted) {
      await mkdir(dirname(manifestPath), { recursive: true });
      await writeFile(manifestPath, serializeManifest(manifest));
      plan = await makePlan();
    }
  }

  return { plan, paths, manifest, manifestPath, library, notes };
}
