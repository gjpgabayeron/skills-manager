import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { hashTree } from "../../src/core/hash.js";

const execFileAsync = promisify(execFile);

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "prismctl-hash-test-"));
}

function codedError(message: string, code: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

function assertWrapped(
  message: RegExp,
  code?: string,
): (error: unknown) => boolean {
  return (error: unknown): boolean => {
    assert.ok(error instanceof Error);
    assert.match(error.message, message);
    const cause = error.cause;
    assert.ok(cause instanceof Error);
    if (code !== undefined) {
      assert.equal((cause as { code?: unknown }).code, code);
    }
    return true;
  };
}

async function put(
  root: string,
  rel: string,
  content: string | Buffer,
): Promise<void> {
  const abs = join(root, rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content);
}

test("matches upstream computedHash test vector (single file)", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    const result = await hashTree(dir);
    assert.equal(
      result.hash,
      "93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55",
    );
    assert.deepEqual(result.files, [{ path: "SKILL.md", size: 5 }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("matches upstream test vector and is order-independent", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "docs/b.md", "b\n");
    await put(dir, "SKILL.md", "a\n");
    const result = await hashTree(dir);
    assert.equal(
      result.hash,
      "b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CRLF and LF versions of a text file hash identically", async () => {
  const lfDir = await tempDir();
  const crlfDir = await tempDir();
  try {
    await put(lfDir, "SKILL.md", "a\nb\n");
    await put(crlfDir, "SKILL.md", "a\r\nb\r\n");
    assert.equal((await hashTree(lfDir)).hash, (await hashTree(crlfDir)).hash);
  } finally {
    await rm(lfDir, { recursive: true, force: true });
    await rm(crlfDir, { recursive: true, force: true });
  }
});

test("binary content is not CRLF-normalized", async () => {
  const withCrlf = await tempDir();
  const withoutCrlf = await tempDir();
  try {
    await put(withCrlf, "data.bin", Buffer.from([0x61, 0x00, 0x0d, 0x0a]));
    await put(withoutCrlf, "data.bin", Buffer.from([0x61, 0x00, 0x0a]));
    assert.notEqual(
      (await hashTree(withCrlf)).hash,
      (await hashTree(withoutCrlf)).hash,
    );
  } finally {
    await rm(withCrlf, { recursive: true, force: true });
    await rm(withoutCrlf, { recursive: true, force: true });
  }
});

test("volatile files are excluded from the hash but listed", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    await put(dir, "__pycache__/x.pyc", Buffer.from([1, 2, 3]));
    await put(dir, "package-lock.json", "{}\n");
    await put(dir, "sub/node_modules/dep/index.js", "module.exports = 1;\n");
    const result = await hashTree(dir);
    assert.equal(
      result.hash,
      "93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55",
    );
    assert.ok(result.ignoredVolatile.includes("__pycache__"));
    assert.ok(result.ignoredVolatile.includes("package-lock.json"));
    assert.ok(result.ignoredVolatile.includes("sub/node_modules"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function linkDir(target: string, linkPath: string): Promise<void> {
  await symlink(
    target,
    linkPath,
    process.platform === "win32" ? "junction" : "dir",
  );
}

test("internal symlinked directories are hashed and volatile-named links excluded", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "real/SKILL.md", "# real\n");
    await linkDir(join(dir, "real"), join(dir, "alias"));
    await linkDir(join(dir, "real"), join(dir, "node_modules"));
    const result = await hashTree(dir);
    const paths = result.files.map((f) => f.path);
    assert.ok(paths.includes("real/SKILL.md"));
    assert.ok(paths.includes("alias/SKILL.md"));
    assert.ok(!paths.some((p) => p.startsWith("node_modules/")));
    assert.ok(result.ignoredVolatile.includes("node_modules"));
    assert.deepEqual(result.warnings, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("escaping symlinks are excluded with sorted warnings", async () => {
  const dir = await tempDir();
  const outside = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    await put(outside, "secret.txt", "outside\n");
    await linkDir(outside, join(dir, "zeta"));
    await linkDir(outside, join(dir, "alpha"));
    const result = await hashTree(dir);
    assert.deepEqual(
      result.files.map((f) => f.path),
      ["SKILL.md"],
    );
    assert.deepEqual(result.warnings, [
      "link escapes skill folder, excluded: alpha",
      "link escapes skill folder, excluded: zeta",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("symlink loops are excluded with a loop warning", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "SKILL.md", "# root\n");
    await mkdir(join(dir, "sub"));
    await linkDir(dir, join(dir, "sub", "loop"));
    const result = await hashTree(dir);
    assert.deepEqual(
      result.files.map((f) => f.path),
      ["SKILL.md"],
    );
    assert.ok(
      result.warnings.includes("link loop excluded from hash: sub/loop"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("broken symlinks are excluded with a broken-link warning", async () => {
  const dir = await tempDir();
  const gone = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    await linkDir(gone, join(dir, "dangling"));
    await rm(gone, { recursive: true, force: true });
    const result = await hashTree(dir);
    assert.deepEqual(
      result.files.map((f) => f.path),
      ["SKILL.md"],
    );
    assert.ok(
      result.warnings.includes("broken link excluded from hash: dangling"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("symlink-to-file is included and volatile-named file links are excluded", async (t) => {
  const dir = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    await put(dir, "notes.txt", "notes\n");
    try {
      await symlink(join(dir, "notes.txt"), join(dir, "alias.txt"), "file");
      await symlink(
        join(dir, "notes.txt"),
        join(dir, "package-lock.json"),
        "file",
      );
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        code === "EPERM" ||
        code === "EACCES" ||
        code === "ENOTSUP" ||
        code === "EINVAL"
      ) {
        t.skip(`file symlinks unavailable on this platform: ${String(code)}`);
        return;
      }
      throw error;
    }
    const result = await hashTree(dir);
    const paths = result.files.map((f) => f.path);
    assert.ok(paths.includes("notes.txt"));
    assert.ok(paths.includes("alias.txt"));
    assert.ok(!paths.includes("package-lock.json"));
    assert.ok(result.ignoredVolatile.includes("package-lock.json"));
    assert.deepEqual(result.warnings, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("mixed-kind hash warnings are sorted deterministically", async () => {
  const dir = await tempDir();
  const outside = await tempDir();
  const gone = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    await mkdir(join(dir, "sub"));
    await linkDir(outside, join(dir, "zeta"));
    await linkDir(dir, join(dir, "sub", "loop"));
    await linkDir(gone, join(dir, "alpha"));
    await rm(gone, { recursive: true, force: true });
    const result = await hashTree(dir);
    assert.deepEqual(
      result.files.map((f) => f.path),
      ["SKILL.md"],
    );
    assert.deepEqual(result.warnings, [
      "broken link excluded from hash: alpha",
      "link escapes skill folder, excluded: zeta",
      "link loop excluded from hash: sub/loop",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
    await rm(gone, { recursive: true, force: true });
  }
});

test("special files are silently skipped", async (t) => {
  if (process.platform === "win32") {
    t.skip("mkfifo is not available on Windows");
    return;
  }
  const dir = await tempDir();
  try {
    await put(dir, "SKILL.md", "# hi\n");
    try {
      await execFileAsync("mkfifo", [join(dir, "pipe")]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        t.skip("mkfifo command unavailable");
        return;
      }
      throw error;
    }
    const result = await hashTree(dir);
    assert.deepEqual(
      result.files.map((f) => f.path),
      ["SKILL.md"],
    );
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.ignoredVolatile, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hashTree rejects missing and non-directory roots with domain errors", async () => {
  const dir = await tempDir();
  try {
    await assert.rejects(hashTree(join(dir, "missing")), /hash root not found/);
    const file = join(dir, "file.txt");
    await writeFile(file, "x\n");
    await assert.rejects(hashTree(file), /hash root is not a directory/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hashTree wraps non-ENOENT root stat and root realpath failures with cause", async () => {
  const dir = await tempDir();
  try {
    await assert.rejects(
      hashTree(dir, {
        stat: () => Promise.reject(codedError("denied", "EACCES")),
      }),
      assertWrapped(/failed to inspect hash root/, "EACCES"),
    );
    await assert.rejects(
      hashTree(dir, {
        realpath: () => Promise.reject(codedError("denied", "EACCES")),
      }),
      assertWrapped(/failed to resolve hash root/, "EACCES"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hashTree wraps non-missing symlink inspection and resolution failures", async () => {
  const dir = await tempDir();
  try {
    await put(dir, "real/SKILL.md", "# real\n");
    const link = join(dir, "alias");
    await linkDir(join(dir, "real"), link);
    await assert.rejects(
      hashTree(dir, {
        stat: (path) =>
          path === link
            ? Promise.reject(codedError("denied", "EACCES"))
            : stat(path),
      }),
      assertWrapped(/failed to inspect symlink target: alias/, "EACCES"),
    );
    await assert.rejects(
      hashTree(dir, {
        realpath: (path) =>
          path === link
            ? Promise.reject(codedError("denied", "EACCES"))
            : realpath(path),
      }),
      assertWrapped(/failed to resolve symlink target: alias/, "EACCES"),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hashTree wraps read-time resolution/read failures and excludes escaping files", async () => {
  const dir = await tempDir();
  const outside = await tempDir();
  try {
    const file = join(dir, "SKILL.md");
    await put(dir, "SKILL.md", "# hi\n");
    await put(outside, "secret.txt", "outside\n");
    const escaping = await realpath(join(outside, "secret.txt"));
    await assert.rejects(
      hashTree(dir, {
        realpath: (path) =>
          path === file
            ? Promise.reject(codedError("denied", "EACCES"))
            : realpath(path),
      }),
      assertWrapped(/failed to resolve file during hash: SKILL\.md/, "EACCES"),
    );
    await assert.rejects(
      hashTree(dir, {
        open: () => Promise.reject(codedError("io-error", "EACCES")),
      }),
      assertWrapped(/failed to read file during hash: SKILL\.md/, "EACCES"),
    );
    const result = await hashTree(dir, {
      realpath: (path) =>
        path === file ? Promise.resolve(escaping) : realpath(path),
    });
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.warnings, [
      "link escapes skill folder at read time, excluded: SKILL.md",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("empty tree hashes to the SHA-256 of empty input", async () => {
  const dir = await tempDir();
  try {
    const result = await hashTree(dir);
    assert.equal(
      result.hash,
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    assert.equal(result.files.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
