import { cp, lstat, mkdir, rm, symlink, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { hashTree } from "./hash.js";
import type { PlacementPlanItem } from "./plan.js";

/**
 * Placement execution (T014, FR-014): linked placements try a directory
 * symlink first, then a Windows junction, then a labelled copy fallback;
 * copy placements are deliberate vendoring. Every creation is verified by
 * content hash before it is reported.
 */

export type LinkKind = "symlink" | "junction" | "copy-fallback" | "copy";

export interface CreatePlacementResult {
  linkKind: LinkKind;
  targetPath: string;
}

export interface RemovePlacementResult {
  removed: boolean;
  /** How the path was removed: link itself (target untouched) or real dir. */
  via: "unlink" | "rm";
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: unknown }).code as string | undefined;
}

async function copyInto(sourcePath: string, targetPath: string): Promise<void> {
  await cp(sourcePath, targetPath, { recursive: true, dereference: false });
}

async function verifyPlacement(
  targetPath: string,
  revisionHash: string,
): Promise<void> {
  const { hash } = await hashTree(targetPath);
  if (hash !== revisionHash) {
    throw new Error(
      `placement verification failed at ${targetPath}: ` +
        `expected ${revisionHash.slice(0, 12)}…, got ${hash.slice(0, 12)}…`,
    );
  }
}

export async function createPlacement(
  item: Pick<
    PlacementPlanItem,
    "mode" | "sourcePath" | "targetPath" | "revisionHash"
  >,
): Promise<CreatePlacementResult> {
  if (item.sourcePath === null) {
    throw new Error(`no source revision available for ${item.targetPath}`);
  }
  const sourcePath = item.sourcePath;
  await mkdir(dirname(item.targetPath), { recursive: true });
  // Defense in depth (SM-003): never create over an occupied target —
  // copy mode would silently merge into a directory that arrived after
  // planning, violating the no-silent-overwrite rule (FR-023).
  const occupies = await lstat(item.targetPath).catch(() => null);
  if (occupies !== null) {
    throw new Error(`placement target already exists: ${item.targetPath}`);
  }

  let linkKind: LinkKind;
  if (item.mode === "copy") {
    await copyInto(sourcePath, item.targetPath);
    linkKind = "copy";
  } else {
    linkKind = "copy-fallback";
    try {
      await symlink(sourcePath, item.targetPath, "dir");
      linkKind = "symlink";
    } catch (linkError) {
      if (process.platform === "win32") {
        try {
          await symlink(sourcePath, item.targetPath, "junction");
          linkKind = "junction";
        } catch {
          await copyInto(sourcePath, item.targetPath);
        }
      } else {
        throw new Error(
          `failed to create linked placement at ${item.targetPath}: ` +
            `${linkError instanceof Error ? linkError.message : String(linkError)}`,
          { cause: linkError },
        );
      }
    }
  }

  await verifyPlacement(item.targetPath, item.revisionHash);
  return { linkKind, targetPath: item.targetPath };
}

/**
 * Remove one placement path. Links are unlinked themselves — removal never
 * recurses through a link into its target. Real directories (copies) are
 * removed recursively. Missing paths report `removed: false`.
 */
export async function removePlacement(
  targetPath: string,
): Promise<RemovePlacementResult> {
  let info;
  try {
    info = await lstat(targetPath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { removed: false, via: "unlink" };
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    try {
      await unlink(targetPath);
    } catch {
      // A junction may need rmdir semantics; rm without recursive removes
      // the link itself, never its target's contents.
      await rm(targetPath, { force: true });
    }
    return { removed: true, via: "unlink" };
  }
  if (info.isDirectory()) {
    await rm(targetPath, { recursive: true, force: true });
    return { removed: true, via: "rm" };
  }
  await unlink(targetPath);
  return { removed: true, via: "unlink" };
}
