import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appendJournalEntry } from "./journal.js";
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
 * Ownerless/corrupt lock directories are treated as active while fresh so a
 * live writer that has not yet written owner.json is never disturbed. Once a
 * lock directory with no valid owner is older than this grace period it is
 * safely treated as debris from a crashed writer and reclaimed (SM-001).
 */
export const LOCK_OWNERLESS_GRACE_MS = 5 * 60 * 1000;

/** A reclaim marker older than this is treated as debris from a crash. */
const RECLAIM_MARKER_GRACE_MS = 60 * 1000;

interface OwnerRecord {
  pid: number;
  startedAt?: string;
  token?: string;
}

/**
 * Reads the owner record only when it is structurally valid: a JSON object
 * naming an integer pid > 0. Missing, unreadable, malformed, or invalid-pid
 * owner files return null (never classified as stale by pid alone — SM-004).
 */
async function readOwnerRecord(lockDir: string): Promise<OwnerRecord | null> {
  let raw: string;
  try {
    raw = await readFile(join(lockDir, "owner.json"), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const pid = record["pid"];
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  const startedAt =
    typeof record["startedAt"] === "string" ? record["startedAt"] : undefined;
  const token =
    typeof record["token"] === "string" ? record["token"] : undefined;
  return {
    pid,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(token !== undefined ? { token } : {}),
  };
}

async function pathAgeMs(path: string): Promise<number | null> {
  const info = await stat(path).catch(() => null);
  if (info === null) return null;
  return Date.now() - info.mtimeMs;
}

/**
 * A lock is stale when its owner record names a dead pid, or when no valid
 * owner record exists and the lock directory is older than the ownerless
 * grace period.
 */
async function lockIsStale(lockDir: string): Promise<boolean> {
  const owner = await readOwnerRecord(lockDir);
  if (owner !== null) return !isProcessAlive(owner.pid);
  const age = await pathAgeMs(lockDir);
  return age !== null && age > LOCK_OWNERLESS_GRACE_MS;
}

async function reclaimMarkerIsStale(reclaimDir: string): Promise<boolean> {
  const owner = await readOwnerRecord(reclaimDir);
  if (owner !== null) return !isProcessAlive(owner.pid);
  const age = await pathAgeMs(reclaimDir);
  return age !== null && age > RECLAIM_MARKER_GRACE_MS;
}

/** Best-effort refusal record (SM-007); never masks the refusal itself. */
async function journalLockRefusal(
  paths: StatePaths,
  name: string,
  lockDir: string,
): Promise<void> {
  try {
    await appendJournalEntry(paths, {
      type: "lock-refused",
      name,
      lockPath: lockDir,
      reason: "in-progress",
    });
  } catch {
    // The thrown refusal is the operator-facing record.
  }
}

async function refusalError(
  paths: StatePaths,
  name: string,
  lockDir: string,
  cause: unknown,
  owner: OwnerRecord | null,
): Promise<Error> {
  await journalLockRefusal(paths, name, lockDir);
  const ownerDetail =
    owner === null
      ? ""
      : ` (owner pid ${String(owner.pid)}${owner.startedAt !== undefined ? `, started ${owner.startedAt}` : ""})`;
  return new Error(
    `another guarded operation for "${name}" is already in progress (lock: ${lockDir}${ownerDetail}); refusing to run concurrently`,
    { cause },
  );
}

/**
 * Per-skill writer lock shared by guarded update, install, and delegated
 * import. An atomically-created lock directory under the data dir ensures
 * two mutating operations for the same skill name do not interleave. A lock
 * left behind by a crashed process (dead owner pid, or an ownerless/corrupt
 * lock older than the grace period) is reclaimed so it cannot trap future
 * operations for that skill.
 *
 * Reclamation is serialized through an atomically-created `.reclaim` marker
 * directory so two contenders cannot both remove/recreate the lock (SM-003).
 * The historical `.update-` directory prefix is retained for compatibility
 * with existing lock directories and tests even though install and update
 * share this namespace (SM-002).
 */
export async function acquireSkillLock(
  paths: StatePaths,
  name: string,
): Promise<() => Promise<void>> {
  await mkdir(paths.dataDir, { recursive: true });
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
  const reclaimDir = `${lockDir}.reclaim`;

  let reclaimed = false;
  for (;;) {
    try {
      await mkdir(lockDir);
      break;
    } catch (error) {
      if (!isEexist(error)) throw error;
      const owner = await readOwnerRecord(lockDir);
      if (reclaimed || !(await lockIsStale(lockDir))) {
        throw await refusalError(paths, name, lockDir, error, owner);
      }

      let haveMarker = false;
      try {
        await mkdir(reclaimDir);
        haveMarker = true;
      } catch (markerError) {
        if (!isEexist(markerError)) throw markerError;
        if (await reclaimMarkerIsStale(reclaimDir)) {
          await rm(reclaimDir, { recursive: true, force: true });
          try {
            await mkdir(reclaimDir);
            haveMarker = true;
          } catch (retryError) {
            if (!isEexist(retryError)) throw retryError;
          }
        }
      }
      if (!haveMarker) {
        throw await refusalError(paths, name, lockDir, error, owner);
      }
      try {
        // Re-check under the marker: a racer may have replaced the stale
        // lock with a fresh live owner while we waited for the marker.
        if (await lockIsStale(lockDir)) {
          await rm(lockDir, { recursive: true, force: true });
          reclaimed = true;
        }
      } finally {
        await rm(reclaimDir, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
      if (reclaimed) continue;
      throw await refusalError(paths, name, lockDir, error, owner);
    }
  }

  const startedAt = new Date().toISOString();
  const token = `${String(process.pid)}-${startedAt}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name,
        startedAt,
        token,
      }),
    );
  } catch (error) {
    // Fail loudly rather than leaving an ownerless lock behind (SM-001).
    await rm(lockDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  return async () => {
    try {
      const owner = await readOwnerRecord(lockDir);
      if (owner === null || owner.token !== token) return;
      await rm(lockDir, { recursive: true, force: true });
    } catch {
      // Release must not mask the operation's own error in finally (SM-005).
    }
  };
}
