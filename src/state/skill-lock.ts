import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appendJournalEntry } from "./journal.js";
import type { StatePaths } from "./paths.js";

/**
 * Whether a process with this pid currently exists (conservative on errors).
 * The optional probe is a test seam for the permission-denied branch.
 */
export function isProcessAlive(
  pid: number,
  probe: (targetPid: number) => unknown = (targetPid) =>
    process.kill(targetPid, 0),
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    probe(pid);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === "EPERM";
  }
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function isEexist(error: unknown): boolean {
  return hasErrorCode(error, "EEXIST");
}

function isEnoent(error: unknown): boolean {
  return hasErrorCode(error, "ENOENT");
}

/**
 * Ownerless/corrupt lock directories are treated as active while fresh so a
 * live writer that has not yet written owner.json is never disturbed. Once a
 * lock directory with no valid owner is older than this grace period it is
 * safely treated as debris from a crashed writer and reclaimed (SM-001).
 */
export const LOCK_OWNERLESS_GRACE_MS = 5 * 60 * 1000;

/**
 * A reclaim marker with no valid owner record older than this is treated as
 * debris from a crash. Markers created by this module also carry an owner
 * record, so a stalled live reclaimer is not taken over while its pid lives.
 */
export const RECLAIM_MARKER_GRACE_MS = 60 * 1000;

interface OwnerRecord {
  pid: number;
  startedAt?: string;
  token?: string;
}

/**
 * Optional deterministic seams used by tests to interleave filesystem changes
 * at critical points. Production callers omit them.
 */
export interface SkillLockHooks {
  beforeOwnerWrite?: (lockDir: string) => Promise<void> | void;
  beforeReclaimRecheck?: (
    lockDir: string,
    reclaimDir: string,
  ) => Promise<void> | void;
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

function createToken(timestamp: string): string {
  return `${String(process.pid)}-${timestamp}-${Math.random().toString(36).slice(2, 10)}`;
}

async function writeOwnerRecord(
  dir: string,
  name: string,
  startedAt: string,
  token: string,
): Promise<void> {
  await writeFile(
    join(dir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      name,
      startedAt,
      token,
    }),
  );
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

async function markerOwnerMatches(
  reclaimDir: string,
  token: string,
): Promise<boolean> {
  const owner = await readOwnerRecord(reclaimDir);
  return owner !== null && owner.token === token;
}

/**
 * Moves a directory to a unique sibling path and removes it. Renaming first
 * makes removal of a stale lock/marker a single atomic operation on the
 * claimed path so a delayed cleanup cannot delete a fresh replacement at the
 * original path. Returns false when the source vanished.
 */
async function moveAsideAndRemove(
  dir: string,
  token: string,
  label: string,
): Promise<boolean> {
  const suffix = createHash("sha256").update(token).digest("hex").slice(0, 16);
  const parked = `${dir}.${label}-${suffix}`;
  try {
    await rename(dir, parked);
  } catch (error) {
    if (isEnoent(error)) return false;
    throw error;
  }
  await rm(parked, { recursive: true, force: true });
  return true;
}

/**
 * Creates the reclaim marker and writes the reclaimer's owner identity into
 * it (R-002). Returns false on contention (EEXIST); rolls the marker back if
 * the owner write fails so an ownerless marker is never left behind.
 */
async function tryCreateReclaimMarker(
  reclaimDir: string,
  name: string,
  startedAt: string,
  token: string,
): Promise<boolean> {
  try {
    await mkdir(reclaimDir);
  } catch (error) {
    if (isEexist(error)) return false;
    throw error;
  }
  try {
    await writeOwnerRecord(reclaimDir, name, startedAt, token);
  } catch (error) {
    await rm(reclaimDir, { recursive: true, force: true }).catch(
      () => undefined,
    );
    throw error;
  }
  return true;
}

async function removeMarkerIfOwned(
  reclaimDir: string,
  token: string,
): Promise<void> {
  try {
    if (await markerOwnerMatches(reclaimDir, token)) {
      await rm(reclaimDir, { recursive: true, force: true });
    }
  } catch {
    // Marker cleanup is best-effort and must not mask the operation result.
  }
}

/**
 * Removes a stale orphan reclaim marker left behind by a crashed reclaimer
 * (R-002). Live markers and fresh ownerless markers are left untouched.
 */
async function cleanupStaleReclaimMarker(
  reclaimDir: string,
  token: string,
): Promise<void> {
  try {
    if (!(await reclaimMarkerIsStale(reclaimDir))) return;
    await moveAsideAndRemove(reclaimDir, token, "stale");
  } catch {
    // Best-effort hygiene; the lock itself is already acquired or rolled back.
  }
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
 * The marker carries its own owner record (pid/token), its token is verified
 * before disturbing the lock or removing the marker, and stale reclamation
 * moves the lock aside atomically. A stalled live reclaimer is therefore not
 * taken over after the marker grace period (R-001). The historical `.update-`
 * directory prefix is retained for compatibility with existing lock
 * directories and tests even though install and update share this namespace
 * (SM-002).
 */
export async function acquireSkillLock(
  paths: StatePaths,
  name: string,
  hooks: SkillLockHooks = {},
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

      const markerStartedAt = new Date().toISOString();
      const markerToken = createToken(markerStartedAt);
      let haveMarker = await tryCreateReclaimMarker(
        reclaimDir,
        name,
        markerStartedAt,
        markerToken,
      );
      if (!haveMarker && (await reclaimMarkerIsStale(reclaimDir))) {
        await moveAsideAndRemove(reclaimDir, markerToken, "stale");
        haveMarker = await tryCreateReclaimMarker(
          reclaimDir,
          name,
          markerStartedAt,
          markerToken,
        );
      }
      if (!haveMarker) {
        throw await refusalError(paths, name, lockDir, error, owner);
      }
      try {
        if (hooks.beforeReclaimRecheck !== undefined) {
          await hooks.beforeReclaimRecheck(lockDir, reclaimDir);
        }
        // Re-check under the marker: a racer may have replaced the stale
        // lock with a fresh live owner while we waited for the marker.
        if (await lockIsStale(lockDir)) {
          // Fail closed if the marker is no longer ours before removing the
          // stale lock; a delayed reclaimer must not delete a newer lock.
          if (await markerOwnerMatches(reclaimDir, markerToken)) {
            await moveAsideAndRemove(lockDir, markerToken, "stale");
            reclaimed = true;
          }
        }
      } finally {
        await removeMarkerIfOwned(reclaimDir, markerToken);
      }
      if (reclaimed) continue;
      throw await refusalError(paths, name, lockDir, error, owner);
    }
  }

  const startedAt = new Date().toISOString();
  const token = createToken(startedAt);
  try {
    if (hooks.beforeOwnerWrite !== undefined) {
      await hooks.beforeOwnerWrite(lockDir);
    }
    await writeOwnerRecord(lockDir, name, startedAt, token);
  } catch (error) {
    // Fail loudly rather than leaving an ownerless lock behind (SM-001).
    await rm(lockDir, { recursive: true, force: true }).catch(() => undefined);
    await cleanupStaleReclaimMarker(reclaimDir, token);
    throw error;
  }
  await cleanupStaleReclaimMarker(reclaimDir, token);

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
