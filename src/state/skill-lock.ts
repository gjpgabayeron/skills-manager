import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { StatePaths } from "./paths.js";

/** Whether a process with this pid currently exists (conservative on errors). */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === "EPERM";
  }
}

function isEexist(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "EEXIST"
  );
}

/**
 * A lock is stale only when its owner file is present and names a pid that no
 * longer exists. Missing/unreadable owner files are treated as active
 * (conservative): the lock must never be stolen from a writer that has not
 * finished writing owner.json yet.
 */
async function ownerIsStale(lockDir: string): Promise<boolean> {
  let raw: string;
  try {
    raw = await readFile(join(lockDir, "owner.json"), "utf8");
  } catch {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null) return false;
  const pid = (parsed as { pid?: unknown }).pid;
  if (typeof pid !== "number") return false;
  return !isProcessAlive(pid);
}

/**
 * Per-skill writer lock shared by guarded update, install, and delegated
 * import. An atomically-created lock directory under the data dir ensures
 * two mutating operations for the same skill name do not interleave. A lock
 * left behind by a crashed process (owner pid no longer alive) is reclaimed
 * so it cannot trap future operations for that skill.
 */
export async function acquireSkillLock(
  paths: StatePaths,
  name: string,
): Promise<() => Promise<void>> {
  await mkdir(paths.dataDir, { recursive: true });
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);

  let reclaimed = false;
  for (;;) {
    try {
      await mkdir(lockDir);
      break;
    } catch (error) {
      if (!isEexist(error)) throw error;
      if (!reclaimed && (await ownerIsStale(lockDir))) {
        await rm(lockDir, { recursive: true, force: true });
        reclaimed = true;
        continue;
      }
      throw new Error(
        `another guarded operation for "${name}" is already in progress (lock: ${lockDir}); refusing to run concurrently`,
        { cause: error },
      );
    }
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
