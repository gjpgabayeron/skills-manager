import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { formatPlanHuman } from "../../src/cli/format.js";
import type { PlacementPlan } from "../../src/core/plan.js";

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

test("cli doctor JSON carries projection scope and manifest path per host (SM-001)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-doctor-scope-"));
  try {
    const home = join(root, "home");
    const dataDir = join(root, "data");
    const project = join(root, "project");
    const library = join(home, ".agents", "skills");
    await put(
      join(library, "alpha", "SKILL.md"),
      "---\nname: alpha\ndescription: a\n---\n",
    );
    await put(
      join(library, "beta", "SKILL.md"),
      "---\nname: beta\ndescription: b\n---\n",
    );
    const globalManifestPath = join(dataDir, "manifest.json");
    const projectManifestPath = join(project, ".skill-manager.json");
    await put(
      globalManifestPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            name: "alpha",
            host: "claude",
            mode: "link",
            revisionHash: "a".repeat(64),
          },
        ],
      }),
    );
    await put(
      projectManifestPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            name: "beta",
            host: "claude",
            mode: "link",
            revisionHash: "b".repeat(64),
          },
          {
            name: "ghost",
            host: "claude",
            mode: "link",
            revisionHash: "c".repeat(64),
          },
        ],
      }),
    );

    const res = runCli(
      ["doctor", "--home", home, "--project", project, "--json"],
      dataDir,
    );
    assert.equal(res.code, 0, res.stderr);
    const report = JSON.parse(res.stdout) as {
      healthy: boolean;
      budget: Array<{
        hostId: string;
        scope?: string;
        manifestPath?: string;
        unreadableSkills: string[];
      }>;
    };
    assert.equal(report.healthy, true);
    assert.deepEqual(
      report.budget.map((b) => [b.hostId, b.scope, b.manifestPath]),
      [
        ["claude", "global", globalManifestPath],
        ["claude", "project", projectManifestPath],
      ],
    );
    assert.deepEqual(report.budget[1]?.unreadableSkills, ["ghost"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("plan formatter labels shared-root items only (host SM-006)", () => {
  const plan: PlacementPlan = {
    scope: "project",
    items: [
      {
        name: "codex-only",
        host: "codex",
        scope: "project",
        mode: "link",
        action: "link",
        sourcePath: null,
        targetPath: "/p/.agents/skills/codex-only",
        root: "/p/.agents/skills",
        revisionHash: "a".repeat(64),
        existing: "absent",
        reason: "target absent; create linked placement",
        sharedRoot: true,
        libraryMembership: false,
      },
      {
        name: "local-only",
        host: "claude",
        scope: "project",
        mode: "link",
        action: "link",
        sourcePath: null,
        targetPath: "/p/.claude/skills/local-only",
        root: "/p/.claude/skills",
        revisionHash: "b".repeat(64),
        existing: "absent",
        reason: "target absent; create linked placement",
        sharedRoot: false,
        libraryMembership: false,
      },
    ],
    summary: { link: 2, copy: 0, noop: 0, conflict: 0, total: 2 },
    blocked: false,
  };
  const human = formatPlanHuman(plan, []);
  const lines = human.split("\n");
  const sharedLine = lines.find((line) => line.includes("codex-only")) ?? "";
  const localLine = lines.find((line) => line.includes("local-only")) ?? "";
  assert.match(sharedLine, /\[shared root: all-or-nothing\]/);
  assert.doesNotMatch(localLine, /\[shared root: all-or-nothing\]/);
  assert.equal(human.match(/\[shared root: all-or-nothing\]/g)?.length, 1);
});
