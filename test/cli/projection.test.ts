import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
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

interface ManifestEntryShape {
  name: string;
  host: string;
  mode: string;
  revisionHash: string;
  forkOf?: string;
}

interface ManifestShape {
  version: number;
  entries: ManifestEntryShape[];
}

async function writeManifest(
  projectDir: string,
  entries: unknown[],
): Promise<string> {
  await mkdir(projectDir, { recursive: true });
  const text = `${JSON.stringify({ version: 1, entries }, null, 2)}\n`;
  await writeFile(join(projectDir, ".skill-manager.json"), text);
  return text;
}

async function readManifest(projectDir: string): Promise<ManifestShape> {
  return JSON.parse(
    await readFile(join(projectDir, ".skill-manager.json"), "utf8"),
  ) as ManifestShape;
}

async function writeDataManifest(
  dataDir: string,
  entries: unknown[],
): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const text = `${JSON.stringify({ version: 1, entries }, null, 2)}\n`;
  await writeFile(join(dataDir, "manifest.json"), text);
}

interface ReceiptShape {
  status: string;
  entries: Array<{
    name: string;
    host: string;
    action: string;
    targetPath: string;
    created: boolean;
    before: { kind: string };
    after: { kind: string };
  }>;
}

async function readJournal(
  dataDir: string,
): Promise<Record<string, unknown>[]> {
  let raw: string;
  try {
    raw = await readFile(join(dataDir, "journal.jsonl"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return raw
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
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
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-projection-"));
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

async function occupyWithHandEdit(
  projectDir: string,
  name: string,
): Promise<void> {
  await put(
    join(projectDir, ".claude", "skills", name, "SKILL.md"),
    `# ${name} hand-edited\n`,
  );
}

async function createBrokenLink(
  root: string,
  projectDir: string,
  name: string,
): Promise<void> {
  await mkdir(join(projectDir, ".claude", "skills"), { recursive: true });
  await symlink(
    join(root, `missing-target-${name}`),
    join(projectDir, ".claude", "skills", name),
    process.platform === "win32" ? "junction" : "dir",
  );
}

type PlanJson = PlacementPlan & { notes?: string[] };

test("cli plan rejects invalid scope combinations with usage exit 2", async () => {
  const fx = await makeFixture();
  try {
    const neither = await runCli(["plan", "--home", fx.home], fx.dataDir);
    assert.equal(neither.code, 2);
    assert.match(neither.stderr, /requires --project <path> or --global/);

    const both = await runCli(
      ["plan", "--home", fx.home, "--project", fx.projectDir, "--global"],
      fx.dataDir,
    );
    assert.equal(both.code, 2);
    assert.match(both.stderr, /mutually exclusive/);

    const applyNeither = await runCli(["apply", "--home", fx.home], fx.dataDir);
    assert.equal(applyNeither.code, 2);
    assert.match(
      applyNeither.stderr,
      /apply requires --project <path> or --global/,
    );
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan rejects an invalid manifest and a missing library", async () => {
  const fx = await makeFixture();
  try {
    await mkdir(fx.projectDir, { recursive: true });
    await writeFile(join(fx.projectDir, ".skill-manager.json"), "{ not json\n");
    const badManifest = await runCli(
      ["plan", "--home", fx.home, "--project", fx.projectDir],
      fx.dataDir,
    );
    assert.equal(badManifest.code, 1);
    assert.match(badManifest.stderr, /manifest is not valid JSON/);
    assert.equal(badManifest.stdout, "");

    await writeManifest(fx.projectDir, []);
    const missingLibrary = join(fx.root, "no-such-library");
    const badLibrary = await runCli(
      [
        "plan",
        "--home",
        fx.home,
        "--project",
        fx.projectDir,
        "--library",
        missingLibrary,
      ],
      fx.dataDir,
    );
    assert.equal(badLibrary.code, 1);
    assert.match(badLibrary.stderr, /library not found:/);
    assert.match(badLibrary.stderr, /no-such-library/);
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan --adopt-conflicts skips non-directory conflicts without aborting", async () => {
  const fx = await makeFixture();
  try {
    await put(
      join(fx.projectDir, ".claude", "skills", "delta"),
      "not a directory\n",
    );
    const originalManifest = await writeManifest(fx.projectDir, [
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
    const plan = JSON.parse(planned.stdout) as PlanJson;
    assert.equal(plan.blocked, true);
    assert.equal(plan.summary.conflict, 1);
    const item = plan.items[0];
    assert.equal(item?.existing, "file");
    assert.equal(item?.action, "conflict");
    assert.match(item?.reason ?? "", /file \(not a directory\)/);
    assert.match(item?.reason ?? "", /remove it manually/);
    assert.doesNotMatch(item?.reason ?? "", /adopt as Fork/);
    assert.ok(
      plan.notes?.some(
        (note) => note.includes("cannot adopt delta") && note.includes("file"),
      ),
    );

    assert.equal(
      await readFile(join(fx.projectDir, ".skill-manager.json"), "utf8"),
      originalManifest,
    );
    await assert.rejects(access(join(fx.dataDir, "snapshots")));
    await assert.rejects(access(join(fx.dataDir, "journal.jsonl")));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan --adopt-conflicts adopts all directory conflicts idempotently", async () => {
  const fx = await makeFixture();
  try {
    await occupyWithHandEdit(fx.projectDir, "alpha");
    await occupyWithHandEdit(fx.projectDir, "delta");
    await writeManifest(fx.projectDir, [
      {
        name: "alpha",
        host: "claude",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);
    const base = ["--home", fx.home, "--project", fx.projectDir];

    const planned = await runCli(
      ["plan", ...base, "--adopt-conflicts", "--json"],
      fx.dataDir,
    );
    assert.equal(planned.code, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout) as PlanJson;
    assert.equal(plan.blocked, false);
    assert.equal(plan.summary.noop, 2);
    assert.equal(plan.notes?.length, 2);
    assert.ok(plan.notes?.some((note) => note.includes("adopted alpha")));
    assert.ok(plan.notes?.some((note) => note.includes("adopted delta")));

    const manifest = await readManifest(fx.projectDir);
    const alpha = manifest.entries.find((entry) => entry.name === "alpha");
    const delta = manifest.entries.find((entry) => entry.name === "delta");
    assert.ok(alpha);
    assert.ok(delta);
    assert.notEqual(alpha.revisionHash, fx.alphaHash);
    assert.equal(alpha.forkOf, fx.alphaHash);
    assert.notEqual(delta.revisionHash, fx.deltaHash);
    assert.equal(delta.forkOf, fx.deltaHash);
    await access(join(fx.dataDir, "snapshots", alpha.revisionHash, "SKILL.md"));
    await access(join(fx.dataDir, "snapshots", delta.revisionHash, "SKILL.md"));

    const journal = await readJournal(fx.dataDir);
    const adoptEntries = journal.filter(
      (entry) => entry["type"] === "fork-adopt",
    );
    assert.equal(adoptEntries.length, 2);
    const adoptedNames = new Set(adoptEntries.map((entry) => entry["name"]));
    assert.deepEqual(adoptedNames, new Set(["alpha", "delta"]));

    const projectFiles = await readdir(fx.projectDir);
    assert.ok(
      projectFiles.every((name) => !name.includes(".tmp")),
      `leftover temp file in ${projectFiles.join(", ")}`,
    );

    const manifestBeforeSecond = await readFile(
      join(fx.projectDir, ".skill-manager.json"),
      "utf8",
    );
    const second = await runCli(
      ["plan", ...base, "--adopt-conflicts", "--json"],
      fx.dataDir,
    );
    assert.equal(second.code, 0, second.stderr);
    const secondPlan = JSON.parse(second.stdout) as PlanJson;
    assert.equal(secondPlan.blocked, false);
    assert.deepEqual(secondPlan.notes, []);
    assert.equal(
      await readFile(join(fx.projectDir, ".skill-manager.json"), "utf8"),
      manifestBeforeSecond,
    );
    assert.equal(
      (await readJournal(fx.dataDir)).filter(
        (entry) => entry["type"] === "fork-adopt",
      ).length,
      2,
    );
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan --adopt-conflicts adopts available conflicts and notes broken links", async () => {
  const fx = await makeFixture();
  try {
    await occupyWithHandEdit(fx.projectDir, "alpha");
    await createBrokenLink(fx.root, fx.projectDir, "delta");
    await writeManifest(fx.projectDir, [
      {
        name: "alpha",
        host: "claude",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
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
    const plan = JSON.parse(planned.stdout) as PlanJson;
    assert.equal(plan.blocked, true);
    const byName = new Map(plan.items.map((item) => [item.name, item]));
    assert.equal(byName.get("alpha")?.action, "no-op");
    const deltaItem = byName.get("delta");
    assert.equal(deltaItem?.action, "conflict");
    assert.match(deltaItem?.reason ?? "", /broken link/);
    assert.doesNotMatch(deltaItem?.reason ?? "", /adopt as Fork/);
    assert.ok(plan.notes?.some((note) => note.includes("adopted alpha")));
    assert.ok(
      plan.notes?.some(
        (note) =>
          note.includes("cannot adopt delta") && note.includes("broken link"),
      ),
    );

    const manifest = await readManifest(fx.projectDir);
    const alpha = manifest.entries.find((entry) => entry.name === "alpha");
    const delta = manifest.entries.find((entry) => entry.name === "delta");
    assert.ok(alpha);
    assert.ok(delta);
    assert.equal(alpha.forkOf, fx.alphaHash);
    assert.notEqual(alpha.revisionHash, fx.alphaHash);
    assert.equal(delta.revisionHash, fx.deltaHash);
    assert.equal(delta.forkOf, undefined);
    await access(join(fx.dataDir, "snapshots", alpha.revisionHash, "SKILL.md"));
    const adoptEntries = (await readJournal(fx.dataDir)).filter(
      (entry) => entry["type"] === "fork-adopt",
    );
    assert.equal(adoptEntries.length, 1);
    assert.equal(adoptEntries[0]?.["name"], "alpha");
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli apply --adopt-conflicts refuses without mutating when conflicts remain", async () => {
  const fx = await makeFixture();
  try {
    await occupyWithHandEdit(fx.projectDir, "alpha");
    await createBrokenLink(fx.root, fx.projectDir, "delta");
    const originalManifest = await writeManifest(fx.projectDir, [
      {
        name: "alpha",
        host: "claude",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);

    const applied = await runCli(
      [
        "apply",
        "--home",
        fx.home,
        "--project",
        fx.projectDir,
        "--adopt-conflicts",
        "--json",
      ],
      fx.dataDir,
    );
    assert.equal(applied.code, 1);
    assert.match(
      applied.stderr,
      /plan blocked by \d+ conflict\(s\); nothing applied/,
    );
    const plan = JSON.parse(applied.stdout) as PlanJson;
    assert.equal(plan.blocked, true);
    assert.ok(
      plan.notes?.some(
        (note) =>
          note.includes("cannot adopt delta") && note.includes("broken link"),
      ),
    );
    assert.ok(
      plan.notes?.some((note) => note.includes("no conflicts were adopted")),
    );

    assert.equal(
      await readFile(join(fx.projectDir, ".skill-manager.json"), "utf8"),
      originalManifest,
    );
    await assert.rejects(access(join(fx.dataDir, "snapshots")));
    await assert.rejects(access(join(fx.dataDir, "journal.jsonl")));
    await assert.rejects(access(join(fx.dataDir, "receipts")));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli apply --adopt-conflicts refuses non-directory conflicts without mutation", async () => {
  const fx = await makeFixture();
  try {
    await put(
      join(fx.projectDir, ".claude", "skills", "delta"),
      "not a directory\n",
    );
    const originalManifest = await writeManifest(fx.projectDir, [
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);

    const applied = await runCli(
      [
        "apply",
        "--home",
        fx.home,
        "--project",
        fx.projectDir,
        "--adopt-conflicts",
        "--json",
      ],
      fx.dataDir,
    );
    assert.equal(applied.code, 1);
    assert.match(
      applied.stderr,
      /plan blocked by 1 conflict\(s\); nothing applied/,
    );
    const plan = JSON.parse(applied.stdout) as PlanJson;
    assert.equal(plan.blocked, true);
    assert.ok(
      plan.notes?.some(
        (note) => note.includes("cannot adopt delta") && note.includes("file"),
      ),
    );
    assert.equal(
      await readFile(join(fx.projectDir, ".skill-manager.json"), "utf8"),
      originalManifest,
    );
    await assert.rejects(access(join(fx.dataDir, "snapshots")));
    await assert.rejects(access(join(fx.dataDir, "journal.jsonl")));
    await assert.rejects(access(join(fx.dataDir, "receipts")));
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli apply --adopt-conflicts adopts and applies when all conflicts are adoptable", async () => {
  const fx = await makeFixture();
  try {
    await occupyWithHandEdit(fx.projectDir, "delta");
    await writeManifest(fx.projectDir, [
      {
        name: "delta",
        host: "claude",
        mode: "link",
        revisionHash: fx.deltaHash,
      },
    ]);

    const applied = await runCli(
      [
        "apply",
        "--home",
        fx.home,
        "--project",
        fx.projectDir,
        "--adopt-conflicts",
        "--json",
      ],
      fx.dataDir,
    );
    assert.equal(applied.code, 0, applied.stderr);
    const receipt = JSON.parse(applied.stdout) as {
      status: string;
      notes?: string[];
    };
    assert.equal(receipt.status, "complete");
    assert.ok(receipt.notes?.some((note) => note.includes("adopted delta")));

    const manifest = await readManifest(fx.projectDir);
    const entry = manifest.entries[0];
    assert.ok(entry);
    assert.notEqual(entry.revisionHash, fx.deltaHash);
    assert.equal(entry.forkOf, fx.deltaHash);
    await access(join(fx.dataDir, "snapshots", entry.revisionHash, "SKILL.md"));
    const adoptEntries = (await readJournal(fx.dataDir)).filter(
      (journalEntry) => journalEntry["type"] === "fork-adopt",
    );
    assert.equal(adoptEntries.length, 1);
    assert.equal(adoptEntries[0]?.["name"], "delta");
    const receipts = await readdir(join(fx.dataDir, "receipts"));
    assert.equal(receipts.length, 1);
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli apply global codex membership no-op records created false and leaves Library untouched", async () => {
  const fx = await makeFixture();
  try {
    await writeDataManifest(fx.dataDir, [
      {
        name: "renamed-in-manifest",
        host: "codex",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
    ]);
    const target = join(fx.home, ".agents", "skills", "renamed-in-manifest");
    const libraryDir = join(fx.home, ".agents", "skills");
    const beforeLibrary = (await readdir(libraryDir)).sort();

    const applied = await runCli(
      ["apply", "--home", fx.home, "--global", "--json"],
      fx.dataDir,
    );
    assert.equal(applied.code, 0, applied.stderr);
    const receipt = JSON.parse(applied.stdout) as ReceiptShape;
    assert.equal(receipt.status, "complete");
    assert.equal(receipt.entries.length, 1);
    const entry = receipt.entries[0];
    assert.ok(entry);
    assert.equal(entry.name, "renamed-in-manifest");
    assert.equal(entry.host, "codex");
    assert.equal(entry.action, "no-op");
    assert.equal(entry.created, false);
    assert.equal(entry.targetPath, target);
    assert.equal(entry.before.kind, "absent");
    assert.equal(entry.after.kind, "absent");
    await assert.rejects(access(target));
    assert.deepEqual((await readdir(libraryDir)).sort(), beforeLibrary);
    assert.equal((await readdir(join(fx.dataDir, "receipts"))).length, 1);
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan and apply global codex honor a non-default --library path", async () => {
  const fx = await makeFixture();
  try {
    const customLibrary = join(fx.root, "custom-library");
    await put(join(customLibrary, "alpha", "SKILL.md"), "# alpha\n");
    const target = join(fx.home, ".agents", "skills", "renamed-in-manifest");
    await writeDataManifest(fx.dataDir, [
      {
        name: "renamed-in-manifest",
        host: "codex",
        mode: "link",
        revisionHash: fx.alphaHash,
      },
    ]);
    const args = ["--home", fx.home, "--global", "--library", customLibrary];

    const planned = await runCli(["plan", ...args, "--json"], fx.dataDir);
    assert.equal(planned.code, 0, planned.stderr);
    const plan = JSON.parse(planned.stdout) as PlanJson;
    assert.equal(plan.blocked, false);
    assert.equal(plan.items.length, 1);
    const plannedItem = plan.items[0];
    assert.equal(plannedItem?.action, "link");
    assert.equal(plannedItem?.libraryMembership, false);
    assert.equal(plannedItem?.targetPath, target);
    await assert.rejects(access(target));

    const applied = await runCli(["apply", ...args, "--json"], fx.dataDir);
    assert.equal(applied.code, 0, applied.stderr);
    const receipt = JSON.parse(applied.stdout) as ReceiptShape;
    assert.equal(receipt.status, "complete");
    assert.equal(receipt.entries.length, 1);
    const entry = receipt.entries[0];
    assert.ok(entry);
    assert.equal(entry.action, "link");
    assert.equal(entry.created, true);
    assert.equal(entry.targetPath, target);
    await access(join(target, "SKILL.md"));
    assert.equal((await hashTree(target)).hash, fx.alphaHash);
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});

test("cli plan help documents mutating adoption and blocked-plan exit 0", async () => {
  const fx = await makeFixture();
  try {
    const result = await runCli(["plan", "--help"], fx.dataDir);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /read-only unless\s+--adopt-conflicts/);
    assert.match(result.stdout, /exits 0 even when blocked/);
    assert.match(result.stdout, /rewrites the\s+manifest/);
  } finally {
    await rm(fx.root, { recursive: true, force: true });
  }
});
