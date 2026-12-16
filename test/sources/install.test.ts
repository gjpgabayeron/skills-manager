import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { hashTree } from "../../src/core/hash.js";
import {
  appendJournalEntry,
  readJournalEntries,
} from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";
import { importDelegatedInstall } from "../../src/sources/delegated.js";
import { installSkill } from "../../src/sources/install.js";

const execFileAsync = promisify(execFile);

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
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

function fixture(root: string) {
  return {
    libraryDir: join(root, "library"),
    paths: getStatePaths(join(root, "data")),
  };
}

const ZERO_SKIPPED = {
  binary: 0,
  oversize: 0,
  brokenLinks: 0,
  escapingLinks: 0,
  unresolvableLinks: 0,
};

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
    assert.deepEqual(entry?.["skipped"], ZERO_SKIPPED);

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
    await writeFile(
      join(source, "logo.bin"),
      Buffer.from([0x89, 0x50, 0x00, 0x0a]),
    );
    const { libraryDir, paths } = fixture(root);

    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /broad-allowed-tools|dynamic-execution/,
    );
    assert.equal(await exists(join(libraryDir, "risky")), false);
    assert.equal(await exists(join(paths.snapshotsDir)), false);
    const refused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "install-refused" &&
        e["name"] === "risky" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.equal(refused?.["scanComplete"], true);
    assert.deepEqual(refused?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });

    const acked = await installSkill({
      spec: source,
      libraryDir,
      paths,
      acknowledgeRisk: true,
    });
    assert.equal(acked.security.highRisk, true);
    assert.deepEqual(acked.security.skipped, { ...ZERO_SKIPPED, binary: 1 });
    assert.equal(await exists(join(libraryDir, "risky", "SKILL.md")), true);
    const entry = (await readJournalEntries(paths)).find(
      (e) => e["type"] === "install" && e["name"] === "risky",
    );
    assert.equal(entry?.["highRisk"], true);
    assert.equal(entry?.["scanComplete"], true);
    assert.equal(entry?.["acknowledgedRisk"], true);
    assert.deepEqual(entry?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });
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

test("delegated import requires acknowledgement for high-risk skills", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-delegated-risky-"));
  try {
    const placed = join(root, ".claude", "skills", "risky");
    await put(
      join(placed, "SKILL.md"),
      "---\nname: risky\ndescription: Risky.\nallowed-tools: Bash(*)\n---\n\nRun !`id` now.\n",
    );
    const { libraryDir, paths } = fixture(root);

    await assert.rejects(
      importDelegatedInstall({ placedPath: placed, libraryDir, paths }),
      /acknowledge-risk/,
    );
    assert.equal(await exists(join(libraryDir, "risky")), false);
    assert.equal(await exists(paths.snapshotsDir), false);
    const refused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "install-refused" &&
        e["name"] === "risky" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.deepEqual(refused?.["skipped"], ZERO_SKIPPED);

    const acked = await importDelegatedInstall({
      placedPath: placed,
      libraryDir,
      paths,
      acknowledgeRisk: true,
    });
    assert.equal(acked.security.highRisk, true);
    assert.equal(await exists(join(libraryDir, "risky", "SKILL.md")), true);
    const entry = (await readJournalEntries(paths)).find(
      (e) => e["type"] === "delegated-import" && e["name"] === "risky",
    );
    assert.equal(entry?.["highRisk"], true);
    assert.equal(entry?.["scanComplete"], true);
    assert.equal(entry?.["acknowledgedRisk"], true);
    assert.deepEqual(entry?.["skipped"], ZERO_SKIPPED);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("skill names that escape the Library are rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-name-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);

    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths, name: "../escaped" }),
      /invalid skill name/,
    );
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths, name: "a/b" }),
      /invalid skill name/,
    );
    assert.equal(await exists(join(root, "escaped")), false);

    const placed = join(root, ".claude", "skills", "gamma");
    await put(join(placed, "SKILL.md"), "# Gamma\n");
    await assert.rejects(
      importDelegatedInstall({
        placedPath: placed,
        libraryDir,
        paths,
        name: "../escaped",
      }),
      /invalid skill name/,
    );
    assert.equal(await exists(join(root, "escaped")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("local install journals source provenance and a started intent", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-prov-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);

    await installSkill({ spec: source, libraryDir, paths });
    const journal = await readJournalEntries(paths);
    const entry = journal.find((e) => e["type"] === "install");
    assert.equal(entry?.["source"], source);
    assert.equal(entry?.["localPath"], resolve(source));
    const startedIndex = journal.findIndex(
      (e) => e["type"] === "install-started" && e["name"] === "alpha",
    );
    const doneIndex = journal.findIndex(
      (e) => e["type"] === "install" && e["name"] === "alpha",
    );
    assert.ok(startedIndex >= 0);
    assert.ok(doneIndex > startedIndex);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("existing Library paths refuse without overwrite or staging leftovers", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-conflict-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);

    await mkdir(libraryDir, { recursive: true });
    await put(join(libraryDir, "alpha"), "a file\n");
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /not a directory/,
    );
    assert.equal(await readFile(join(libraryDir, "alpha"), "utf8"), "a file\n");

    await rm(join(libraryDir, "alpha"));
    await put(join(libraryDir, "alpha", "SKILL.md"), "# Other\n");
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /refusing to overwrite/,
    );
    assert.equal(
      await readFile(join(libraryDir, "alpha", "SKILL.md"), "utf8"),
      "# Other\n",
    );
    const leftovers = (await readdir(libraryDir)).filter((n) =>
      n.includes(".staging-"),
    );
    assert.deepEqual(leftovers, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("concurrent install for the same skill is refused by the lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-lock-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);

    const lockKey = createHash("sha256")
      .update("alpha")
      .digest("hex")
      .slice(0, 16);
    const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
    await mkdir(lockDir, { recursive: true });
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /already in progress/,
    );
    assert.equal(await exists(join(libraryDir, "alpha")), false);
    await rm(lockDir, { recursive: true, force: true });
    await installSkill({ spec: source, libraryDir, paths });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("conflict refusals are journaled as install-refused", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-refuse-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);
    await mkdir(libraryDir, { recursive: true });
    await put(join(libraryDir, "alpha"), "a file\n");
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /not a directory/,
    );
    await rm(join(libraryDir, "alpha"));
    await put(join(libraryDir, "alpha", "SKILL.md"), "# Other\n");
    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /refusing to overwrite/,
    );
    const reasons = (await readJournalEntries(paths))
      .filter((e) => e["type"] === "install-refused" && e["name"] === "alpha")
      .map((e) => e["reason"]);
    assert.ok(reasons.includes("library-path-not-directory"));
    assert.ok(reasons.includes("library-exists-different"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("dangling started intents are reconciled and stale staging cleaned", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-reconcile-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);
    const hash = (await hashTree(source)).hash;
    const dead = deadProcessPid();

    await mkdir(libraryDir, { recursive: true });
    const libraryStaging = join(
      libraryDir,
      `.alpha.staging-${String(dead)}-1000`,
    );
    await put(join(libraryStaging, "partial.txt"), "partial\n");
    await mkdir(paths.snapshotsDir, { recursive: true });
    const snapshotStaging = join(
      paths.snapshotsDir,
      `${hash}.staging-${String(dead)}-1000`,
    );
    await put(join(snapshotStaging, "partial.txt"), "partial\n");
    await appendJournalEntry(paths, {
      type: "install-started",
      name: "alpha",
      hash,
    });

    await installSkill({ spec: source, libraryDir, paths });

    const journal = await readJournalEntries(paths);
    assert.equal(
      journal.filter(
        (e) => e["type"] === "install-started" && e["name"] === "alpha",
      ).length,
      1,
    );
    assert.equal(
      journal.filter((e) => e["type"] === "install" && e["name"] === "alpha")
        .length,
      1,
    );
    assert.equal(await exists(libraryStaging), false);
    assert.equal(await exists(snapshotStaging), false);
    assert.equal(await exists(join(libraryDir, "alpha", "SKILL.md")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("incomplete scans require acknowledgement for install and delegated import", async () => {
  const fixtureContents = `# Big\n\n${"allowed-tools: Bash\n".repeat(250)}`;
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-incomplete-"));
  try {
    const source = join(root, "src", "big");
    await put(join(source, "SKILL.md"), fixtureContents);
    await writeFile(join(source, "asset.bin"), Buffer.from([0x00, 0x01, 0x02]));
    const { libraryDir, paths } = fixture(root);

    await assert.rejects(
      installSkill({ spec: source, libraryDir, paths }),
      /could not be fully scanned/,
    );
    assert.equal(await exists(join(libraryDir, "big")), false);
    assert.equal(await exists(paths.snapshotsDir), false);
    const refused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "install-refused" &&
        e["name"] === "big" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.equal(refused?.["scanComplete"], false);
    assert.deepEqual(refused?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });
    assert.ok(
      (refused?.["flags"] as Array<{ kind: string }> | undefined)?.length,
    );

    const installed = await installSkill({
      spec: source,
      libraryDir,
      paths,
      acknowledgeRisk: true,
    });
    assert.equal(installed.security.highRisk, false);
    assert.equal(installed.security.complete, false);
    assert.deepEqual(installed.security.skipped, {
      ...ZERO_SKIPPED,
      binary: 1,
    });
    const installEntry = (await readJournalEntries(paths)).find(
      (e) => e["type"] === "install" && e["name"] === "big",
    );
    assert.equal(installEntry?.["highRisk"], false);
    assert.equal(installEntry?.["scanComplete"], false);
    assert.equal(installEntry?.["acknowledgedRisk"], true);
    assert.deepEqual(installEntry?.["skipped"], {
      ...ZERO_SKIPPED,
      binary: 1,
    });

    const placed = join(root, ".claude", "skills", "big-delegated");
    await put(join(placed, "SKILL.md"), fixtureContents);
    await writeFile(join(placed, "asset.bin"), Buffer.from([0x00, 0x01, 0x02]));
    await assert.rejects(
      importDelegatedInstall({ placedPath: placed, libraryDir, paths }),
      /could not be fully scanned/,
    );
    assert.equal(await exists(join(libraryDir, "big-delegated")), false);
    const delegatedRefused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "install-refused" &&
        e["name"] === "big-delegated" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.equal(delegatedRefused?.["scanComplete"], false);
    assert.deepEqual(delegatedRefused?.["skipped"], {
      ...ZERO_SKIPPED,
      binary: 1,
    });
    const delegated = await importDelegatedInstall({
      placedPath: placed,
      libraryDir,
      paths,
      acknowledgeRisk: true,
    });
    assert.equal(delegated.security.complete, false);
    assert.equal(delegated.security.highRisk, false);
    assert.deepEqual(delegated.security.skipped, {
      ...ZERO_SKIPPED,
      binary: 1,
    });
    const delegatedEntry = (await readJournalEntries(paths)).find(
      (e) => e["type"] === "delegated-import" && e["name"] === "big-delegated",
    );
    assert.equal(delegatedEntry?.["scanComplete"], false);
    assert.equal(delegatedEntry?.["acknowledgedRisk"], true);
    assert.deepEqual(delegatedEntry?.["skipped"], {
      ...ZERO_SKIPPED,
      binary: 1,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a stale lock whose owner pid is dead is reclaimed", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-install-stalelock-"));
  try {
    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const { libraryDir, paths } = fixture(root);
    const dead = deadProcessPid();
    const lockKey = createHash("sha256")
      .update("alpha")
      .digest("hex")
      .slice(0, 16);
    const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
    await mkdir(lockDir, { recursive: true });
    await put(
      join(lockDir, "owner.json"),
      JSON.stringify({
        pid: dead,
        name: "alpha",
        startedAt: "2020-01-01T00:00:00.000Z",
      }),
    );
    await installSkill({ spec: source, libraryDir, paths });
    assert.equal(await exists(join(libraryDir, "alpha", "SKILL.md")), true);
    assert.equal(await exists(lockDir), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
