import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getStatePaths } from "../../src/state/paths.js";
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
