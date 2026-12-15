import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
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
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hashTree } from "../../src/core/hash.js";
import type { PlacementPlan } from "../../src/core/plan.js";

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

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function writeManifest(
  projectDir: string,
  entries: unknown[],
): Promise<void> {
  await mkdir(projectDir, { recursive: true });
  await writeFile(
    join(projectDir, ".skill-manager.json"),
    `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
  );
}

interface Fixture {
  root: string;
  home: string;
  projectDir: string;
  dataDir: string;
  alphaHash: string;
  deltaHash: string;
}

async function makeFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-place-"));
  const home = join(root, "home");
  await put(join(home, ".agents", "skills", "alpha", "SKILL.md"), "# alpha\n");
  await put(
    join(home, ".agents", "skills", "delta", "SKILL.md"),
    "# delta v1\n",
  );
  const alphaHash = (await hashTree(join(home, ".agents", "skills", "alpha")))
    .hash;
  const deltaHash = (await hashTree(join(home, ".agents", "skills", "delta")))
    .hash;
  return {
    root,
    home,
    projectDir: join(root, "proj"),
    dataDir: join(root, "data"),
    alphaHash,
    deltaHash,
  };
}

test("cli plan/apply/status/rollback completes the project flow", async () => {
  const fx = await makeFixture();
  try {
    await writeManifest(fx.projectDir, [
      {
        name: "alpha",
        host: "claude",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
    ]);
    const base = ["--home", fx.home, "--project", fx.projectDir];

    const planned = await runCli(["plan", ...base, "--json"], fx.dataDir);
    assert.equal(planned.code, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout) as PlacementPlan;
    assert.equal(plan.blocked, false);
    assert.equal(plan.items[0]?.action, "link");

    const applied = await runCli(["apply", ...base], fx.dataDir);
    assert.equal(applied.code, 0, applied.stderr);
    assert.match(applied.stdout, /receipt:/);
    const target = join(fx.projectDir, ".claude", "skills", "alpha");
    assert.equal((await hashTree(target)).hash, fx.alphaHash);

    const status = await runCli(
      ["status", "--home", fx.home, "--json"],
      fx.dataDir,
    );
    assert.equal(status.code, 0, status.stderr);
    const state = JSON.parse(status.stdout) as { receiptCount: number };
    assert.equal(state.receiptCount, 1);

    const rolled = await runCli(["rollback"], fx.dataDir);
    assert.equal(rolled.code, 0, rolled.stderr);
    assert.match(rolled.stdout, /1 removed/);
    await assert.rejects(stat(target));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli apply on a blocked plan exits 1 and writes nothing", async () => {
  const fx = await makeFixture();
  try {
    await put(
      join(fx.projectDir, ".claude", "skills", "delta", "SKILL.md"),
      "# delta hand-edited\n",
    );
    await writeManifest(fx.projectDir, [
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);

    const applied = await runCli(
      ["apply", "--home", fx.home, "--project", fx.projectDir],
      fx.dataDir,
    );
    assert.equal(applied.code, 1);
    assert.match(applied.stderr, /blocked/);
    assert.equal(
      await readFile(
        join(fx.projectDir, ".claude", "skills", "delta", "SKILL.md"),
        "utf8",
      ),
      "# delta hand-edited\n",
    );
    await assert.rejects(access(join(fx.dataDir, "receipts")));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan --adopt-conflicts adopts the occupied copy as a Fork", async () => {
  const fx = await makeFixture();
  try {
    await put(
      join(fx.projectDir, ".claude", "skills", "delta", "SKILL.md"),
      "# delta hand-edited\n",
    );
    await writeManifest(fx.projectDir, [
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);

    const planned = await runCli(
      [
        "plan",
        "--home",
        fx.home,
        "--project",
        fx.projectDir,
        "--adopt-conflicts",
        "--json",
      ],
      fx.dataDir,
    );
    assert.equal(planned.code, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout) as PlacementPlan;
    assert.equal(plan.blocked, false);
    assert.equal(plan.items[0]?.action, "no-op");

    const manifest = JSON.parse(
      await readFile(join(fx.projectDir, ".skill-manager.json"), "utf8"),
    ) as { entries: { revisionHash: string; forkOf?: string }[] };
    const entry = manifest.entries[0];
    assert.ok(entry);
    assert.notEqual(entry.revisionHash, fx.deltaHash);
    assert.equal(entry.forkOf, fx.deltaHash);
    await access(join(fx.dataDir, "snapshots", entry.revisionHash, "SKILL.md"));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});
