import { cp, mkdir, stat } from "node:fs/promises";
import { relative, sep } from "node:path";
import { appendJournalEntry } from "../state/journal.js";
import {
  ensureDataLayout,
  snapshotDirForHash,
  type StatePaths,
} from "../state/paths.js";
import { hashTree, isVolatileDirName, isVolatileFileName } from "./hash.js";

/**
 * Adopt-as-Fork (T016, FR-013): snapshot an Unmanaged placement's current
 * content into the snapshot store as a new Skill Revision, so a revised
 * plan can proceed against it without ever modifying the original in place.
 * The snapshot is content-addressed, so adoption is idempotent — adopting
 * the same content twice yields the same revision.
 */

export interface ForkAdoptResult {
  name: string;
  revisionHash: string;
  /** The manifest revision this fork diverged from, when it differs. */
  forkOf?: string;
  snapshotDir: string;
}

export interface AdoptUnmanagedAsForkInput {
  /** Directory (or link to one) holding the unmanaged content. */
  sourcePath: string;
  name: string;
  /** Revision the manifest wanted; recorded as forkOf when content differs. */
  baseHash?: string;
  paths: StatePaths;
}

function isVolatileRelative(rel: string): boolean {
  const segments = rel.split(sep);
  for (const [index, segment] of segments.entries()) {
    const isLast = index === segments.length - 1;
    if (!isLast && isVolatileDirName(segment)) {
      return true;
    }
    if (isLast && (isVolatileDirName(segment) || isVolatileFileName(segment))) {
      return true;
    }
  }
  return false;
}

export async function adoptUnmanagedAsFork(
  input: AdoptUnmanagedAsForkInput,
): Promise<ForkAdoptResult> {
  const sourceStat = await stat(input.sourcePath).catch((error: unknown) => {
    throw new Error(
      `cannot adopt ${input.sourcePath}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  });
  if (!sourceStat.isDirectory()) {
    throw new Error(`cannot adopt ${input.sourcePath}: not a directory`);
  }

  const { hash } = await hashTree(input.sourcePath);
  const snapshotDir = snapshotDirForHash(input.paths, hash);

  const alreadySnapshot = await stat(snapshotDir).then(
    (destStat) => destStat.isDirectory(),
    () => false,
  );
  if (!alreadySnapshot) {
    await ensureDataLayout(input.paths);
    await mkdir(snapshotDir, { recursive: true });
    const sourceRoot = input.sourcePath;
    await cp(sourceRoot, snapshotDir, {
      recursive: true,
      dereference: true,
      filter: (src) => {
        const rel = relative(sourceRoot, src);
        if (rel === "") {
          return true;
        }
        return !isVolatileRelative(rel);
      },
    });
    const verify = await hashTree(snapshotDir);
    if (verify.hash !== hash) {
      throw new Error(
        `fork snapshot verification failed for ${input.name} at ${snapshotDir}`,
      );
    }
    // SM-006: adoption is a state-changing operation; journal it like
    // every other mutation (only on a newly created snapshot).
    await appendJournalEntry(input.paths, {
      type: "fork-adopt",
      name: input.name,
      hash,
      ...(input.baseHash !== undefined && input.baseHash !== hash
        ? { forkOf: input.baseHash }
        : {}),
      snapshotDir,
      sourcePath: input.sourcePath,
    });
  }

  const diverged = input.baseHash !== undefined && input.baseHash !== hash;
  return {
    name: input.name,
    revisionHash: hash,
    ...(diverged ? { forkOf: input.baseHash } : {}),
    snapshotDir,
  };
}
