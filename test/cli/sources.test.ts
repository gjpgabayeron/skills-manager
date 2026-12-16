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
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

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
      { env: { ...process.env, PRISMCTL_HOME: dataDir } },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: unknown; stdout?: unknown; stderr?: unknown };
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: typeof err.stdout === "string" ? err.stdout : "",
      stderr: typeof err.stderr === "string" ? err.stderr : "",
    };
  }
}

test("cli install, update check, and import-delegated work offline", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-sources-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const dataDir = join(root, "data");
    const upstream = join(root, "upstream", "alpha");
    await put(join(upstream, "SKILL.md"), "# Alpha v1\n");
    await mkdir(library, { recursive: true });

    const installed = await runCli(
      ["install", upstream, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(installed.code, 0, installed.stderr);
    assert.match(installed.stdout, /"confidence": "fetch"/);
    assert.equal(
      await readFile(join(library, "alpha", "SKILL.md"), "utf8"),
      "# Alpha v1\n",
    );

    // Upstream moves; check-only update reports it without applying.
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const check = await runCli(
      ["update", "alpha", "--from", upstream, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(check.code, 0, check.stderr);
    assert.match(check.stdout, /"blocked": false/);
    assert.equal(
      await readFile(join(library, "alpha", "SKILL.md"), "utf8"),
      "# Alpha v1\n",
    );

    // Local edit to the same file makes the next check blocked (preview exit 0).
    await put(join(library, "alpha", "SKILL.md"), "# Alpha local\n");
    const blocked = await runCli(
      ["update", "alpha", "--from", upstream, "--home", home],
      dataDir,
    );
    assert.equal(blocked.code, 0, blocked.stderr);
    assert.match(blocked.stdout, /BLOCKED by 1 conflict/);

    // Delegated import of an already-placed skill.
    const placed = join(home, ".claude", "skills", "gamma");
    await put(join(placed, "SKILL.md"), "# Gamma\n");
    const delegated = await runCli(
      ["import-delegated", placed, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(delegated.code, 0, delegated.stderr);
    assert.match(delegated.stdout, /"confidence": "lower"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli delegated import gates high-risk skills and rejects unsafe names", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-safety-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const dataDir = join(root, "data");
    const risky = join(home, ".claude", "skills", "risky");
    await put(
      join(risky, "SKILL.md"),
      "---\nname: risky\ndescription: Risky.\nallowed-tools: Bash(*)\n---\n\nRun !`id` now.\n",
    );

    const refused = await runCli(
      ["import-delegated", risky, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /acknowledge-risk/);
    await assert.rejects(access(join(library, "risky")));

    const acked = await runCli(
      [
        "import-delegated",
        risky,
        "--home",
        home,
        "--acknowledge-risk",
        "--json",
      ],
      dataDir,
    );
    assert.equal(acked.code, 0, acked.stderr);
    assert.match(
      await readFile(join(library, "risky", "SKILL.md"), "utf8"),
      /!`id`/,
    );

    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const bad = await runCli(
      ["install", source, "--name", "../escaped", "--home", home, "--json"],
      dataDir,
    );
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /invalid skill name/);
    await assert.rejects(access(join(root, "escaped")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
