import assert from "node:assert/strict";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { runDoctor } from "../../src/core/doctor.js";
import { hashTree } from "../../src/core/hash.js";
import { buildPlacementPlan } from "../../src/core/plan.js";
import {
  applyPlacementPlan,
  rollbackReceipt,
} from "../../src/core/receipts.js";
import { scanLibrary } from "../../src/core/scan.js";
import { readJournalEntries } from "../../src/state/journal.js";
import { getStatePaths } from "../../src/state/paths.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function link(target: string, linkPath: string): Promise<void> {
  await mkdir(join(linkPath, ".."), { recursive: true });
  await symlink(
    target,
    linkPath,
    process.platform === "win32" ? "junction" : "dir",
  );
}

test("doctor reports broken, stale, drifted, diverged, and budget in one run (SC-005)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-"));
  const home = join(root, "home");
  const library = join(home, ".agents", "skills");
  const project = join(root, "project");
  const paths = getStatePaths(join(root, "data"));

  // Library skills.
  await put(join(library, "alpha", "SKILL.md"), "# alpha v1\n");
  await put(join(library, "beta", "SKILL.md"), "# beta v1\n");
  await put(join(library, "gamma", "SKILL.md"), "# gamma\n");
  await put(join(library, "delta", "SKILL.md"), "# delta library\n");
  // Budget-seeded skills: 10 x ~900-char descriptions overflow Claude's 8000.
  const budgetNames: string[] = [];
  for (let i = 0; i < 10; i++) {
    const name = `s${String(i).padStart(2, "0")}`;
    budgetNames.push(name);
    await put(
      join(library, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${"d".repeat(900)}\n---\n# ${name}\n`,
    );
  }
  await put(
    join(project, ".skill-manager.json"),
    JSON.stringify({
      version: 1,
      entries: budgetNames.map((name) => ({
        name,
        host: "claude",
        mode: "link",
        revisionHash: "a".repeat(64),
      })),
    }),
  );

  // Drifted linked placement: linked source edited externally after linking.
  const alphaSource = join(root, "alpha-source");
  await put(join(alphaSource, "SKILL.md"), "# alpha v1\n");
  await link(alphaSource, join(home, ".claude", "skills", "alpha"));
  await put(join(alphaSource, "SKILL.md"), "# alpha hand-edited\n");

  // Stale copy: a real managed copy placement for beta, then Library moves on.
  const betaHash = (await hashTree(join(library, "beta"))).hash;
  const plan = await buildPlacementPlan({
    manifest: {
      version: 1,
      entries: [
        {
          name: "beta",
          host: "opencode",
          mode: "copy",
          revisionHash: betaHash,
        },
      ],
    },
    libraryEntries: await scanLibrary(library),
    homeDir: home,
    scope: "global",
    paths,
  });
  await applyPlacementPlan(plan, paths);
  await put(join(library, "beta", "SKILL.md"), "# beta v2\n");

  // Broken junction for gamma.
  await link(
    join(root, "missing-target"),
    join(home, ".cursor", "skills", "gamma"),
  );

  // Diverged unmanaged copy of delta.
  await put(
    join(home, ".cursor", "skills", "delta", "SKILL.md"),
    "# delta other\n",
  );

  const report = await runDoctor({
    homeDir: home,
    libraryDir: library,
    paths,
    projectDir: project,
  });

  assert.equal(report.healthy, false);
  const kinds = new Set(report.findings.map((f) => f.kind));
  assert.ok(
    kinds.has("broken-link"),
    `missing broken-link: ${[...kinds].join(", ")}`,
  );
  assert.ok(
    kinds.has("stale-copy"),
    `missing stale-copy: ${[...kinds].join(", ")}`,
  );
  assert.ok(
    kinds.has("drifted-linked"),
    `missing drifted-linked: ${[...kinds].join(", ")}`,
  );
  assert.ok(
    kinds.has("diverged-copy"),
    `missing diverged-copy: ${[...kinds].join(", ")}`,
  );
  assert.ok(report.summary.budgetOverruns >= 1, "expected a budget overrun");

  const drift = report.findings.find((f) => f.kind === "drifted-linked");
  assert.ok(drift?.snapshotDir, "drifted edit must be snapshotted (FR-022)");
  assert.equal((await hashTree(drift.snapshotDir)).hash, drift.currentHash);
  // Doctor never touches placements (FR-023): drifted source and the
  // unmanaged diverged copy keep their content.
  assert.equal(
    await readFile(join(alphaSource, "SKILL.md"), "utf8"),
    "# alpha hand-edited\n",
  );
  assert.equal(
    await readFile(
      join(home, ".cursor", "skills", "delta", "SKILL.md"),
      "utf8",
    ),
    "# delta other\n",
  );
  assert.ok(report.snapshotStore.count >= 1);
  assert.ok(report.snapshotStore.totalBytes > 0);
});

test("doctor reports a healthy fixture as healthy", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-ok-"));
  const home = join(root, "home");
  const library = join(home, ".agents", "skills");
  await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
  await link(join(library, "alpha"), join(home, ".claude", "skills", "alpha"));

  const report = await runDoctor({
    homeDir: home,
    libraryDir: library,
    paths: getStatePaths(join(root, "data")),
  });
  assert.equal(report.healthy, true);
  assert.equal(report.findings.length, 0);
  assert.equal(report.summary.totalFindings, 0);
  await access(library); // sanity: fixture still intact
});

test("doctor drift snapshots are idempotent across runs (SM-005)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-idem-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const paths = getStatePaths(join(root, "data"));
    await put(join(library, "alpha", "SKILL.md"), "# alpha v1\n");
    const alphaSource = join(root, "alpha-source");
    await put(join(alphaSource, "SKILL.md"), "# alpha v1\n");
    await link(alphaSource, join(home, ".claude", "skills", "alpha"));
    await put(join(alphaSource, "SKILL.md"), "# alpha hand-edited\n");

    const first = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
    });
    assert.equal(first.summary.driftedLinked, 1);
    const second = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
    });
    assert.equal(second.summary.driftedLinked, 1);
    const driftEntries = (await readJournalEntries(paths)).filter(
      (entry) => entry["type"] === "doctor-drift-snapshot",
    );
    assert.equal(driftEntries.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("doctor passes projection scope, manifest path, and host listing fields to budget estimates", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-budget-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const project = join(root, "project");
    const dataDir = join(root, "data");
    const paths = getStatePaths(dataDir);
    const globalManifestPath = join(dataDir, "manifest.json");
    const projectManifestPath = join(project, ".skill-manager.json");

    await put(
      join(library, "claude-global", "SKILL.md"),
      `---\nname: claude-global\ndescription: ${"d".repeat(1000)}\n` +
        `when_to_use: ${"w".repeat(600)}\n---\n`,
    );
    await put(
      join(library, "claude-project", "SKILL.md"),
      "---\nname: claude-project\ndescription: short\n---\n",
    );
    await put(
      join(library, "codex-skill", "SKILL.md"),
      `---\nname: codex-skill\ndescription: ${"d".repeat(9000)}\n---\n`,
    );
    await put(
      join(library, "opencode-skill", "SKILL.md"),
      `---\nname: opencode-skill\ndescription: ${"o".repeat(10)}\n---\n`,
    );
    await put(
      globalManifestPath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            name: "claude-global",
            host: "claude",
            mode: "link",
            revisionHash: "a".repeat(64),
          },
          {
            name: "codex-skill",
            host: "codex",
            mode: "link",
            revisionHash: "b".repeat(64),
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
            name: "claude-project",
            host: "claude",
            mode: "link",
            revisionHash: "c".repeat(64),
          },
          {
            name: "opencode-skill",
            host: "opencode",
            mode: "link",
            revisionHash: "d".repeat(64),
          },
        ],
      }),
    );

    const report = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
      projectDir: project,
    });

    assert.deepEqual(
      report.budget.map((b) => `${String(b.scope)}:${b.hostId}`),
      ["global:claude", "global:codex", "project:claude", "project:opencode"],
    );
    const findEstimate = (scope: string, hostId: string) => {
      const estimate = report.budget.find(
        (b) => b.scope === scope && b.hostId === hostId,
      );
      assert.ok(estimate, `missing ${scope}/${hostId} budget estimate`);
      return estimate;
    };

    const claudeGlobal = findEstimate("global", "claude");
    assert.equal(claudeGlobal.manifestPath, globalManifestPath);
    assert.deepEqual(claudeGlobal.listedFields, [
      "name",
      "description",
      "whenToUse",
    ]);
    assert.equal(
      claudeGlobal.totalChars,
      "claude-global".length + 1000 + 600 + 4,
    );
    assert.deepEqual(claudeGlobal.entriesOverCap, ["claude-global"]);

    const codexGlobal = findEstimate("global", "codex");
    assert.equal(codexGlobal.manifestPath, globalManifestPath);
    assert.deepEqual(codexGlobal.listedFields, ["name", "location"]);
    assert.equal(
      codexGlobal.totalChars,
      "codex-skill".length + join(library, "codex-skill").length + 4,
    );
    assert.equal(codexGlobal.overBudget, false);
    assert.deepEqual(codexGlobal.entriesOverCap, []);

    const claudeProject = findEstimate("project", "claude");
    assert.equal(claudeProject.manifestPath, projectManifestPath);
    assert.equal(claudeProject.totalChars, "claude-project".length + 5 + 4);

    const opencodeProject = findEstimate("project", "opencode");
    assert.equal(opencodeProject.manifestPath, projectManifestPath);
    assert.deepEqual(opencodeProject.listedFields, [
      "skillId",
      "name",
      "description",
    ]);
    assert.equal(
      opencodeProject.totalChars,
      "opencode-skill".length * 2 + 10 + 4,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("doctor marks missing SKILL.md as unreadable on budget estimates (SM-005)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-unreadable-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const project = join(root, "project");
    const paths = getStatePaths(join(root, "data"));
    await put(
      join(library, "present", "SKILL.md"),
      "---\nname: present\ndescription: ok\n---\n",
    );
    await put(
      join(project, ".skill-manager.json"),
      JSON.stringify({
        version: 1,
        entries: [
          {
            name: "present",
            host: "claude",
            mode: "link",
            revisionHash: "a".repeat(64),
          },
          {
            name: "missing",
            host: "claude",
            mode: "link",
            revisionHash: "b".repeat(64),
          },
        ],
      }),
    );

    const report = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
      projectDir: project,
    });
    assert.equal(report.budget.length, 1);
    const estimate = report.budget[0];
    assert.ok(estimate);
    assert.equal(estimate.skillCount, 2);
    assert.deepEqual(estimate.unreadableSkills, ["missing"]);
    assert.equal(
      estimate.totalChars,
      "present".length + 2 + 4 + ("missing".length + 4),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("doctor stops treating rolled-back copies as owned (SM-002)", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-doctor-rollback-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const paths = getStatePaths(join(root, "data"));
    await put(join(library, "beta", "SKILL.md"), "# beta v1\n");
    const betaHash = (await hashTree(join(library, "beta"))).hash;
    const plan = await buildPlacementPlan({
      manifest: {
        version: 1,
        entries: [
          {
            name: "beta",
            host: "opencode",
            mode: "copy",
            revisionHash: betaHash,
          },
        ],
      },
      libraryEntries: await scanLibrary(library),
      homeDir: home,
      scope: "global",
      paths,
    });
    const receipt = await applyPlacementPlan(plan, paths);

    // Library moves on: the managed copy is stale.
    await put(join(library, "beta", "SKILL.md"), "# beta v2\n");
    const staleReport = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
    });
    assert.equal(
      staleReport.findings.find((f) => f.name === "beta")?.kind,
      "stale-copy",
    );

    // Roll back, then an unmanaged copy lands at the same path: doctor
    // must call it diverged, not stale (the receipt no longer owns it).
    await rollbackReceipt(receipt, paths);
    await put(
      join(home, ".config", "opencode", "skills", "beta", "SKILL.md"),
      "# beta unmanaged\n",
    );
    const afterReport = await runDoctor({
      homeDir: home,
      libraryDir: library,
      paths,
    });
    const finding = afterReport.findings.find((f) => f.name === "beta");
    assert.equal(finding?.kind, "diverged-copy");
    assert.equal(finding?.recordedHash, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
