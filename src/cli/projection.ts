/**
 * Projection planning shared by the `plan` and `apply` commands: option
 * normalization (project/global scope selection) and the plan builder,
 * including `--adopt-conflicts` Fork adoption and manifest rewrite.
 *
 * Without `--adopt-conflicts` this module is read-only. With it, adoption
 * creates Fork snapshots, appends `fork-adopt` journal entries, and rewrites
 * the manifest; `apply` additionally refuses to commit those changes unless
 * the re-planned result is unblocked (SM-004).
 */

import type { Command } from "commander";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

import { adoptUnmanagedAsFork, type ForkAdoptResult } from "../core/forks.js";
import {
  parseManifest,
  serializeManifest,
  type PrismManifest,
} from "../core/manifest.js";
import {
  buildPlacementPlan,
  type PlacementPlan,
  type PlacementPlanItem,
} from "../core/plan.js";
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

export interface ProjectionBuildOptions {
  /**
   * When true, adoption is committed only if the post-adoption re-plan is
   * unblocked; otherwise no manifest, snapshot, or journal state is changed.
   */
  requireUnblockedAdoption?: boolean;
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
      "Adopt occupied directory/link targets as Fork revisions (writes snapshots and journal entries, rewrites the manifest), then re-plan",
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reason an occupied conflict target cannot be adopted as a Fork, or null
 * when it is adoptable (directory or link to a directory).
 */
function nonAdoptableReason(item: PlacementPlanItem): string | null {
  if (item.existing === "dir") return null;
  if (item.existing === "link") {
    return item.existingHash === undefined
      ? "target link does not resolve to a directory"
      : null;
  }
  if (item.existing === "broken-link") return "target is a broken link";
  if (item.existing === "file") {
    return "target is occupied by a file (not a directory)";
  }
  if (item.existing === "other") {
    return "target is occupied by a non-directory entry";
  }
  return "target is absent";
}

function skippedConflictNote(item: PlacementPlanItem): string {
  if (item.existing === "absent") {
    return (
      `cannot adopt ${item.name}: target is absent and revision ` +
      `${item.revisionHash.slice(0, 12)}… was not found`
    );
  }
  const reason = nonAdoptableReason(item) ?? "target cannot be adopted";
  return `cannot adopt ${item.name}: ${reason}; remove it manually, then re-plan`;
}

/**
 * Align CLI conflict guidance with the adoption capability (SM-010): core
 * plan guidance suggests adopting every occupied conflict, but broken links
 * and non-directory targets must be resolved manually.
 */
function alignConflictGuidance(plan: PlacementPlan): PlacementPlan {
  let changed = false;
  const items = plan.items.map((item) => {
    if (item.action !== "conflict" || item.existing === "absent") return item;
    const reason = nonAdoptableReason(item);
    if (reason === null) return item;
    changed = true;
    return {
      ...item,
      reason: `${reason}; remove it manually, then re-plan`,
    };
  });
  return changed ? { ...plan, items } : plan;
}

async function targetIsDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await stat(targetPath)).isDirectory();
  } catch {
    return false;
  }
}

async function listSnapshotDirs(paths: StatePaths): Promise<Set<string>> {
  try {
    return new Set(await readdir(paths.snapshotsDir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
}

async function readJournalBaseline(paths: StatePaths): Promise<string | null> {
  try {
    return await readFile(paths.journalPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function restoreJournalBaseline(
  paths: StatePaths,
  baseline: string | null,
): Promise<void> {
  if (baseline === null) {
    await rm(paths.journalPath, { force: true });
    return;
  }
  await writeFile(paths.journalPath, baseline, "utf8");
}

/** Remove newly created snapshots and restore the journal on whole-run abort. */
async function rollbackAdoptions(
  paths: StatePaths,
  journalBaseline: string | null,
  createdSnapshotNames: string[],
): Promise<void> {
  for (const name of new Set(createdSnapshotNames)) {
    await rm(join(paths.snapshotsDir, name), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
  try {
    await restoreJournalBaseline(paths, journalBaseline);
  } catch {
    // Best-effort compensation; preserve the original failure.
  }
}

/**
 * Persist the rewritten manifest atomically (staged temp file + rename) and
 * reject a stale read so a concurrent edit is not silently overwritten
 * (SM-005).
 */
async function writeManifestAtomically(
  manifestPath: string,
  expectedText: string,
  manifest: PrismManifest,
): Promise<void> {
  const serialized = serializeManifest(manifest);
  let currentText: string;
  try {
    currentText = await readFile(manifestPath, "utf8");
  } catch (error) {
    throw new Error(
      `manifest at ${manifestPath} could not be re-read before rewrite: ` +
        errorMessage(error),
      { cause: error },
    );
  }
  if (currentText !== expectedText) {
    throw new Error(
      `manifest at ${manifestPath} changed on disk since it was read; ` +
        "re-run the command",
    );
  }
  const dir = dirname(manifestPath);
  await mkdir(dir, { recursive: true });
  const tempPath = join(
    dir,
    `.${basename(manifestPath)}.${String(process.pid)}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(tempPath, serialized, "utf8");
    await rename(tempPath, manifestPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function buildPlanForProjection(
  options: ProjectionOptions,
  buildOptions: ProjectionBuildOptions = {},
): Promise<BuiltProjection> {
  const requireUnblocked = buildOptions.requireUnblockedAdoption ?? false;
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
  let manifest = parseManifest(manifestText);
  const libraryEntries = await scanLibrary(library);

  const makePlan = async (
    targetManifest: PrismManifest,
  ): Promise<PlacementPlan> =>
    alignConflictGuidance(
      await buildPlacementPlan({
        manifest: targetManifest,
        libraryEntries,
        libraryDir: library,
        homeDir: options.homeDir,
        ...(scope === "project" && options.projectDir !== null
          ? { projectDir: options.projectDir }
          : {}),
        scope,
        paths,
      }),
    );

  let plan = await makePlan(manifest);
  const notes: string[] = [];

  if (options.adoptConflicts && plan.blocked) {
    const conflicts = plan.items.filter((item) => item.action === "conflict");
    const candidates: PlacementPlanItem[] = [];
    const skipped: PlacementPlanItem[] = [];
    for (const item of conflicts) {
      if (nonAdoptableReason(item) === null) {
        if (await targetIsDirectory(item.targetPath)) {
          candidates.push(item);
        } else {
          skipped.push(item);
          notes.push(
            `cannot adopt ${item.name}: target is no longer a directory; ` +
              "remove it manually, then re-plan",
          );
        }
      } else {
        skipped.push(item);
        notes.push(skippedConflictNote(item));
      }
    }

    // SM-004: apply must validate before any mutation. If any conflict is
    // non-adoptable, adoption cannot unblock the plan, so leave the
    // manifest, snapshot store, and journal untouched.
    if (requireUnblocked && skipped.length > 0) {
      if (candidates.length > 0) {
        notes.push(
          "no conflicts were adopted because the remaining conflict(s) " +
            "cannot be adopted; resolve them first",
        );
      }
    } else {
      const prospectiveManifest: PrismManifest = {
        version: 1,
        entries: manifest.entries.map((entry) => ({ ...entry })),
      };
      const adoptionNotes: string[] = [];
      let adoptionFailed = false;
      const journalBaseline = await readJournalBaseline(paths);
      const createdSnapshotNames: string[] = [];

      for (const item of candidates) {
        const beforeDirs = await listSnapshotDirs(paths);
        let fork: ForkAdoptResult;
        try {
          fork = await adoptUnmanagedAsFork({
            sourcePath: item.targetPath,
            name: item.name,
            baseHash: item.revisionHash,
            paths,
          });
        } catch (error) {
          // SM-003: isolate per-item failure into a skip note and remove any
          // snapshot directory the failed adoption created.
          const afterDirs = await listSnapshotDirs(paths);
          for (const name of afterDirs) {
            if (!beforeDirs.has(name)) {
              createdSnapshotNames.push(name);
              await rm(join(paths.snapshotsDir, name), {
                recursive: true,
                force: true,
              }).catch(() => undefined);
            }
          }
          notes.push(`cannot adopt ${item.name}: ${errorMessage(error)}`);
          adoptionFailed = true;
          if (requireUnblocked) break;
          continue;
        }
        const afterDirs = await listSnapshotDirs(paths);
        for (const name of afterDirs) {
          if (!beforeDirs.has(name)) createdSnapshotNames.push(name);
        }
        const entry = prospectiveManifest.entries.find(
          (e) => e.name === item.name && e.host === item.host,
        );
        if (entry !== undefined) {
          entry.revisionHash = fork.revisionHash;
          if (fork.forkOf !== undefined) entry.forkOf = fork.forkOf;
        }
        adoptionNotes.push(
          `adopted ${item.name} (${item.host}) as Fork revision ` +
            `${fork.revisionHash.slice(0, 12)}; snapshot at ${fork.snapshotDir}`,
        );
      }

      if (requireUnblocked && adoptionFailed) {
        await rollbackAdoptions(paths, journalBaseline, createdSnapshotNames);
      } else if (adoptionNotes.length > 0) {
        // SM-004: re-plan against the prospective in-memory manifest before
        // persisting anything, so a blocked or failed re-plan cannot leave a
        // committed rewrite behind.
        let nextPlan: PlacementPlan;
        try {
          nextPlan = await makePlan(prospectiveManifest);
        } catch (error) {
          await rollbackAdoptions(paths, journalBaseline, createdSnapshotNames);
          throw error;
        }
        if (requireUnblocked && nextPlan.blocked) {
          await rollbackAdoptions(paths, journalBaseline, createdSnapshotNames);
          notes.push(
            "adoption could not unblock the plan; no conflicts were adopted",
          );
        } else {
          try {
            await writeManifestAtomically(
              manifestPath,
              manifestText,
              prospectiveManifest,
            );
          } catch (error) {
            await rollbackAdoptions(
              paths,
              journalBaseline,
              createdSnapshotNames,
            );
            throw error;
          }
          manifest = prospectiveManifest;
          plan = nextPlan;
          notes.push(...adoptionNotes);
        }
      }
    }
  }

  return { plan, paths, manifest, manifestPath, library, notes };
}
