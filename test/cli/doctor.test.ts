import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], dataDir: string): CliResult {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, PRISMCTL_HOME: dataDir },
  });
  return {
    code: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

test("cli doctor exits 0 when healthy and 1 with findings", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-doctor-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  const library = join(home, ".agents", "skills");
  await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
  await mkdir(join(home, ".claude", "skills"), { recursive: true });
  await symlink(
    join(library, "alpha"),
    join(home, ".claude", "skills", "alpha"),
    process.platform === "win32" ? "junction" : "dir",
  );

  const ok = runCli(["doctor", "--home", home, "--json"], dataDir);
  assert.equal(ok.code, 0, ok.stderr);
  const okReport = JSON.parse(ok.stdout) as { healthy: boolean };
  assert.equal(okReport.healthy, true);

  // Seed a broken junction; doctor must report it and exit 1.
  await mkdir(join(home, ".cursor", "skills"), { recursive: true });
  await symlink(
    join(root, "missing-target"),
    join(home, ".cursor", "skills", "gamma"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const bad = runCli(["doctor", "--home", home], dataDir);
  assert.equal(bad.code, 1, bad.stdout);
  assert.match(bad.stdout, /broken-link/);
  assert.match(bad.stdout, /snapshot store:/);
});
