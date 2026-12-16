import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashTree } from "../../src/core/hash.js";
import { readJournalEntries } from "../../src/state/journal.js";
import { getStatePaths, snapshotDirForHash } from "../../src/state/paths.js";
import { installSkill } from "../../src/sources/install.js";
import {
  applyGuardedUpdate,
  checkGuardedUpdate,
} from "../../src/core/update.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function treeDigest(root: string): Promise<string> {
  const lines: string[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(join(dir, entry.name), relPath);
      } else if (entry.isFile()) {
        const content = await readFile(join(dir, entry.name));
        lines.push(
          `${relPath} ${createHash("sha256").update(content).digest("hex")}`,
        );
      }
    }
  }
  await walk(root, "");
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "prismctl-update-"));
  const upstream = join(root, "upstream", "alpha");
  const libraryDir = join(root, "library");
  const paths = getStatePaths(join(root, "data"));
  await put(join(upstream, "SKILL.md"), "# Alpha v1\n");
  await put(join(upstream, "extra.txt"), "base extra\n");
  const installed = await installSkill({ spec: upstream, libraryDir, paths });
  return { root, upstream, libraryDir, paths, installed };
}

const ZERO_SKIPPED = {
  binary: 0,
  oversize: 0,
  brokenLinks: 0,
  escapingLinks: 0,
  unresolvableLinks: 0,
};

test("upstream-only changes apply while local-only edits are kept", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "local.txt"), "my local note\n");
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");

    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.blocked, false);
    assert.deepEqual(check.conflicts, []);
    assert.ok(check.upstreamChanges.includes("SKILL.md"));
    assert.ok(check.localChanges.includes("local.txt"));

    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(
      await readFile(join(localDir, "SKILL.md"), "utf8"),
      "# Alpha v2\n",
    );
    assert.equal(
      await readFile(join(localDir, "local.txt"), "utf8"),
      "my local note\n",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("both sides changed blocks the update with zero writes", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "SKILL.md"), "# Alpha local edit\n");
    await put(join(upstream, "SKILL.md"), "# Alpha upstream edit\n");

    const before = await treeDigest(libraryDir);
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.blocked, true);
    assert.ok(check.conflicts.includes("SKILL.md"));

    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /both sides changed SKILL\.md; nothing applied/,
    );
    assert.equal(await treeDigest(libraryDir), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("upstream deletion applies and local deletion is kept", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await rm(join(upstream, "extra.txt"));
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    await rm(join(localDir, "extra.txt"));
    // local deletion of a different path is kept too
    await put(join(localDir, "gone-locally.txt"), "x\n");
    await rm(join(localDir, "gone-locally.txt"));

    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(
      await readFile(join(localDir, "SKILL.md"), "utf8"),
      "# Alpha v2\n",
    );
    await assert.rejects(readFile(join(localDir, "extra.txt"), "utf8"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("convergent both-sides change is not a conflict", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "SKILL.md"), "# Alpha v2\n");
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.blocked, false);
    assert.deepEqual(check.conflicts, []);
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(
      await readFile(join(localDir, "SKILL.md"), "utf8"),
      "# Alpha v2\n",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("high-risk upstream is refused without acknowledgement and applies with it", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n\nRun !`id` now.\n");
    await writeFile(
      join(upstream, "logo.bin"),
      Buffer.from([0x89, 0x50, 0x00, 0x0a]),
    );
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.security.highRisk, true);
    assert.deepEqual(check.security.skipped, { ...ZERO_SKIPPED, binary: 1 });
    const before = await treeDigest(libraryDir);
    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /acknowledge/,
    );
    assert.equal(await treeDigest(libraryDir), before);
    const refused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "update-refused" &&
        e["name"] === "alpha" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.equal(refused?.["scanComplete"], true);
    assert.deepEqual(refused?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
      acknowledgeRisk: true,
    });
    assert.match(await readFile(join(localDir, "SKILL.md"), "utf8"), /!`id`/);
    const entries = await readJournalEntries(paths);
    const started = entries.find(
      (e) => e["type"] === "update-started" && e["name"] === "alpha",
    );
    assert.equal(started?.["highRisk"], true);
    assert.equal(started?.["scanComplete"], true);
    assert.equal(started?.["acknowledgedRisk"], true);
    assert.deepEqual(started?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });
    assert.ok(
      Object.keys(
        (started?.["flagCounts"] as Record<string, number> | undefined) ?? {},
      ).length > 0,
    );
    const entry = entries.find(
      (e) => e["type"] === "update" && e["name"] === "alpha",
    );
    assert.equal(entry?.["highRisk"], true);
    assert.equal(entry?.["scanComplete"], true);
    assert.equal(entry?.["acknowledgedRisk"], true);
    assert.deepEqual(entry?.["skipped"], { ...ZERO_SKIPPED, binary: 1 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("missing base, missing snapshot, and invalid base hash are rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-update-nobase-"));
  try {
    const upstream = join(root, "upstream", "alpha");
    const libraryDir = join(root, "library");
    const paths = getStatePaths(join(root, "data"));
    await put(join(libraryDir, "alpha", "SKILL.md"), "# Alpha\n");
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    await assert.rejects(
      checkGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /no base/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  const s = await setup();
  try {
    await assert.rejects(
      checkGuardedUpdate({
        name: "alpha",
        libraryDir: s.libraryDir,
        paths: s.paths,
        spec: s.upstream,
        baseHash: "nope",
      }),
      /invalid/,
    );
    await rm(snapshotDirForHash(s.paths, s.installed.hash), {
      recursive: true,
      force: true,
    });
    await assert.rejects(
      checkGuardedUpdate({
        name: "alpha",
        libraryDir: s.libraryDir,
        paths: s.paths,
        spec: s.upstream,
      }),
      /base snapshot/,
    );
  } finally {
    await rm(s.root, { recursive: true, force: true });
  }
});

test("file/directory type replacements apply in both directions", async () => {
  async function manual(v1thing: "dir" | "file") {
    const root = await mkdtemp(join(tmpdir(), "prismctl-update-type-"));
    const upstream = join(root, "upstream", "alpha");
    const libraryDir = join(root, "library");
    const paths = getStatePaths(join(root, "data"));
    await put(join(upstream, "SKILL.md"), "# Alpha v1\n");
    if (v1thing === "dir")
      await put(join(upstream, "thing", "inner.txt"), "inner v1\n");
    else await put(join(upstream, "thing"), "file v1\n");
    await installSkill({ spec: upstream, libraryDir, paths });
    return { root, upstream, libraryDir, paths };
  }

  const a = await manual("dir");
  try {
    await rm(join(a.upstream, "thing"), { recursive: true, force: true });
    await put(join(a.upstream, "thing"), "now a file\n");
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir: a.libraryDir,
      paths: a.paths,
      spec: a.upstream,
    });
    const localThing = join(a.libraryDir, "alpha", "thing");
    assert.equal((await stat(localThing)).isFile(), true);
    assert.equal(await readFile(localThing, "utf8"), "now a file\n");
  } finally {
    await rm(a.root, { recursive: true, force: true });
  }

  const b = await manual("file");
  try {
    await rm(join(b.upstream, "thing"), { force: true });
    await put(join(b.upstream, "thing", "inner.txt"), "inner v2\n");
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir: b.libraryDir,
      paths: b.paths,
      spec: b.upstream,
    });
    assert.equal(
      await readFile(join(b.libraryDir, "alpha", "thing", "inner.txt"), "utf8"),
      "inner v2\n",
    );
  } finally {
    await rm(b.root, { recursive: true, force: true });
  }
});

test("local file vs upstream directory type clash blocks with zero writes", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "clash"), "local file\n");
    await put(join(upstream, "clash", "inner.txt"), "upstream inner\n");
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.blocked, true);
    assert.match(check.conflicts.join("\n"), /type clash/);
    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /type clash/,
    );
    assert.equal(
      await readFile(join(localDir, "clash"), "utf8"),
      "local file\n",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("no-op reapply writes no duplicate update journal entry; intent is journaled", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const first = await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    let entries = await readJournalEntries(paths);
    const started = entries.filter(
      (e) => e["type"] === "update-started" && e["name"] === "alpha",
    );
    assert.equal(started.length, 1);
    assert.equal(started[0]?.["upstreamHash"], first.upstreamHash);
    assert.equal(started[0]?.["highRisk"], false);
    assert.equal(started[0]?.["scanComplete"], true);
    assert.equal(started[0]?.["acknowledgedRisk"], false);
    assert.deepEqual(started[0]?.["flagCounts"], {});
    assert.deepEqual(started[0]?.["skipped"], ZERO_SKIPPED);
    const updates = entries.filter(
      (e) => e["type"] === "update" && e["name"] === "alpha",
    );
    assert.equal(updates.length, 1);

    const second = await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.deepEqual(second.upstreamChanges, []);
    entries = await readJournalEntries(paths);
    assert.equal(
      entries.filter((e) => e["type"] === "update" && e["name"] === "alpha")
        .length,
      1,
    );
    assert.equal(
      entries.filter(
        (e) => e["type"] === "update-started" && e["name"] === "alpha",
      ).length,
      1,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("partial snapshot at the target hash is repaired before it becomes the base", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const upHash = (await hashTree(upstream)).hash;
    const partial = snapshotDirForHash(paths, upHash);
    await put(join(partial, "junk.txt"), "partial junk\n");
    await put(join(partial, "SKILL.md"), "truncated");
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal((await hashTree(partial)).hash, upHash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("torn final journal line does not brick base resolution", async () => {
  const { root, upstream, libraryDir, paths, installed } = await setup();
  try {
    await appendFile(
      paths.journalPath,
      '{"type":"update","name":"alpha","hash":"',
    );
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.baseHash, installed.hash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("blocked refusal is journaled", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "SKILL.md"), "# Alpha local edit\n");
    await put(join(upstream, "SKILL.md"), "# Alpha upstream edit\n");
    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /both sides changed/,
    );
    const entries = await readJournalEntries(paths);
    const refusals = entries.filter(
      (e) => e["type"] === "update-refused" && e["name"] === "alpha",
    );
    assert.equal(refusals.length, 1);
    assert.equal(refusals[0]?.["reason"], "blocked");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("apply result localHash reflects the post-apply Library tree", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    const localDir = join(libraryDir, "alpha");
    await put(join(localDir, "local.txt"), "my local note\n");
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const pre = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    const result = await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(result.localHash, (await hashTree(localDir)).hash);
    assert.notEqual(result.localHash, pre.localHash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("concurrent apply for the same skill is refused by the lock", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const lockKey = createHash("sha256")
      .update("alpha")
      .digest("hex")
      .slice(0, 16);
    const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
    await mkdir(lockDir, { recursive: true });
    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /already in progress/,
    );
    await rm(lockDir, { recursive: true, force: true });
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("incomplete security scan requires acknowledgement", async () => {
  const { root, upstream, libraryDir, paths } = await setup();
  try {
    await put(
      join(upstream, "many.txt"),
      Array.from({ length: 250 }, () => "allowed-tools: Bash").join("\n"),
    );
    const check = await checkGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
    });
    assert.equal(check.security.complete, false);
    assert.equal(check.security.highRisk, false);
    await assert.rejects(
      applyGuardedUpdate({ name: "alpha", libraryDir, paths, spec: upstream }),
      /could not be fully scanned/,
    );
    const refused = (await readJournalEntries(paths)).find(
      (e) =>
        e["type"] === "update-refused" &&
        e["name"] === "alpha" &&
        e["reason"] === "acknowledgement-required",
    );
    assert.equal(refused?.["scanComplete"], false);
    assert.deepEqual(refused?.["skipped"], ZERO_SKIPPED);
    await applyGuardedUpdate({
      name: "alpha",
      libraryDir,
      paths,
      spec: upstream,
      acknowledgeRisk: true,
    });
    const entries = await readJournalEntries(paths);
    const started = entries.find(
      (e) => e["type"] === "update-started" && e["name"] === "alpha",
    );
    assert.equal(started?.["highRisk"], false);
    assert.equal(started?.["scanComplete"], false);
    assert.equal(started?.["acknowledgedRisk"], true);
    assert.deepEqual(started?.["skipped"], ZERO_SKIPPED);
    const updated = entries.find(
      (e) => e["type"] === "update" && e["name"] === "alpha",
    );
    assert.equal(updated?.["scanComplete"], false);
    assert.equal(updated?.["acknowledgedRisk"], true);
    assert.deepEqual(updated?.["skipped"], ZERO_SKIPPED);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
