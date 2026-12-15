import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: string[], dataDir: string): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [cliPath, ...args],
      {
        env: { ...process.env, PRISMCTL_HOME: dataDir },
      },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: unknown; stdout?: unknown; stderr?: unknown };
    return {
      code: typeof err.code === "number" ? err.code : -1,
      stdout: typeof err.stdout === "string" ? err.stdout : "",
      stderr: typeof err.stderr === "string" ? err.stderr : "",
    };
  }
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "prismctl-help-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("global --help documents the exit-code contract", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["--help"], dataDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Exit codes:/);
    assert.match(result.stdout, /usage error/);
  });
});

test("scan --help prints command usage and exits 0", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["scan", "--help"], dataDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /prismctl scan/);
    assert.match(result.stdout, /--library <path>/);
    assert.equal(result.stderr, "");
  });
});

test("plan --help lists projection options including --adopt-conflicts", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["plan", "--help"], dataDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /--project <path>/);
    assert.match(result.stdout, /--adopt-conflicts/);
  });
});

test("doctor --help documents its exit-1-on-findings contract", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["doctor", "--help"], dataDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Exits 1/);
  });
});

test("ui --help reports the planned command instead of erroring", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["ui", "--help"], dataDir);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /planned, Phase 6/);
  });
});

test("unknown command with --help still exits 2", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["bogus", "--help"], dataDir);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /unknown command 'bogus'/);
  });
});

test("unknown option inside a subcommand exits 2", async () => {
  await withTempDir(async (dataDir) => {
    const result = await runCli(["scan", "--bogus"], dataDir);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /unknown option '--bogus'/);
  });
});

test("plan against a project without a manifest fails with a hint, not raw ENOENT", async () => {
  await withTempDir(async (dataDir) => {
    const projectDir = await mkdtemp(join(tmpdir(), "prismctl-project-"));
    try {
      const result = await runCli(["plan", "--project", projectDir], dataDir);
      assert.equal(result.code, 1);
      assert.match(result.stderr, /no manifest found at /);
      assert.doesNotMatch(result.stderr, /ENOENT/);
      assert.equal(result.stdout, "");
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
