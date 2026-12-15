import assert from "node:assert/strict";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashTree } from "../../src/core/hash.js";
import { createPlacement, removePlacement } from "../../src/core/placements.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

test("link placement is a symlink/junction to the source and removes safely", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-link-"));
  try {
    const source = join(root, "source", "alpha");
    await put(join(source, "SKILL.md"), "# alpha\n");
    await put(join(source, "assets", "note.txt"), "note\n");
    const { hash } = await hashTree(source);
    const target = join(root, "home", ".claude", "skills", "alpha");

    const created = await createPlacement({
      mode: "link",
      sourcePath: source,
      targetPath: target,
      revisionHash: hash,
    });
    assert.ok(
      created.linkKind === "symlink" || created.linkKind === "junction",
      `expected link kind, got ${created.linkKind}`,
    );
    assert.equal((await lstat(target)).isSymbolicLink(), true);
    assert.equal((await hashTree(target)).hash, hash);

    const removed = await removePlacement(target);
    assert.equal(removed.removed, true);
    await assert.rejects(stat(target));
    // The source must survive unlinking its link.
    assert.equal(await readFile(join(source, "SKILL.md"), "utf8"), "# alpha\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("copy placement is a real independent directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-copy-"));
  try {
    const source = join(root, "source", "beta");
    await put(join(source, "SKILL.md"), "# beta\n");
    const { hash } = await hashTree(source);
    const target = join(root, "home", ".config", "opencode", "skills", "beta");

    const created = await createPlacement({
      mode: "copy",
      sourcePath: source,
      targetPath: target,
      revisionHash: hash,
    });
    assert.equal(created.linkKind, "copy");
    assert.equal((await lstat(target)).isSymbolicLink(), false);
    assert.equal((await hashTree(target)).hash, hash);

    // Editing the copy does not touch the source (deliberate vendoring).
    await writeFile(join(target, "SKILL.md"), "# beta local\n");
    assert.equal(await readFile(join(source, "SKILL.md"), "utf8"), "# beta\n");

    const removed = await removePlacement(target);
    assert.equal(removed.removed, true);
    assert.equal(removed.via, "rm");
    await assert.rejects(stat(target));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
