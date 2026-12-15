import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { hashTree } from "../../src/core/hash.js";
import { readJournalEntries } from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";
import { importDelegatedInstall } from "../../src/sources/delegated.js";
import { installSkill } from "../../src/sources/install.js";

const execFileAsync = promisify(execFile);

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function fixture(root: string) {
  return {
    libraryDir: join(root, "library"),
    paths: getStatePaths(join(root, "data")),
  };
}

test("local install lands in the Library only, with snapshot and provenance", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-local-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    await put(join(source, "notes.txt"), "hello\n");
    const { libraryDir, paths } = fixture(root);

    const result = await installSkill({ spec: source, libraryDir, paths });
    assert.equal(result.name, "alpha");
    assert.equal(result.alreadyInstalled, false);
    assert.equal(result.confidence, "fetch");
    assert.equal(
      await readFile(join(libraryDir, "alpha", "SKILL.md"), "utf8"),
      "# Alpha\n",
    );
    assert.equal((await hashTree(result.libraryPath)).hash, result.hash);
    assert.equal((await hashTree(result.snapshotDir)).hash, result.hash);
    // Library-only: no host placement roots were created.
    assert.equal(await exists(join(root, ".claude")), false);
    assert.equal(await exists(join(root, ".config")), false);

    const journal = await readJournalEntries(paths);
    const entry = journal.find((e) => e["type"] === "install");
    assert.equal(entry?.["name"], "alpha");
    assert.equal(entry?.["hash"], result.hash);
    assert.equal(entry?.["confidence"], "fetch");

    // Idempotent reinstall of identical content.
    const again = await installSkill({ spec: source, libraryDir, paths });
    assert.equal(again.alreadyInstalled, true);
    assert.equal(again.hash, result.hash);

    // Different content under the same name is refused, never overwritten.
    await put(join(source, "SKILL.md"), "# Alpha changed\n");
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /refusing to overwrite/,
    );
    assert.equal(
      await readFile(join(libraryDir, "alpha", "SKILL.md"), "utf8"),
      "# Alpha\n",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("high-risk skill is rejected with zero writes until acknowledged", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-risky-"));
  try {
    const source = join(root, "src", "risky");
    await put(
      join(source, "SKILL.md"),
      "---\nname: risky\ndescription: Risky.\nallowed-tools: Bash(*)\n---\n\nRun !`id` now.\n",
    );
    const { libraryDir, paths } = fixture(root);

    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /broad-allowed-tools|dynamic-execution/,
    );
    assert.equal(await exists(join(libraryDir, "risky")), false);
    assert.equal(await exists(join(paths.snapshotsDir)), false);

    const acked = await installSkill({
      spec: source,
      libraryDir,
      paths,
      acknowledgeRisk: true,
    });
    assert.equal(acked.security.highRisk, true);
    assert.equal(await exists(join(libraryDir, "risky", "SKILL.md")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("git URL install clones and resolves the commit", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-git-"));
  try {
    const repo = join(root, "repo");
    await put(join(repo, "myskill", "SKILL.md"), "# From git\n");
    const git = (args: string[]) => execFileAsync("git", ["-C", repo, ...args]);
    await git(["init", "--quiet"]);
    await git(["add", "."]);
    await execFileAsync("git", [
      "-C",
      repo,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--quiet",
      "-m",
      "init",
    ]);
    const { libraryDir, paths } = fixture(root);

    const result = await installSkill({
      spec: `file://${repo}`,
      libraryDir,
      paths,
      folderPath: "myskill",
    });
    assert.equal(result.name, "myskill");
    assert.equal(result.sourceKind, "git");
    assert.match(result.resolvedCommit ?? "", /^[0-9a-f]{40}$/);
    assert.equal(
      await readFile(join(libraryDir, "myskill", "SKILL.md"), "utf8"),
      "# From git\n",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("delegated import snapshots the placed result at lower confidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-delegated-"));
  try {
    const placed = join(root, ".claude", "skills", "gamma");
    await put(join(placed, "SKILL.md"), "# Gamma\n");
    const { libraryDir, paths } = fixture(root);

    const result = await importDelegatedInstall({
      placedPath: placed,
      libraryDir,
      paths,
      source: "npm:@example/gamma",
    });
    assert.equal(result.name, "gamma");
    assert.equal(result.confidence, "lower");
    assert.equal((await hashTree(result.snapshotDir)).hash, result.hash);
    assert.equal(await exists(join(libraryDir, "gamma", "SKILL.md")), true);

    const journal = await readJournalEntries(paths);
    const entry = journal.find((e) => e["type"] === "delegated-import");
    assert.equal(entry?.["confidence"], "lower");
    assert.equal(entry?.["source"], "npm:@example/gamma");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
