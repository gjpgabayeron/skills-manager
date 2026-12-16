import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { StatePaths } from "./paths.js";

/**
 * Per-skill writer lock shared by guarded update, install, and delegated
 * import. An atomically-created lock directory under the data dir ensures
 * two mutating operations for the same skill name do not interleave.
 */
export async function acquireSkillLock(
  paths: StatePaths,
  name: string,
): Promise<() => Promise<void>> {
  await mkdir(paths.dataDir, { recursive: true });
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
  try {
    await mkdir(lockDir);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "EEXIST"
    ) {
      throw new Error(
        `another guarded operation for "${name}" is already in progress (lock: ${lockDir}); refusing to run concurrently`,
        { cause: error },
      );
    }
    throw error;
  }
  await writeFile(
    join(lockDir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      name,
      startedAt: new Date().toISOString(),
    }),
  ).catch(() => undefined);
  return async () => {
    await rm(lockDir, { recursive: true, force: true });
  };
}
