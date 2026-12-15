import assert from "node:assert/strict";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  appendJournalEntry,
  readJournalEntries,
} from "../../src/state/journal.js";
import {
  getStatePaths,
  resolveDataDir,
  snapshotDirForHash,
} from "../../src/state/paths.js";

test("PRISMCTL_HOME overrides platform defaults", () => {
  assert.equal(
    resolveDataDir({
      env: { PRISMCTL_HOME: "/tmp/prism-home" },
      platform: "linux",
      homeDir: "/home/tester",
    }),
    "/tmp/prism-home",
  );
});

test("platform defaults follow OS conventions", () => {
  assert.equal(
    resolveDataDir({
      env: { LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local" },
      platform: "win32",
      homeDir: "C:\\Users\\tester",
    }),
    "C:\\Users\\tester\\AppData\\Local\\prismctl",
  );
  assert.equal(
    resolveDataDir({
      env: { XDG_DATA_HOME: "/xdg" },
      platform: "linux",
      homeDir: "/home/tester",
    }),
    "/xdg/prismctl",
  );
  assert.equal(
    resolveDataDir({ env: {}, platform: "darwin", homeDir: "/Users/tester" }),
    "/Users/tester/Library/Application Support/prismctl",
  );
});

test("snapshot dir is content-addressed and validates the hash", () => {
  const paths = getStatePaths("/data/prismctl");
  const hash = "a".repeat(64);
  assert.equal(
    snapshotDirForHash(paths, hash),
    join("/data/prismctl", "snapshots", hash),
  );
  assert.throws(
    () => snapshotDirForHash(paths, "not-a-hash"),
    /invalid content hash/,
  );
});

test("journal round-trips entries; missing journal reads empty", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prismctl-journal-test-"));
  try {
    const paths = getStatePaths(dir);
    assert.deepEqual(await readJournalEntries(paths), []);
    await appendJournalEntry(paths, {
      ts: "2026-12-15T00:00:00.000Z",
      type: "scan",
      entries: 3,
    });
    await appendJournalEntry(paths, { type: "apply", plan: "p1" });
    const entries = await readJournalEntries(paths);
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.["type"], "scan");
    assert.equal(entries[0]?.["ts"], "2026-12-15T00:00:00.000Z");
    assert.equal(entries[1]?.["type"], "apply");
    assert.equal(typeof entries[1]?.["ts"], "string");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("torn final journal line is ignored; invalid middle line still throws", async () => {
  const dir = await mkdtemp(join(tmpdir(), "prismctl-journal-torn-"));
  try {
    const paths = getStatePaths(dir);
    await appendJournalEntry(paths, { type: "scan" });
    await appendFile(paths.journalPath, '{"type":"update","name":"alp');
    const entries = await readJournalEntries(paths);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.["type"], "scan");

    await appendFile(paths.journalPath, '\nnot json\n{"type":"apply"}\n');
    await assert.rejects(readJournalEntries(paths), /invalid journal entry/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
