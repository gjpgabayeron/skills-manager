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
import { hashTree } from "../../src/core/hash.js";
import type { ImportPlan } from "../../src/core/import-plan.js";
import { appendJournalEntry } from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";

interface CliResult {
  stdout: string;
  stderr: string;
}

async function runCli(args: string[], dataDir: string): Promise<CliResult> {
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    [cliPath, ...args],
    { env: { ...process.env, PRISMCTL_HOME: dataDir } },
  );
  return { stdout, stderr };
}

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function writeReceiptFile(
  paths: ReturnType<typeof getStatePaths>,
  receiptId: string,
  entries: unknown[],
  status: "complete" | "partial" = "complete",
): Promise<void> {
  await mkdir(paths.receiptsDir, { recursive: true });
  await writeFile(
    join(paths.receiptsDir, `${receiptId}.json`),
    JSON.stringify({
      version: 1,
      id: receiptId,
      ts: "2026-12-16T00:00:00.000Z",
      scope: "global",
      status,
      warnings: [],
      entries,
    }),
  );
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
  const dataDir = await mkdtemp(join(tmpdir(), "prismctl-cli-home-data-"));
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
    const { stdout } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const after = await treeDigest(home);
    assert.equal(after, before, "cli import must perform zero writes");

    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.total, 1);
    assert.equal(plan.summary.conflict, 1);
    assert.equal(plan.items[0]?.action, "conflict");
  } finally {
    await rm(home, { recursive: true, force: true });
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("cli import --apply is refused until Phase 3", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-cli-apply-"));
  const dataDir = await mkdtemp(join(tmpdir(), "prismctl-cli-apply-data-"));
  try {
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    await assert.rejects(
      runCli(["import", "--home", home, "--apply"], dataDir),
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
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("cli import wires managed hashes from the journal", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-managed-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const skillDir = join(home, ".agents", "skills", "managed-skill");
    await put(join(skillDir, "SKILL.md"), "# managed\n");
    const hash = (await hashTree(skillDir)).hash;
    await appendJournalEntry(getStatePaths(dataDir), {
      type: "install",
      name: "managed-skill",
      hash,
    });

    const { stdout } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.alreadyManaged, 1);
    assert.equal(plan.items[0]?.action, "already-managed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import folds managed hashes from placement receipts", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-receipt-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const skillDir = join(home, ".agents", "skills", "receipt-skill");
    await put(join(skillDir, "SKILL.md"), "# receipt\n");
    const hash = (await hashTree(skillDir)).hash;
    const paths = getStatePaths(dataDir);
    await mkdir(paths.receiptsDir, { recursive: true });
    const receiptId = "receipt-1";
    await writeFile(
      join(paths.receiptsDir, `${receiptId}.json`),
      JSON.stringify({
        version: 1,
        id: receiptId,
        ts: "2026-12-16T00:00:00.000Z",
        scope: "global",
        status: "complete",
        warnings: [],
        entries: [
          {
            name: "receipt-skill",
            host: "claude",
            scope: "global",
            mode: "link",
            action: "link",
            targetPath: "/tmp/place",
            sourcePath: "/tmp/source",
            revisionHash: hash,
            before: { kind: "absent" },
            after: { kind: "link", hash },
            created: true,
          },
        ],
      }),
    );

    const { stdout } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.alreadyManaged, 1);
    assert.equal(plan.items[0]?.action, "already-managed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import reads project lock provenance ahead of the global lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-project-lock-"));
  const home = join(root, "home");
  const project = join(root, "project");
  const dataDir = join(root, "data");
  try {
    const skillDir = join(home, ".agents", "skills", "proj-skill");
    await put(join(skillDir, "SKILL.md"), "# proj\n");
    const hash = (await hashTree(skillDir)).hash;
    await put(
      join(home, ".agents", ".skill-lock.json"),
      JSON.stringify({
        version: 3,
        skills: {
          "proj-skill": {
            source: "global-source",
            commit: "old",
            skillFolderHash: "c".repeat(40),
          },
        },
      }),
    );
    await put(
      join(project, "skills-lock.json"),
      JSON.stringify({
        version: 2,
        skills: {
          "proj-skill": {
            source: "github:owner/repo",
            sourceType: "github",
            sourceUrl: "https://github.com/owner/repo",
            ref: "main",
            commit: "abc1234",
            skillPath: "skills/proj",
            computedHash: hash,
          },
        },
      }),
    );

    const { stdout } = await runCli(
      ["import", "--home", home, "--project", project, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    const item = plan.items.find((entry) => entry.name === "proj-skill");
    assert.equal(item?.provenance.manual, false);
    assert.equal(item?.provenance.source, "github:owner/repo");
    assert.equal(item?.provenance.ref, "main");
    assert.equal(item?.provenance.sourceUrl, "https://github.com/owner/repo");
    assert.equal(item?.provenance.skillPath, "skills/proj");
    assert.equal(item?.provenance.folderHashKind, "computed-hash");
    assert.equal(item?.provenance.folderHash, hash);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import ignores non-created and no-op receipt entries", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-receipt-noop-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const noopDir = join(home, ".agents", "skills", "noop-skill");
    const failedDir = join(home, ".agents", "skills", "failed-skill");
    await put(join(noopDir, "SKILL.md"), "# noop\n");
    await put(join(failedDir, "SKILL.md"), "# failed\n");
    const noopHash = (await hashTree(noopDir)).hash;
    const failedHash = (await hashTree(failedDir)).hash;
    const paths = getStatePaths(dataDir);
    await writeReceiptFile(paths, "receipt-noop", [
      {
        name: "noop-skill",
        host: "claude",
        scope: "global",
        mode: "link",
        action: "no-op",
        targetPath: "/tmp/noop-place",
        sourcePath: "/tmp/source",
        revisionHash: noopHash,
        before: { kind: "link", hash: noopHash },
        after: { kind: "link", hash: noopHash },
        created: false,
      },
    ]);
    await writeReceiptFile(
      paths,
      "receipt-failed",
      [
        {
          name: "failed-skill",
          host: "claude",
          scope: "global",
          mode: "link",
          action: "link",
          targetPath: "/tmp/failed-place",
          sourcePath: "/tmp/source",
          revisionHash: failedHash,
          before: { kind: "absent" },
          after: { kind: "absent" },
          created: false,
        },
      ],
      "partial",
    );

    const { stdout } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.alreadyManaged, 0);
    assert.equal(plan.summary.adopt, 2);
    assert.deepEqual(
      plan.items.map((item) => item.action),
      ["adopt", "adopt"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import ignores rolled-back receipt entries", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-receipt-rollback-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const removedDir = join(home, ".agents", "skills", "removed-skill");
    const legacyDir = join(home, ".agents", "skills", "legacy-skill");
    await put(join(removedDir, "SKILL.md"), "# removed\n");
    await put(join(legacyDir, "SKILL.md"), "# legacy\n");
    const removedHash = (await hashTree(removedDir)).hash;
    const legacyHash = (await hashTree(legacyDir)).hash;
    const paths = getStatePaths(dataDir);
    await writeReceiptFile(paths, "receipt-rolled", [
      {
        name: "removed-skill",
        host: "claude",
        scope: "global",
        mode: "link",
        action: "link",
        targetPath: "/tmp/removed-place",
        sourcePath: "/tmp/source",
        revisionHash: removedHash,
        before: { kind: "absent" },
        after: { kind: "link", hash: removedHash },
        created: true,
      },
    ]);
    await writeReceiptFile(paths, "receipt-legacy", [
      {
        name: "legacy-skill",
        host: "claude",
        scope: "global",
        mode: "link",
        action: "link",
        targetPath: "/tmp/legacy-place",
        sourcePath: "/tmp/source",
        revisionHash: legacyHash,
        before: { kind: "absent" },
        after: { kind: "link", hash: legacyHash },
        created: true,
      },
    ]);
    await appendJournalEntry(paths, {
      type: "rollback",
      receiptId: "receipt-rolled",
      removed: 1,
      drifted: 0,
      removedTargets: ["/tmp/removed-place"],
    });
    await appendJournalEntry(paths, {
      type: "rollback",
      receiptId: "receipt-legacy",
      removed: 1,
      drifted: 0,
    });

    const { stdout } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.alreadyManaged, 0);
    assert.equal(plan.summary.adopt, 2);
    assert.deepEqual(
      plan.items.map((item) => item.action),
      ["adopt", "adopt"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import skips malformed receipts and surfaces warnings", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-receipt-bad-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const skillDir = join(home, ".agents", "skills", "bad-receipt-skill");
    await put(join(skillDir, "SKILL.md"), "# skill\n");
    const paths = getStatePaths(dataDir);
    await mkdir(paths.receiptsDir, { recursive: true });
    await writeFile(
      join(paths.receiptsDir, "bad-json.json"),
      "{this is not json",
    );
    await writeReceiptFile(paths, "bad-hash", [
      {
        name: "bad-receipt-skill",
        host: "claude",
        scope: "global",
        mode: "link",
        action: "link",
        targetPath: "/tmp/place",
        sourcePath: "/tmp/source",
        before: { kind: "absent" },
        after: { kind: "link" },
        created: true,
      },
    ]);

    const { stdout, stderr } = await runCli(
      ["import", "--home", home, "--json"],
      dataDir,
    );
    const plan = JSON.parse(stdout) as ImportPlan;
    assert.equal(plan.summary.total, 1);
    assert.equal(plan.items[0]?.action, "adopt");
    assert.match(stderr, /skipping receipt bad-json:/);
    assert.match(stderr, /skipping receipt bad-hash entry 0:/);
    assert.match(stderr, /revisionHash is not a string/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli import human preview lists per-location paths and revision hashes", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-human-"));
  const home = join(root, "home");
  const dataDir = join(root, "data");
  try {
    const librarySkill = join(home, ".agents", "skills", "conflict-skill");
    const hostSkill = join(home, ".codex", "skills", "conflict-skill");
    await put(join(librarySkill, "SKILL.md"), "# library version\n");
    await put(join(hostSkill, "SKILL.md"), "# host version\n");
    const libraryHash = (await hashTree(librarySkill)).hash;
    const hostHash = (await hashTree(hostSkill)).hash;

    const { stdout } = await runCli(["import", "--home", home], dataDir);
    assert.match(stdout, /diverged/);
    assert.ok(stdout.includes(librarySkill));
    assert.ok(stdout.includes(hostSkill));
    assert.ok(stdout.includes(libraryHash.slice(0, 12)));
    assert.ok(stdout.includes(hostHash.slice(0, 12)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
