import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  findLockEntry,
  parseGlobalSkillLock,
  parseProjectSkillsLock,
  readGlobalSkillLock,
} from "../../src/core/locks.js";

test("global lock parses v3 entries with github-tree-sha folder hashes", () => {
  const lock = parseGlobalSkillLock({
    version: 3,
    lastSelectedAgents: ["claude-code", "codex"],
    dismissed: [],
    skills: {
      "locked-skill": {
        source: "owner/repo",
        sourceType: "github",
        sourceUrl: "https://github.com/owner/repo",
        commit: "abc123",
        skillPath: "skills/locked-skill/SKILL.md",
        skillFolderHash: "tree-sha-1",
        installedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    },
  });
  assert.equal(lock.version, 3);
  assert.deepEqual(lock.lastSelectedAgents, ["claude-code", "codex"]);
  const entry = findLockEntry(lock, "locked-skill");
  assert.ok(entry !== undefined);
  assert.equal(entry.source, "owner/repo");
  assert.equal(entry.commit, "abc123");
  assert.equal(entry.folderHash, "tree-sha-1");
  assert.equal(entry.folderHashKind, "github-tree-sha");
  assert.equal(findLockEntry(lock, "manual-skill"), undefined);
});

test("project lock parses computedHash entries as computed-hash kind", () => {
  const lock = parseProjectSkillsLock({
    version: 2,
    skills: {
      "locked-skill": {
        source: "owner/repo",
        sourceType: "github",
        ref: "main",
        commit: "def456",
        skillPath: "skills/locked-skill/SKILL.md",
        computedHash: "a".repeat(64),
      },
    },
  });
  const entry = findLockEntry(lock, "locked-skill");
  assert.ok(entry !== undefined);
  assert.equal(entry.folderHashKind, "computed-hash");
  assert.equal(entry.folderHash, "a".repeat(64));
  assert.equal(entry.ref, "main");
});

test("readGlobalSkillLock returns null for a missing file and throws on bad JSON", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prismctl-lock-test-"));
  try {
    assert.equal(
      await readGlobalSkillLock(join(dir, "nope", ".skill-lock.json")),
      null,
    );
    const badPath = join(dir, ".skill-lock.json");
    await writeFile(badPath, "{not json");
    await assert.rejects(readGlobalSkillLock(badPath), /not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
