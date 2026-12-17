import { createHash } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { appendJournalEntry } from "./journal.js";
import type { StatePaths } from "./paths.js";

/**
 * Whether a process with this pid currently exists (conservative on errors).
 * PID liveness is the portable check available here: if the OS later reuses a
 * dead owner's pid for an unrelated process, the lock or marker is treated as
 * active until that process exits (R-003). Refusal errors name the lock path,
 * owner pid, and startedAt so an operator can verify and remove it manually.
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
  beforeMarkerOwnerWrite?: (reclaimDir: string) => Promise<void> | void;
  beforeReclaimRecheck?: (
    lockDir: string,
    reclaimDir: string,
  ) => Promise<void> | void;
  beforeStaleMarkerTakeover?: (reclaimDir: string) => Promise<void> | void;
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

interface DirectoryIdentity {
  dev: bigint;
  ino: bigint;
}

async function directoryIdentity(
  dir: string,
): Promise<DirectoryIdentity | null> {
  try {
    const info = await stat(dir, { bigint: true });
    return { dev: info.dev, ino: info.ino };
  } catch {
    return null;
  }
}

/**
 * Verifies the directory at the path is still the exact directory this
 * attempt created, so a stalled writer cannot publish into (or remove) a
 * successor's replacement directory (R-002).
 */
async function directoryStillMatches(
  dir: string,
  identity: DirectoryIdentity,
): Promise<boolean> {
  const current = await directoryIdentity(dir);
  return (
    current !== null &&
    current.dev === identity.dev &&
    current.ino === identity.ino
  );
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
    // Exclusive create: even if a successor replaced the directory between
    // the identity check and this write, never overwrite its owner record.
    { flag: "wx" },
  );
}

async function hasForeignOwner(dir: string, token: string): Promise<boolean> {
  const owner = await readOwnerRecord(dir);
  return owner !== null && owner.token !== token;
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
 * Renames a directory to a unique sibling path. The rename is a single atomic
 * operation on the source path so a delayed cleanup cannot touch a fresh
 * replacement created at the original path. Returns null when the source
 * vanished before the rename.
 */
async function parkPath(
  dir: string,
  token: string,
  label: string,
): Promise<string | null> {
  const suffix = createHash("sha256").update(token).digest("hex").slice(0, 16);
  const parked = `${dir}.${label}-${suffix}`;
  try {
    await rename(dir, parked);
    return parked;
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
}

/**
 * Removes a parked quarantine path best-effort. Any failure leaves debris for
 * later acquisition hygiene (R-004) rather than failing the primary action.
 */
async function removeParkedPath(parked: string): Promise<void> {
  try {
    await rm(parked, { recursive: true, force: true });
  } catch {
    // Best-effort quarantine cleanup (R-004).
  }
}

/**
 * Moves a directory aside atomically and removes it. Returns false when the
 * source vanished before the rename.
 */
async function moveAsideAndRemove(
  dir: string,
  token: string,
  label: string,
): Promise<boolean> {
  const parked = await parkPath(dir, token, label);
  if (parked === null) return false;
  await removeParkedPath(parked);
  return true;
}

/**
 * Creates the reclaim marker and writes the reclaimer's owner identity into
 * it (R-002). Returns false on contention (EEXIST); rolls the marker back if
 * the owner write fails so an ownerless marker is never left behind. The
 * directory identity is re-checked before publication so a stalled reclaimer
 * cannot overwrite or remove a successor's marker directory.
 */
async function tryCreateReclaimMarker(
  reclaimDir: string,
  name: string,
  startedAt: string,
  token: string,
  hooks: SkillLockHooks = {},
): Promise<boolean> {
  try {
    await mkdir(reclaimDir);
  } catch (error) {
    if (isEexist(error)) return false;
    throw error;
  }
  const identity = await directoryIdentity(reclaimDir);
  if (identity === null) {
    throw new Error(
      `reclaim marker directory disappeared before owner publication: ${reclaimDir}`,
    );
  }
  try {
    if (hooks.beforeMarkerOwnerWrite !== undefined) {
      await hooks.beforeMarkerOwnerWrite(reclaimDir);
    }
    if (!(await directoryStillMatches(reclaimDir, identity))) {
      throw new Error(
        `reclaim marker directory was replaced before owner publication: ${reclaimDir}`,
      );
    }
    await writeOwnerRecord(reclaimDir, name, startedAt, token);
  } catch (error) {
    const foreignOwner = await hasForeignOwner(reclaimDir, token);
    if (!foreignOwner && (await directoryStillMatches(reclaimDir, identity))) {
      await rm(reclaimDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
    if (isEexist(error) && foreignOwner) {
      throw new Error(
        `reclaim marker directory was replaced before owner publication: ${reclaimDir}`,
        { cause: error },
      );
    }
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

type StaleMarkerTakeover = "taken" | "missing" | "fresh";

/**
 * Safely takes over a reclaim marker that was observed stale. The marker is
 * renamed aside first and the parked instance is inspected before deletion:
 * if a competing reclaimer created a fresh replacement between our probe and
 * the rename, the parked fresh marker is restored and takeover fails closed
 * (R-001). The deterministic hook runs after the staleness probe and before
 * the rename so tests can exercise that interleave.
 */
async function takeOverStaleReclaimMarker(
  reclaimDir: string,
  token: string,
  hooks: SkillLockHooks = {},
): Promise<StaleMarkerTakeover> {
  if (hooks.beforeStaleMarkerTakeover !== undefined) {
    await hooks.beforeStaleMarkerTakeover(reclaimDir);
  }
  const parked = await parkPath(reclaimDir, token, "stale");
  if (parked === null) return "missing";
  if (!(await reclaimMarkerIsStale(parked))) {
    try {
      await rename(parked, reclaimDir);
    } catch {
      // A newer marker already occupies the path; leave the parked fresh
      // marker untouched and fail closed without deleting it.
    }
    return "fresh";
  }
  await removeParkedPath(parked);
  return "taken";
}

/**
 * Removes a stale orphan reclaim marker left behind by a crashed reclaimer
 * (R-002). Live markers and fresh ownerless markers are left untouched, and
 * identity-safe takeover preserves a fresh replacement marker (R-001).
 */
async function cleanupStaleReclaimMarker(
  reclaimDir: string,
  token: string,
  hooks: SkillLockHooks = {},
): Promise<void> {
  try {
    if (!(await reclaimMarkerIsStale(reclaimDir))) return;
    await takeOverStaleReclaimMarker(reclaimDir, token, hooks);
  } catch {
    // Best-effort hygiene; the lock itself is already acquired or rolled back.
  }
}

async function parkedArtifactIsStale(parked: string): Promise<boolean> {
  const owner = await readOwnerRecord(parked);
  if (owner !== null) return !isProcessAlive(owner.pid);
  const age = await pathAgeMs(parked);
  return age !== null && age > RECLAIM_MARKER_GRACE_MS;
}

/**
 * Best-effort hygiene for parked quarantine paths left by a crash between
 * rename and removal or a failed removal (R-004). Only this skill's parked
 * paths are considered, and only stale instances (dead owner or expired
 * ownerless age) are removed so a concurrently restored fresh marker is kept.
 */
async function cleanupStaleParkedArtifacts(
  dataDir: string,
  lockKey: string,
): Promise<void> {
  const entries = await readdir(dataDir, { withFileTypes: true }).catch(
    () => null,
  );
  if (entries === null) return;
  const lockBase = `.update-${lockKey}.lock`;
  const prefixes = [`${lockBase}.stale-`, `${lockBase}.reclaim.stale-`];
  for (const entry of entries) {
    if (!prefixes.some((prefix) => entry.name.startsWith(prefix))) continue;
    const parked = join(dataDir, entry.name);
    try {
      if (!(await parkedArtifactIsStale(parked))) continue;
      await removeParkedPath(parked);
    } catch {
      // Best-effort hygiene; a concurrent owner may have moved it.
    }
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
  const reuseHint =
    owner === null
      ? ""
      : "; if that owner pid was reused by another process, inspect and remove the lock directory";
  return new Error(
    `another guarded operation for "${name}" is already in progress (lock: ${lockDir}${ownerDetail}); refusing to run concurrently${reuseHint}`,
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
 * taken over after the marker grace period, and stale-marker takeover inspects
 * the parked marker before deleting it so a fresh replacement is restored and
 * never removed (R-001). Lock and marker directories re-verify their directory
 * identity before publishing `owner.json` so a paused writer cannot overwrite
 * or remove a successor's replacement directory (R-002). Parked quarantine
 * debris is swept best-effort on later acquisitions (R-004). PID-reuse is
 * conservatively treated as active; refusal errors name the lock path, owner
 * pid, and startedAt for manual recovery (R-003). The historical `.update-`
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
  await cleanupStaleParkedArtifacts(paths.dataDir, lockKey);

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
        hooks,
      );
      if (!haveMarker && (await reclaimMarkerIsStale(reclaimDir))) {
        const takeover = await takeOverStaleReclaimMarker(
          reclaimDir,
          markerToken,
          hooks,
        );
        if (takeover !== "fresh") {
          haveMarker = await tryCreateReclaimMarker(
            reclaimDir,
            name,
            markerStartedAt,
            markerToken,
            hooks,
          );
        }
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

  const lockIdentity = await directoryIdentity(lockDir);
  if (lockIdentity === null) {
    throw new Error(
      `lock directory disappeared before owner publication: ${lockDir}`,
    );
  }

  const startedAt = new Date().toISOString();
  const token = createToken(startedAt);
  try {
    if (hooks.beforeOwnerWrite !== undefined) {
      await hooks.beforeOwnerWrite(lockDir);
    }
    if (!(await directoryStillMatches(lockDir, lockIdentity))) {
      throw new Error(
        `lock directory was replaced before owner publication: ${lockDir}`,
      );
    }
    await writeOwnerRecord(lockDir, name, startedAt, token);
  } catch (error) {
    // Fail loudly rather than leaving an ownerless lock behind (SM-001), but
    // never remove a lock directory that was replaced by a successor (R-002).
    // A successor's owner record is authoritative even when the filesystem
    // reuses the directory inode after rm+mkdir (Linux).
    const foreignOwner = await hasForeignOwner(lockDir, token);
    if (!foreignOwner && (await directoryStillMatches(lockDir, lockIdentity))) {
      await rm(lockDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
    await cleanupStaleReclaimMarker(reclaimDir, token, hooks);
    if (isEexist(error) && foreignOwner) {
      throw new Error(
        `lock directory was replaced before owner publication: ${lockDir}`,
        { cause: error },
      );
    }
    throw error;
  }
  await cleanupStaleReclaimMarker(reclaimDir, token, hooks);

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
