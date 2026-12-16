import assert from "node:assert/strict";
import {
  access,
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
import {
  isStagingDirName,
  libraryStagingName,
  libraryStagingPrefix,
  parseStagingName,
  scanLibrary,
  stagingName,
} from "../../src/core/scan.js";

async function put(root: string, rel: string, content: string): Promise<void> {
  const abs = join(root, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

function codedError(message: string, code: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = code;
  return error;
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

test("scan rejects a non-directory library root", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-scan-file-"));
  try {
    const file = join(root, "library");
    await writeFile(file, "not a dir\n");
    await assert.rejects(scanLibrary(file), /library is not a directory/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("scan skips staging dirs and non-directory children", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-skip-"));
  try {
    await put(lib, "alpha/SKILL.md", "# Alpha\n");
    await put(lib, ".alpha.staging-123-456/SKILL.md", "# Staging\n");
    await writeFile(join(lib, "stray.txt"), "not a skill\n");
    const entries = await scanLibrary(lib);
    assert.deepEqual(
      entries.map((e) => e.name),
      ["alpha"],
    );
  } finally {
    await rm(lib, { recursive: true, force: true });
  }
});

test("scan includes symlinked skill folders with their resolved targetPath", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-childlink-"));
  const external = await mkdtemp(join(tmpdir(), "prismctl-scan-external-"));
  try {
    await put(external, "SKILL.md", "# Linked\n");
    await symlink(
      external,
      join(lib, "linked"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const entries = await scanLibrary(lib);
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.name, "linked");
    assert.equal(entries[0]?.targetPath, await realpath(external));
  } finally {
    await rm(lib, { recursive: true, force: true });
    await rm(external, { recursive: true, force: true });
  }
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

test("scan rejects a non-ENOENT root stat error with cause", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-rooterr-"));
  const denied = codedError("denied", "EACCES");
  try {
    await assert.rejects(
      scanLibrary(lib, { stat: () => Promise.reject(denied) }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /failed to inspect library root/);
        assert.equal(error.cause, denied);
        return true;
      },
    );
  } finally {
    await rm(lib, { recursive: true, force: true });
  }
});

test("scan fails fast on an uninspectable child with a domain error", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-broken-"));
  const gone = await mkdtemp(join(tmpdir(), "prismctl-scan-gone-"));
  try {
    await put(lib, "alpha/SKILL.md", "# Alpha\n");
    const broken = join(lib, "broken");
    await symlink(
      gone,
      broken,
      process.platform === "win32" ? "junction" : "dir",
    );
    await rm(gone, { recursive: true, force: true });
    await assert.rejects(scanLibrary(lib), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /failed to inspect library entry: .*broken/);
      assert.ok(error.cause instanceof Error);
      return true;
    });
  } finally {
    await rm(lib, { recursive: true, force: true });
    await rm(gone, { recursive: true, force: true });
  }
});

test("scan wraps non-missing SKILL.md access errors with cause", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-skillerr-"));
  try {
    await put(lib, "alpha/notes.md", "no skill file\n");
    const skillPath = join(lib, "alpha", "SKILL.md");
    const denied = codedError("denied", "EACCES");
    await assert.rejects(
      scanLibrary(lib, {
        access: (path) =>
          path === skillPath ? Promise.reject(denied) : access(path),
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /failed to inspect SKILL\.md in /);
        assert.equal(error.cause, denied);
        return true;
      },
    );
  } finally {
    await rm(lib, { recursive: true, force: true });
  }
});

test("scan records an unresolved target warning and omits targetPath", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-unresolved-"));
  try {
    await put(lib, "alpha/SKILL.md", "# Alpha\n");
    const entries = await scanLibrary(lib, {
      realpath: () => Promise.reject(new Error("cannot resolve")),
    });
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.ok(entry !== undefined);
    assert.equal("targetPath" in entry, false);
    assert.ok(
      entry.warnings.includes("target path unresolved: cannot resolve"),
    );
  } finally {
    await rm(lib, { recursive: true, force: true });
  }
});

test("scan propagates hashTree warnings into entry warnings", async () => {
  const lib = await mkdtemp(join(tmpdir(), "prismctl-scan-warn-"));
  const gone = await mkdtemp(join(tmpdir(), "prismctl-scan-warn-gone-"));
  try {
    await put(lib, "alpha/SKILL.md", "# Alpha\n");
    await symlink(
      gone,
      join(lib, "alpha", "broken"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await rm(gone, { recursive: true, force: true });
    const entries = await scanLibrary(lib);
    assert.equal(entries.length, 1);
    assert.ok(
      entries[0]?.warnings.includes("broken link excluded from hash: broken"),
    );
  } finally {
    await rm(lib, { recursive: true, force: true });
    await rm(gone, { recursive: true, force: true });
  }
});

test("staging name helpers share one parser and predicate contract", () => {
  const name = libraryStagingName("alpha", 123, 456);
  assert.equal(name, ".alpha.staging-123-456");
  assert.equal(libraryStagingPrefix("alpha"), ".alpha.staging-");
  assert.equal(isStagingDirName(name), true);
  assert.equal(isStagingDirName("alpha"), false);
  assert.equal(isStagingDirName(".alpha"), false);
  assert.deepEqual(parseStagingName(name), {
    base: ".alpha",
    pid: 123,
    timestamp: 456,
  });
  assert.equal(parseStagingName(".alpha.staging-x-1"), null);
  assert.equal(stagingName("hash", 7, 8), "hash.staging-7-8");
});
