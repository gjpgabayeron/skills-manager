import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashTree } from "../../src/core/hash.js";
import type { PrismManifest } from "../../src/core/manifest.js";
import { buildPlacementPlan } from "../../src/core/plan.js";
import {
  applyPlacementPlan,
  findLatestReceipt,
  rollbackReceipt,
} from "../../src/core/receipts.js";
import { scanLibrary } from "../../src/core/scan.js";
import { getStatePaths, type StatePaths } from "../../src/state/paths.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function treeDigest(roots: string[]): Promise<string> {
  const lines: string[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        lines.push(`${relPath} -> ${await readlink(full)}`);
      } else if (entry.isDirectory()) {
        await walk(full, relPath);
      } else if (entry.isFile()) {
        const digest = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
        lines.push(`${relPath} ${digest}`);
      }
    }
  }
  for (const [index, root] of roots.entries()) {
    await walk(root, `r${String(index)}`);
  }
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

interface Fixture {
  root: string;
  home: string;
  projectDir: string;
  paths: StatePaths;
  alphaHash: string;
}

async function makeFixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "prismctl-receipts-"));
  const home = join(root, "home");
  const library = join(home, ".agents", "skills");
  await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
  await put(join(library, "beta", "SKILL.md"), "# beta\n");
  const projectDir = join(root, "proj");
  await mkdir(projectDir, { recursive: true });
  const entries = await scanLibrary(library);
  const alpha = entries.find((e) => e.name === "alpha");
  assert.ok(alpha);
  return {
    root,
    home,
    projectDir,
    paths: getStatePaths(join(root, "data")),
    alphaHash: alpha.hash,
  };
}

function manifestFor(fixture: Fixture, betaHash: string): PrismManifest {
  return {
    version: 1,
    entries: [
      {
        name: "alpha",
        host: "claude",
        mode: "link",
        revisionHash: fixture.alphaHash,
      },
      { name: "beta", host: "opencode", mode: "copy", revisionHash: betaHash },
    ],
  };
}

test("apply then rollback restores the fixture tree exactly (SC-004)", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    const library = join(home, ".agents", "skills");
    const entries = await scanLibrary(library);
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);

    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    assert.equal(plan.blocked, false);

    const before = await treeDigest([home, projectDir]);
    const receipt = await applyPlacementPlan(plan, paths);
    assert.equal(receipt.status, "complete");

    const alphaTarget = join(projectDir, ".claude", "skills", "alpha");
    const betaTarget = join(projectDir, ".opencode", "skills", "beta");
    assert.equal((await hashTree(alphaTarget)).hash, fixture.alphaHash);
    assert.equal((await hashTree(betaTarget)).hash, beta.hash);

    const latest = await findLatestReceipt(paths);
    assert.equal(latest?.id, receipt.id);

    const result = await rollbackReceipt(receipt, paths);
    assert.equal(result.summary.removed, 2);
    await assert.rejects(stat(alphaTarget));
    await assert.rejects(stat(betaTarget));
    assert.equal(await treeDigest([home, projectDir]), before);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("blocked plan applies nothing, not even the data directory (SC-002)", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    await put(
      join(projectDir, ".claude", "skills", "alpha", "SKILL.md"),
      "# unmanaged alpha\n",
    );
    const entries = await scanLibrary(join(home, ".agents", "skills"));
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);
    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    assert.equal(plan.blocked, true);

    const before = await treeDigest([home, projectDir]);
    await assert.rejects(applyPlacementPlan(plan, paths), /blocked/);
    assert.equal(await treeDigest([home, projectDir]), before);
    await assert.rejects(access(paths.dataDir));
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("rollback leaves drifted placements untouched and removes the rest", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    const entries = await scanLibrary(join(home, ".agents", "skills"));
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);
    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    const receipt = await applyPlacementPlan(plan, paths);

    // Drift the copy placement after apply.
    const betaTarget = join(projectDir, ".opencode", "skills", "beta");
    await writeFile(join(betaTarget, "SKILL.md"), "# beta drifted\n");

    const result = await rollbackReceipt(receipt, paths);
    assert.equal(result.summary.removed, 1);
    assert.equal(result.summary["skipped-drifted"], 1);

    const alphaTarget = join(projectDir, ".claude", "skills", "alpha");
    await assert.rejects(stat(alphaTarget));
    assert.equal(
      await readFile(join(betaTarget, "SKILL.md"), "utf8"),
      "# beta drifted\n",
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("partial apply records the failed placement and rollback removes what landed (SM-009)", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    const library = join(home, ".agents", "skills");
    const entries = await scanLibrary(library);
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);
    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    assert.equal(plan.blocked, false);

    // Force the second placement to fail mid-apply.
    await rm(join(library, "beta"), { recursive: true, force: true });
    await assert.rejects(
      applyPlacementPlan(plan, paths),
      /apply failed partway/,
    );

    const partial = await findLatestReceipt(paths);
    assert.equal(partial?.status, "partial");
    assert.equal(partial?.entries.length, 2);
    assert.equal(partial?.entries[0]?.name, "alpha");
    assert.equal(partial?.entries[0]?.created, true);
    assert.equal(partial?.entries[1]?.name, "beta");
    assert.equal(partial?.entries[1]?.created, false);

    // Rollback of the partial receipt removes what landed (alpha).
    const alphaTarget = join(projectDir, ".claude", "skills", "alpha");
    await access(alphaTarget);
    assert.ok(partial);
    const result = await rollbackReceipt(partial, paths);
    assert.equal(result.summary.removed, 1);
    await assert.rejects(stat(alphaTarget));
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("apply aborts when a target changed since planning instead of overwriting (SM-003)", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    const entries = await scanLibrary(join(home, ".agents", "skills"));
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);
    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    assert.equal(plan.blocked, false);

    // Unmanaged content arrives at the target after planning.
    const alphaPath = join(
      projectDir,
      ".claude",
      "skills",
      "alpha",
      "SKILL.md",
    );
    await put(alphaPath, "# arrived after planning\n");
    await assert.rejects(
      applyPlacementPlan(plan, paths),
      /apply failed partway/,
    );

    const partial = await findLatestReceipt(paths);
    assert.equal(partial?.status, "partial");
    const failed = partial?.entries.find((entry) => entry.name === "alpha");
    assert.equal(failed?.created, false);
    // The late-arriving content is untouched (FR-023).
    assert.equal(
      await readFile(alphaPath, "utf8"),
      "# arrived after planning\n",
    );
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("repeat rollback is a no-op report, not an error (SM-010)", async () => {
  const fixture = await makeFixture();
  try {
    const { home, projectDir, paths } = fixture;
    const entries = await scanLibrary(join(home, ".agents", "skills"));
    const beta = entries.find((e) => e.name === "beta");
    assert.ok(beta);
    const plan = await buildPlacementPlan({
      manifest: manifestFor(fixture, beta.hash),
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths,
    });
    const receipt = await applyPlacementPlan(plan, paths);

    const first = await rollbackReceipt(receipt, paths);
    assert.equal(first.summary.removed, 2);
    const second = await rollbackReceipt(receipt, paths);
    assert.equal(second.summary.removed, 0);
    assert.equal(second.summary["skipped-missing"], 2);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
