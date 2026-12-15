import assert from "node:assert/strict";
import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { adoptUnmanagedAsFork } from "../../src/core/forks.js";
import { hashTree } from "../../src/core/hash.js";
import { readJournalEntries } from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

test("adopting an Unmanaged copy snapshots a Fork revision, excluding volatile files", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-fork-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const source = join(root, "proj", ".claude", "skills", "delta");
    await put(join(source, "SKILL.md"), "# delta hand-edited\n");
    await put(join(source, "__pycache__", "junk.pyc"), "junk");

    const baseHash = "a".repeat(64);
    const fork = await adoptUnmanagedAsFork({
      sourcePath: source,
      name: "delta",
      baseHash,
      paths,
    });
    assert.equal(fork.revisionHash, (await hashTree(source)).hash);
    assert.equal(fork.forkOf, baseHash);
    assert.equal(fork.snapshotDir, join(paths.snapshotsDir, fork.revisionHash));
    await access(join(fork.snapshotDir, "SKILL.md"));
    await assert.rejects(access(join(fork.snapshotDir, "__pycache__")));

    // SM-006: adoption is journaled when the snapshot is created.
    const journalAfterAdopt = (await readJournalEntries(paths)).filter(
      (entry) => entry["type"] === "fork-adopt",
    );
    assert.equal(journalAfterAdopt.length, 1);
    assert.equal(journalAfterAdopt[0]?.["name"], "delta");

    // Idempotent: adopting again returns the same revision.
    const again = await adoptUnmanagedAsFork({
      sourcePath: source,
      name: "delta",
      baseHash,
      paths,
    });
    assert.equal(again.revisionHash, fork.revisionHash);
    // Idempotent re-adoption creates no new snapshot and no new entry.
    const journalAfterAgain = (await readJournalEntries(paths)).filter(
      (entry) => entry["type"] === "fork-adopt",
    );
    assert.equal(journalAfterAgain.length, 1);

    // Same content as the base means this is not a Fork.
    const same = await adoptUnmanagedAsFork({
      sourcePath: source,
      name: "delta",
      baseHash: fork.revisionHash,
      paths,
    });
    assert.equal(same.forkOf, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("adopting a broken link fails cleanly (SM-010)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-fork-broken-"));
  try {
    const paths = getStatePaths(join(root, "data"));
    const broken = join(root, "proj", ".claude", "skills", "gamma");
    await mkdir(join(broken, ".."), { recursive: true });
    await symlink(
      join(root, "missing"),
      broken,
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      adoptUnmanagedAsFork({ sourcePath: broken, name: "gamma", paths }),
      /cannot adopt/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
