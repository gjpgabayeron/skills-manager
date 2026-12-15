import assert from "node:assert/strict";
import { execFile } from "node:child_process";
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
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ImportPlan } from "../../src/core/import-plan.js";

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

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
      const full = join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        await walk(full, relPath);
      } else if (entry.isFile()) {
        const content = await readFile(full);
        lines.push(
          `${relPath} ${createHash("sha256").update(content).digest("hex")}`,
        );
      }
    }
  }
  await walk(root, "");
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

test("cli import --json previews read-only and surfaces divergence", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-cli-home-"));
  try {
    await put(
      join(home, ".agents", "skills", "lib-skill", "SKILL.md"),
      "# library\n",
    );
    await put(
      join(home, ".codex", "skills", "lib-skill", "SKILL.md"),
      "# diverged\n",
    );

    const before = await treeDigest(home);
    const { stdout } = await execFileAsync(process.execPath, [
      cliPath,
      "import",
      "--home",
      home,
      "--json",
    ]);
    const after = await treeDigest(home);
    assert.equal(after, before, "cli import must perform zero writes");

    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.total, 1);
    assert.equal(plan.summary.conflict, 1);
    assert.equal(plan.items[0]?.action, "conflict");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("cli import --apply is refused until Phase 3", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-cli-apply-"));
  try {
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    await assert.rejects(
      execFileAsync(process.execPath, [
        cliPath,
        "import",
        "--home",
        home,
        "--apply",
      ]),
      (error: unknown) => {
        const err = error as {
          code?: unknown;
          stderr?: unknown;
          stdout?: unknown;
        };
        assert.equal(err.code, 2);
        const output = [err.stderr, err.stdout]
          .filter((v): v is string => typeof v === "string")
          .join("");
        assert.match(output, /Phase 3/);
        return true;
      },
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
