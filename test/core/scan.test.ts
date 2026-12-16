import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { scanLibrary } from "../../src/core/scan.js";

async function put(root: string, rel: string, content: string): Promise<void> {
  const abs = join(root, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

test("scan inventories folders by hash and flags missing SKILL.md", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-test-"));
  try {
    await put(lib, "alpha/SKILL.md", "# Alpha\n");
    await put(lib, "beta/SKILL.md", "# Alpha\n");
    await put(lib, "gamma/notes.md", "no skill file here\n");
    await put(lib, "gamma/__pycache__/x.pyc", "junk");
    const entries = await scanLibrary(lib);
    assert.deepEqual(
      entries.map((e) => e.name),
      ["alpha", "beta", "gamma"],
    );
    const [alpha, beta, gamma] = entries;
    assert.ok(alpha !== undefined && beta !== undefined && gamma !== undefined);
    assert.equal(alpha.hash, beta.hash);
    assert.equal(alpha.fileCount, 1);
    assert.ok(gamma.warnings.some((w) => w.includes("missing SKILL.md")));
    assert.ok(gamma.ignoredVolatile.includes("__pycache__"));
  } finally {
    await rm(lib, { recursive: true, force: true });
  }
});

test("scan rejects a missing library root", async () => {
  await assert.rejects(
    scanLibrary(join(tmpdir(), "prismctl-no-such-library-xyz")),
    /library not found/,
  );
});

test("scan exposes the resolved targetPath for symlinked library roots", async () => {
  const realLib = await mkdtemp(join(tmpdir(), "prismctl-scan-real-"));
  const linkParent = await mkdtemp(join(tmpdir(), "prismctl-scan-link-"));
  try {
    await put(realLib, "alpha/SKILL.md", "# Alpha\n");
    const linkLib = join(linkParent, "library-link");
    await symlink(
      realLib,
      linkLib,
      process.platform === "win32" ? "junction" : "dir",
    );
    const entries = await scanLibrary(linkLib);
    assert.equal(entries.length, 1);
    assert.equal(
      entries[0]?.targetPath,
      await realpath(join(realLib, "alpha")),
    );
  } finally {
    await rm(realLib, { recursive: true, force: true });
    await rm(linkParent, { recursive: true, force: true });
  }
});
