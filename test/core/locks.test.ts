import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  parseGlobalSkillLock,
  parseProjectSkillsLock,
  readGlobalSkillLock,
  readProjectSkillsLock,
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
  const entry = lock.entries.find(
    (candidate) => candidate.name === "locked-skill",
  );
  assert.ok(entry !== undefined);
  assert.equal(entry.source, "owner/repo");
  assert.equal(entry.commit, "abc123");
  assert.equal(entry.folderHash, "tree-sha-1");
  assert.equal(entry.folderHashKind, "github-tree-sha");
  assert.equal(
    lock.entries.find((candidate) => candidate.name === "manual-skill"),
    undefined,
  );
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
  const entry = lock.entries.find(
    (candidate) => candidate.name === "locked-skill",
  );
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

test("lock root rejects non-objects and missing or invalid skills", () => {
  assert.throws(() => parseGlobalSkillLock([]), /must contain a JSON object/);
  assert.throws(
    () => parseGlobalSkillLock({ version: 3 }),
    /'skills' must be an object/,
  );
  assert.throws(
    () => parseGlobalSkillLock({ version: 3, dismissed: [] }),
    /'skills' must be an object/,
  );
  assert.throws(
    () => parseProjectSkillsLock({ version: 2, skills: [] }),
    /'skills' must be an object/,
  );
});

test("lock version must match the parser schema", () => {
  assert.throws(
    () =>
      parseGlobalSkillLock({
        version: 2,
        skills: { a: { computedHash: "a".repeat(64) } },
      }),
    /unsupported lock file version 2 \(expected 3\)/,
  );
  assert.throws(
    () =>
      parseProjectSkillsLock({
        version: 3,
        skills: { a: { skillFolderHash: "tree-sha" } },
      }),
    /unsupported lock file version 3 \(expected 2\)/,
  );
  assert.throws(
    () => parseProjectSkillsLock({ version: "2", skills: {} }),
    /version must be an integer/,
  );
  assert.throws(
    () => parseGlobalSkillLock({ skills: {} }),
    /version must be an integer/,
  );
});

test("entries require a non-empty hash field of the parser kind", () => {
  assert.throws(
    () =>
      parseProjectSkillsLock({
        version: 2,
        skills: { a: { source: "x", commit: "c" } },
      }),
    /lock entry 'a' is missing required non-empty 'computedHash'/,
  );
  assert.throws(
    () =>
      parseProjectSkillsLock({
        version: 2,
        skills: { a: { computedHash: "  " } },
      }),
    /missing required non-empty 'computedHash'/,
  );
  assert.throws(
    () =>
      parseGlobalSkillLock({
        version: 3,
        skills: { a: { computedHash: "a".repeat(64) } },
      }),
    /missing required non-empty 'skillFolderHash'/,
  );
});

test("entry shape and field errors identify the offending entry", () => {
  assert.throws(
    () =>
      parseProjectSkillsLock({
        version: 2,
        skills: { bad: [] },
      }),
    /lock entry 'bad' must be an object/,
  );
  assert.throws(
    () =>
      parseProjectSkillsLock({
        version: 2,
        skills: {
          bad: { commit: 42, computedHash: "a".repeat(64) },
        },
      }),
    /lock entry 'bad' field 'commit' must be a string/,
  );
});

test("lastSelectedAgents must be an array of strings", () => {
  assert.throws(
    () =>
      parseGlobalSkillLock({
        version: 3,
        skills: {},
        lastSelectedAgents: [1, "claude", null],
      }),
    /'lastSelectedAgents' must be an array of strings/,
  );
  const missing = parseGlobalSkillLock({ version: 3, skills: {} });
  assert.deepEqual(missing.lastSelectedAgents, []);
});

test("researched optional fields subagents and eveHash are preserved", () => {
  const lock = parseProjectSkillsLock({
    version: 2,
    skills: {
      a: {
        computedHash: "a".repeat(64),
        subagents: ["s"],
        eveHash: "e",
      },
    },
  });
  const entry = lock.entries.find((candidate) => candidate.name === "a");
  assert.deepEqual(entry?.subagents, ["s"]);
  assert.equal(entry?.eveHash, "e");
});

test("readProjectSkillsLock returns null for missing and rejects invalid JSON", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prismctl-project-lock-test-"));
  try {
    assert.equal(
      await readProjectSkillsLock(join(dir, "nope", "skills-lock.json")),
      null,
    );
    const badPath = join(dir, "skills-lock.json");
    await writeFile(badPath, "{not json");
    await assert.rejects(readProjectSkillsLock(badPath), /not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
