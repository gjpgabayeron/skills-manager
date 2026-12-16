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
} from "../../src/state/skill-lock.js";
import { cleanupStaleStaging } from "../../src/sources/install.js";

function lockDirFor(dataDir: string, name: string): string {
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  return join(dataDir, `.update-${lockKey}.lock`);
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
    assert.equal(
      typeof (
        JSON.parse(await readFile(join(lockDir, "owner.json"), "utf8")) as {
          pid: number;
        }
      ).pid,
      "number",
    );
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
