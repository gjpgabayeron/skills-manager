import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readJournalEntries } from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";
import {
  acquireSkillLock,
  isProcessAlive,
  LOCK_OWNERLESS_GRACE_MS,
  RECLAIM_MARKER_GRACE_MS,
} from "../../src/state/skill-lock.js";
import { cleanupStaleStaging } from "../../src/sources/install.js";

function lockDirFor(dataDir: string, name: string): string {
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  return join(dataDir, `.update-${lockKey}.lock`);
}

function reclaimDirFor(dataDir: string, name: string): string {
  return `${lockDirFor(dataDir, name)}.reclaim`;
}

function deadProcessPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  assert.equal(typeof child.pid, "number");
  return child.pid;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

test("isProcessAlive distinguishes live, dead, and malformed pids", () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(deadProcessPid()), false);
  assert.equal(isProcessAlive(0), false);
  assert.equal(isProcessAlive(-1), false);
  assert.equal(isProcessAlive(1.5), false);
});

test("isProcessAlive treats EPERM as alive and ESRCH as dead", () => {
  assert.equal(
    isProcessAlive(process.pid, () => {
      throw Object.assign(new Error("operation not permitted"), {
        code: "EPERM",
      });
    }),
    true,
  );
  assert.equal(
    isProcessAlive(process.pid, () => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    }),
    false,
  );
});

test("acquire creates the lock with an owner and release is idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const release = await acquireSkillLock(paths, "alpha");
    const owner = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { pid: number; name: string; token: string };
    assert.equal(owner.pid, process.pid);
    assert.equal(owner.name, "alpha");
    assert.equal(typeof owner.token, "string");

    await assert.rejects(
      acquireSkillLock(paths, "alpha"),
      /already in progress/,
    );
    const journal = await readJournalEntries(paths);
    const refusals = journal.filter((e) => e["type"] === "lock-refused");
    assert.equal(refusals.length, 1);
    assert.equal(refusals[0]?.["name"], "alpha");

    await release();
    await assert.rejects(readFile(join(lockDir, "owner.json"), "utf8"));
    await release();
    const again = await acquireSkillLock(paths, "alpha");
    await again();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fresh ownerless or corrupt-owner locks stay active (conservative)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-active-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    await assert.rejects(
      acquireSkillLock(paths, "alpha"),
      /already in progress/,
    );

    for (const ownerText of [
      "{not json",
      "[]",
      JSON.stringify({ pid: 0 }),
      JSON.stringify({ pid: -1 }),
      JSON.stringify({ pid: 1.5 }),
      JSON.stringify({ pid: "123" }),
    ]) {
      await writeFile(join(lockDir, "owner.json"), ownerText);
      await assert.rejects(
        acquireSkillLock(paths, "alpha"),
        /already in progress/,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("dead-pid locks and expired ownerless locks are reclaimed", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-reclaim-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    const release = await acquireSkillLock(paths, "alpha");
    await release();

    await mkdir(lockDir, { recursive: true });
    const old = new Date(Date.now() - 2 * LOCK_OWNERLESS_GRACE_MS);
    await utimes(lockDir, old, old);
    const releaseExpired = await acquireSkillLock(paths, "alpha");
    const owner = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { pid: number };
    assert.equal(owner.pid, process.pid);
    await releaseExpired();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fresh reclaim markers block stale reclamation and stay in place", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-marker-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const staleOwner = JSON.stringify({ pid: deadProcessPid(), name: "alpha" });
    await writeFile(join(lockDir, "owner.json"), staleOwner);
    await mkdir(reclaimDir);

    // A fresh ownerless marker is conservatively active.
    await assert.rejects(
      acquireSkillLock(paths, "alpha"),
      /already in progress/,
    );
    assert.equal(await exists(reclaimDir), true);

    // A fresh marker with a live owner is also active.
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({ pid: process.pid, name: "alpha", token: "holder" }),
    );
    await assert.rejects(
      acquireSkillLock(paths, "alpha"),
      /already in progress/,
    );
    assert.equal(await exists(reclaimDir), true);
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a stalled live reclaim-marker owner is not taken over after marker grace", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-stalled-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const deadPid = deadProcessPid();
    const staleOwner = JSON.stringify({ pid: deadPid, name: "alpha" });
    await writeFile(join(lockDir, "owner.json"), staleOwner);
    await mkdir(reclaimDir);
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name: "alpha",
        token: "stalled-reclaimer",
      }),
    );
    const old = new Date(Date.now() - 2 * RECLAIM_MARKER_GRACE_MS);
    await utimes(reclaimDir, old, old);

    await assert.rejects(
      acquireSkillLock(paths, "alpha"),
      /already in progress/,
    );
    assert.equal(await exists(reclaimDir), true);
    const markerOwner = JSON.parse(
      await readFile(join(reclaimDir, "owner.json"), "utf8"),
    ) as { token: string };
    assert.equal(markerOwner.token, "stalled-reclaimer");
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale reclaim markers with dead owners or expired age are taken over", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-takeover-"));
  try {
    for (const variant of ["dead-owner", "expired-ownerless"] as const) {
      const paths = getStatePaths(join(root, variant));
      const lockDir = lockDirFor(paths.dataDir, "alpha");
      const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
      await mkdir(lockDir, { recursive: true });
      await writeFile(
        join(lockDir, "owner.json"),
        JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
      );
      await mkdir(reclaimDir);
      if (variant === "dead-owner") {
        await writeFile(
          join(reclaimDir, "owner.json"),
          JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
        );
      } else {
        const old = new Date(Date.now() - 2 * RECLAIM_MARKER_GRACE_MS);
        await utimes(reclaimDir, old, old);
      }

      const release = await acquireSkillLock(paths, "alpha");
      assert.equal(await exists(reclaimDir), false);
      const owner = JSON.parse(
        await readFile(join(lockDir, "owner.json"), "utf8"),
      ) as { pid: number };
      assert.equal(owner.pid, process.pid);
      await release();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("re-check under the reclaim marker refuses when a fresh lock appears", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-recheck-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    let markerOwnerSeen = false;
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeReclaimRecheck: async (lockedDir, markerDir) => {
          const markerOwner = JSON.parse(
            await readFile(join(markerDir, "owner.json"), "utf8"),
          ) as { pid: number; token?: string };
          assert.equal(markerOwner.pid, process.pid);
          assert.equal(typeof markerOwner.token, "string");
          markerOwnerSeen = true;
          await rm(lockedDir, { recursive: true, force: true });
          await mkdir(lockedDir);
          await writeFile(
            join(lockedDir, "owner.json"),
            JSON.stringify({
              pid: process.pid,
              name: "alpha",
              token: "replacement",
            }),
          );
        },
      }),
      /already in progress/,
    );
    assert.equal(markerOwnerSeen, true);
    assert.equal(await exists(reclaimDir), false);
    const owner = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { token: string };
    assert.equal(owner.token, "replacement");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reclaimer fails closed if reclaim marker ownership changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-owner-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const deadPid = deadProcessPid();
    const staleOwner = JSON.stringify({ pid: deadPid, name: "alpha" });
    await writeFile(join(lockDir, "owner.json"), staleOwner);
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeReclaimRecheck: async (_lockedDir, markerDir) => {
          await writeFile(
            join(markerDir, "owner.json"),
            JSON.stringify({
              pid: process.pid,
              name: "alpha",
              token: "someone-else",
            }),
          );
        },
      }),
      /already in progress/,
    );
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleOwner,
    );
    assert.equal(await exists(join(reclaimDir, "owner.json")), true);
    const markerOwner = JSON.parse(
      await readFile(join(reclaimDir, "owner.json"), "utf8"),
    ) as { token: string };
    assert.equal(markerOwner.token, "someone-else");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("owner-write failure rolls back the lock and removes stale orphan marker", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-rollback-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(reclaimDir, { recursive: true });
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeOwnerWrite: async (dir) => {
          // A directory at owner.json makes the owner write fail.
          await mkdir(join(dir, "owner.json"));
        },
      }),
    );
    assert.equal(await exists(lockDir), false);
    assert.equal(await exists(reclaimDir), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("successful acquisition removes stale orphan markers but keeps live ones", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-orphan-"));
  try {
    const stalePaths = getStatePaths(join(root, "stale"));
    const staleReclaim = reclaimDirFor(stalePaths.dataDir, "alpha");
    await mkdir(staleReclaim, { recursive: true });
    await writeFile(
      join(staleReclaim, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    const releaseStale = await acquireSkillLock(stalePaths, "alpha");
    assert.equal(await exists(staleReclaim), false);
    await releaseStale();

    const livePaths = getStatePaths(join(root, "live"));
    const liveReclaim = reclaimDirFor(livePaths.dataDir, "alpha");
    await mkdir(liveReclaim, { recursive: true });
    await writeFile(
      join(liveReclaim, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name: "alpha",
        token: "active-reclaimer",
      }),
    );
    const releaseLive = await acquireSkillLock(livePaths, "alpha");
    assert.equal(await exists(liveReclaim), true);
    await releaseLive();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("release does not remove a lock owned by a different token", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-release-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const release = await acquireSkillLock(paths, "alpha");
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name: "alpha",
        token: "someone-else",
      }),
    );
    await release();
    const remaining = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { pid: number; token?: string };
    assert.equal(remaining.pid, process.pid);
    assert.equal(remaining.token, "someone-else");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale-marker takeover restores a fresh replacement marker and fails closed", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-takeover-race-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const staleLockOwner = JSON.stringify({
      pid: deadProcessPid(),
      name: "alpha",
    });
    await writeFile(join(lockDir, "owner.json"), staleLockOwner);
    await mkdir(reclaimDir);
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({
        pid: deadProcessPid(),
        name: "alpha",
        token: "stale-marker",
      }),
    );

    let hookRan = false;
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeStaleMarkerTakeover: async (markerDir) => {
          hookRan = true;
          await rm(markerDir, { recursive: true, force: true });
          await mkdir(markerDir);
          await writeFile(
            join(markerDir, "owner.json"),
            JSON.stringify({
              pid: process.pid,
              name: "alpha",
              token: "fresh-replacement",
            }),
          );
        },
      }),
      /already in progress/,
    );
    assert.equal(hookRan, true);
    assert.equal(await exists(reclaimDir), true);
    const markerOwner = JSON.parse(
      await readFile(join(reclaimDir, "owner.json"), "utf8"),
    ) as { pid: number; token?: string };
    assert.equal(markerOwner.pid, process.pid);
    assert.equal(markerOwner.token, "fresh-replacement");
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleLockOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale orphan marker cleanup preserves a fresh replacement marker", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-cleanup-race-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(reclaimDir, { recursive: true });
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({
        pid: deadProcessPid(),
        name: "alpha",
        token: "stale-orphan",
      }),
    );

    let hookRan = false;
    const release = await acquireSkillLock(paths, "alpha", {
      beforeStaleMarkerTakeover: async (markerDir) => {
        hookRan = true;
        await rm(markerDir, { recursive: true, force: true });
        await mkdir(markerDir);
        await writeFile(
          join(markerDir, "owner.json"),
          JSON.stringify({
            pid: process.pid,
            name: "alpha",
            token: "fresh-orphan",
          }),
        );
      },
    });
    assert.equal(hookRan, true);
    assert.equal(await exists(reclaimDir), true);
    const markerOwner = JSON.parse(
      await readFile(join(reclaimDir, "owner.json"), "utf8"),
    ) as { pid: number; token?: string };
    assert.equal(markerOwner.pid, process.pid);
    assert.equal(markerOwner.token, "fresh-orphan");
    const lockOwner = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { pid: number };
    assert.equal(lockOwner.pid, process.pid);
    await release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reclaim marker owner-write failure rolls back the marker", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-marker-rollback-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const staleLockOwner = JSON.stringify({
      pid: deadProcessPid(),
      name: "alpha",
    });
    await writeFile(join(lockDir, "owner.json"), staleLockOwner);

    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeMarkerOwnerWrite: async (markerDir) => {
          await mkdir(join(markerDir, "owner.json"));
        },
      }),
    );
    assert.equal(await exists(reclaimDir), false);
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleLockOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a replaced lock directory cannot be overwritten or deleted by a stalled writer", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-lock-replaced-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const successorOwner = JSON.stringify({
      pid: process.pid,
      name: "alpha",
      startedAt: "2026-12-17T00:00:00.000Z",
      token: "successor",
    });
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeOwnerWrite: async (dir) => {
          await rm(dir, { recursive: true, force: true });
          await mkdir(dir);
          await writeFile(join(dir, "owner.json"), successorOwner);
        },
      }),
      /replaced before owner publication/,
    );
    assert.equal(await exists(lockDir), true);
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      successorOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an in-place foreign owner record is never removed by a stalled writer", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-owner-race-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const successorOwner = JSON.stringify({
      pid: process.pid,
      name: "alpha",
      startedAt: "2026-12-17T00:00:00.000Z",
      token: "successor-in-place",
    });
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeOwnerWrite: async (dir) => {
          await writeFile(join(dir, "owner.json"), successorOwner);
        },
      }),
      /replaced before owner publication/,
    );
    assert.equal(await exists(lockDir), true);
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      successorOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a replaced reclaim marker directory cannot be overwritten or deleted by a stalled reclaimer", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-marker-replaced-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    const staleLockOwner = JSON.stringify({
      pid: deadProcessPid(),
      name: "alpha",
    });
    await writeFile(join(lockDir, "owner.json"), staleLockOwner);
    const successorMarker = JSON.stringify({
      pid: process.pid,
      name: "alpha",
      token: "successor-marker",
    });
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeMarkerOwnerWrite: async (markerDir) => {
          await rm(markerDir, { recursive: true, force: true });
          await mkdir(markerDir);
          await writeFile(join(markerDir, "owner.json"), successorMarker);
        },
      }),
      /replaced before owner publication/,
    );
    assert.equal(await exists(reclaimDir), true);
    assert.equal(
      await readFile(join(reclaimDir, "owner.json"), "utf8"),
      successorMarker,
    );
    assert.equal(
      await readFile(join(lockDir, "owner.json"), "utf8"),
      staleLockOwner,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reclaimer refuses when the stale lock vanishes during re-check", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-vanished-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    await assert.rejects(
      acquireSkillLock(paths, "alpha", {
        beforeReclaimRecheck: async (lockedDir) => {
          await rm(lockedDir, { recursive: true, force: true });
        },
      }),
      /already in progress/,
    );
    assert.equal(await exists(lockDir), false);
    assert.equal(await exists(reclaimDir), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale marker takeover tolerates a marker that vanishes after the probe", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-skilllock-marker-vanished-"),
  );
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const reclaimDir = reclaimDirFor(paths.dataDir, "alpha");
    await mkdir(reclaimDir, { recursive: true });
    await writeFile(
      join(reclaimDir, "owner.json"),
      JSON.stringify({
        pid: deadProcessPid(),
        name: "alpha",
        token: "stale-vanishing",
      }),
    );
    const release = await acquireSkillLock(paths, "alpha", {
      beforeStaleMarkerTakeover: async (markerDir) => {
        await rm(markerDir, { recursive: true, force: true });
      },
    });
    assert.equal(await exists(reclaimDir), false);
    const owner = JSON.parse(
      await readFile(join(lockDir, "owner.json"), "utf8"),
    ) as { pid: number };
    assert.equal(owner.pid, process.pid);
    await release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("acquisition sweeps stale parked quarantine debris but keeps fresh parked markers", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-parked-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockKey = createHash("sha256")
      .update("alpha")
      .digest("hex")
      .slice(0, 16);
    const lockBase = `.update-${lockKey}.lock`;
    const staleParkedLock = join(
      paths.dataDir,
      `${lockBase}.stale-0123456789abcdef`,
    );
    const staleParkedMarker = join(
      paths.dataDir,
      `${lockBase}.reclaim.stale-1111111111111111`,
    );
    const freshParkedMarker = join(
      paths.dataDir,
      `${lockBase}.reclaim.stale-2222222222222222`,
    );
    const freshOwnerlessParkedMarker = join(
      paths.dataDir,
      `${lockBase}.reclaim.stale-3333333333333333`,
    );
    const otherKey = createHash("sha256")
      .update("beta")
      .digest("hex")
      .slice(0, 16);
    const otherParked = join(
      paths.dataDir,
      `.update-${otherKey}.lock.stale-4444444444444444`,
    );

    await mkdir(staleParkedLock, { recursive: true });
    await writeFile(
      join(staleParkedLock, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "alpha" }),
    );
    await mkdir(staleParkedMarker, { recursive: true });
    const old = new Date(Date.now() - 2 * RECLAIM_MARKER_GRACE_MS);
    await utimes(staleParkedMarker, old, old);
    await mkdir(freshParkedMarker, { recursive: true });
    await writeFile(
      join(freshParkedMarker, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name: "alpha",
        token: "fresh-parked",
      }),
    );
    await mkdir(freshOwnerlessParkedMarker, { recursive: true });
    await mkdir(otherParked, { recursive: true });
    await writeFile(
      join(otherParked, "owner.json"),
      JSON.stringify({ pid: deadProcessPid(), name: "beta" }),
    );

    const release = await acquireSkillLock(paths, "alpha");
    assert.equal(await exists(staleParkedLock), false);
    assert.equal(await exists(staleParkedMarker), false);
    assert.equal(await exists(freshParkedMarker), true);
    assert.equal(await exists(freshOwnerlessParkedMarker), true);
    assert.equal(await exists(otherParked), true);
    await release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refusal names lock path and owner pid/startedAt for PID-reuse recovery", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-reuse-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const lockDir = lockDirFor(paths.dataDir, "alpha");
    const startedAt = "2026-12-17T00:00:00.000Z";
    await mkdir(lockDir, { recursive: true });
    await writeFile(
      join(lockDir, "owner.json"),
      JSON.stringify({
        pid: process.pid,
        name: "alpha",
        startedAt,
        token: "holder",
      }),
    );
    await assert.rejects(acquireSkillLock(paths, "alpha"), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /already in progress/);
      assert.ok(error.message.includes(lockDir));
      assert.ok(error.message.includes(`owner pid ${String(process.pid)}`));
      assert.ok(error.message.includes(`started ${startedAt}`));
      assert.ok(error.message.includes("reused"));
      return true;
    });
    assert.equal(await exists(lockDir), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stale staging cleanup keeps live-pid staging directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-skilllock-staging-"));
  try {
    const dir = join(root, "library");
    await mkdir(dir, { recursive: true });
    const live = join(dir, `.alpha.staging-${String(process.pid)}-1000`);
    const dead = join(dir, `.alpha.staging-${String(deadProcessPid())}-1000`);
    await mkdir(live);
    await mkdir(dead);
    await writeFile(join(live, "live.txt"), "live\n");
    await cleanupStaleStaging(dir, ".alpha.staging-");
    assert.equal(await exists(join(live, "live.txt")), true);
    assert.equal(await exists(dead), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
