import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PrismManifest } from "../../src/core/manifest.js";
import { buildPlacementPlan } from "../../src/core/plan.js";
import { scanLibrary } from "../../src/core/scan.js";
import { getStatePaths } from "../../src/state/paths.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

test("plan classifies absent, identical, occupied, and missing-revision targets", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-home-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
    await put(join(library, "beta", "SKILL.md"), "# beta\n");
    await put(join(library, "gamma", "SKILL.md"), "# gamma\n");
    await put(join(library, "delta", "SKILL.md"), "# delta v1\n");

    // gamma: identical real copy already at the Claude target.
    await put(
      join(home, ".claude", "skills", "gamma", "SKILL.md"),
      "# gamma\n",
    );
    // delta: occupied by different (Unmanaged) content.
    await put(
      join(home, ".claude", "skills", "delta", "SKILL.md"),
      "# delta hand-edited\n",
    );

    const entries = await scanLibrary(library);
    const hashOf = (name: string): string => {
      const found = entries.find((e) => e.name === name);
      assert.ok(found, `library entry ${name}`);
      return found.hash;
    };

    const manifest: PrismManifest = {
      version: 1,
      entries: [
        {
          name: "alpha",
          host: "claude",
          mode: "link",
          revisionHash: hashOf("alpha"),
        },
        {
          name: "beta",
          host: "opencode",
          mode: "copy",
          revisionHash: hashOf("beta"),
        },
        {
          name: "gamma",
          host: "claude",
          mode: "link",
          revisionHash: hashOf("gamma"),
        },
        {
          name: "delta",
          host: "claude",
          mode: "link",
          revisionHash: hashOf("delta"),
        },
        {
          name: "epsilon",
          host: "claude",
          mode: "link",
          revisionHash: "f".repeat(64),
        },
        // zeta reuses alpha's revision under a new name; Codex global root is
        // the Library itself (membership, no placement target created).
        {
          name: "zeta",
          host: "codex",
          mode: "link",
          revisionHash: hashOf("alpha"),
        },
      ],
    };

    const plan = await buildPlacementPlan({
      manifest,
      libraryEntries: entries,
      homeDir: home,
      scope: "global",
      paths: getStatePaths(join(home, "data")),
    });

    assert.equal(plan.blocked, true);
    assert.deepEqual(plan.summary, {
      link: 1,
      copy: 1,
      noop: 2,
      conflict: 2,
      total: 6,
    });
    const byName = new Map(plan.items.map((i) => [i.name, i]));
    assert.equal(byName.get("alpha")?.action, "link");
    assert.equal(
      byName.get("alpha")?.targetPath,
      join(home, ".claude", "skills", "alpha"),
    );
    assert.equal(byName.get("alpha")?.libraryMembership, false);
    assert.equal(byName.get("beta")?.action, "copy");
    assert.equal(byName.get("gamma")?.action, "no-op");
    assert.equal(byName.get("delta")?.action, "conflict");
    assert.match(byName.get("delta")?.reason ?? "", /adopt as Fork/);
    assert.equal(byName.get("epsilon")?.action, "conflict");
    assert.match(byName.get("epsilon")?.reason ?? "", /not found/);
    const zeta = byName.get("zeta");
    assert.equal(zeta?.action, "no-op");
    assert.equal(zeta?.sharedRoot, true);
    assert.equal(zeta?.libraryMembership, true);
    assert.equal(zeta?.targetPath, join(library, "zeta"));
    assert.match(zeta?.reason ?? "", /Library membership/);
    assert.equal(byName.get("zeta")?.existing, "absent");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("project scope resolves targets under the project", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-proj-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
    const projectDir = join(home, "work", "myapp");
    await mkdir(projectDir, { recursive: true });

    const entries = await scanLibrary(library);
    const alpha = entries[0];
    assert.ok(alpha);
    const manifest: PrismManifest = {
      version: 1,
      entries: [
        {
          name: "alpha",
          host: "claude",
          mode: "link",
          revisionHash: alpha.hash,
        },
      ],
    };
    const plan = await buildPlacementPlan({
      manifest,
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths: getStatePaths(join(home, "data")),
    });
    assert.equal(plan.items[0]?.action, "link");
    assert.equal(
      plan.items[0]?.targetPath,
      join(projectDir, ".claude", "skills", "alpha"),
    );
    assert.equal(plan.items[0]?.libraryMembership, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("project-scope codex placement stays a creatable shared placement", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-codex-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
    const projectDir = join(home, "work", "myapp");
    await mkdir(projectDir, { recursive: true });

    const entries = await scanLibrary(library);
    const alpha = entries[0];
    assert.ok(alpha);
    const plan = await buildPlacementPlan({
      manifest: {
        version: 1,
        entries: [
          {
            name: "alpha",
            host: "codex",
            mode: "link",
            revisionHash: alpha.hash,
          },
        ],
      },
      libraryEntries: entries,
      homeDir: home,
      projectDir,
      scope: "project",
      paths: getStatePaths(join(home, "data")),
    });
    const item = plan.items[0];
    assert.equal(item?.action, "link");
    assert.equal(item?.sharedRoot, true);
    assert.equal(item?.libraryMembership, false);
    assert.equal(
      item?.targetPath,
      join(projectDir, ".agents", "skills", "alpha"),
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("global codex membership follows the configured library directory", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-membership-lib-"));
  try {
    const defaultLibrary = join(home, ".agents", "skills");
    const customLibrary = join(home, "custom-library");
    await put(join(defaultLibrary, "alpha", "SKILL.md"), "# alpha\n");
    await put(join(customLibrary, "alpha", "SKILL.md"), "# alpha\n");
    const targetPath = join(home, ".agents", "skills", "renamed-in-manifest");

    const cases: Array<{
      label: string;
      libraryDir?: string;
      membership: boolean;
      action: "no-op" | "link";
      reason: RegExp;
    }> = [
      {
        label: "unset libraryDir default hint",
        membership: true,
        action: "no-op",
        reason: /Library membership/,
      },
      {
        label: "explicit default library",
        libraryDir: defaultLibrary,
        membership: true,
        action: "no-op",
        reason: /Library membership/,
      },
      {
        label: "non-default library",
        libraryDir: customLibrary,
        membership: false,
        action: "link",
        reason: /target absent/,
      },
    ];

    for (const testCase of cases) {
      const libraryDir = testCase.libraryDir ?? defaultLibrary;
      const entries = await scanLibrary(libraryDir);
      const alpha = entries[0];
      assert.ok(alpha);
      const plan = await buildPlacementPlan({
        manifest: {
          version: 1,
          entries: [
            {
              name: "renamed-in-manifest",
              host: "codex",
              mode: "link",
              revisionHash: alpha.hash,
            },
          ],
        },
        libraryEntries: entries,
        ...(testCase.libraryDir !== undefined
          ? { libraryDir: testCase.libraryDir }
          : {}),
        homeDir: home,
        scope: "global",
        paths: getStatePaths(join(home, "data")),
      });
      assert.equal(plan.blocked, false, testCase.label);
      const item = plan.items[0];
      assert.equal(
        item?.libraryMembership,
        testCase.membership,
        testCase.label,
      );
      assert.equal(item?.action, testCase.action, testCase.label);
      assert.equal(item?.targetPath, targetPath, testCase.label);
      assert.match(item?.reason ?? "", testCase.reason, testCase.label);
      assert.equal(item?.existing, "absent", testCase.label);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("symlinked library alias still classifies global codex membership", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-alias-"));
  try {
    const defaultLibrary = join(home, ".agents", "skills");
    const alias = join(home, "library-alias");
    await put(join(defaultLibrary, "alpha", "SKILL.md"), "# alpha\n");
    await symlink(
      defaultLibrary,
      alias,
      process.platform === "win32" ? "junction" : "dir",
    );
    const entries = await scanLibrary(alias);
    const alpha = entries[0];
    assert.ok(alpha);
    const plan = await buildPlacementPlan({
      manifest: {
        version: 1,
        entries: [
          {
            name: "renamed-in-manifest",
            host: "codex",
            mode: "link",
            revisionHash: alpha.hash,
          },
        ],
      },
      libraryEntries: entries,
      libraryDir: alias,
      homeDir: home,
      scope: "global",
      paths: getStatePaths(join(home, "data")),
    });
    assert.equal(plan.blocked, false);
    const item = plan.items[0];
    assert.equal(item?.libraryMembership, true);
    assert.equal(item?.action, "no-op");
    assert.equal(item?.targetPath, join(defaultLibrary, "renamed-in-manifest"));
    assert.match(item?.reason ?? "", /Library membership/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("non-default library preserves identical and conflict handling at codex root", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-codex-conflict-"));
  try {
    const defaultLibrary = join(home, ".agents", "skills");
    const customLibrary = join(home, "custom-library");
    await put(join(defaultLibrary, "alpha", "SKILL.md"), "# alpha\n");
    await put(join(customLibrary, "alpha", "SKILL.md"), "# alpha\n");
    const entries = await scanLibrary(customLibrary);
    const alpha = entries[0];
    assert.ok(alpha);
    await put(
      join(defaultLibrary, "renamed-identical", "SKILL.md"),
      "# alpha\n",
    );
    await put(
      join(defaultLibrary, "renamed-conflict", "SKILL.md"),
      "# other\n",
    );

    const plan = await buildPlacementPlan({
      manifest: {
        version: 1,
        entries: [
          {
            name: "renamed-identical",
            host: "codex",
            mode: "link",
            revisionHash: alpha.hash,
          },
          {
            name: "renamed-conflict",
            host: "codex",
            mode: "link",
            revisionHash: alpha.hash,
          },
        ],
      },
      libraryEntries: entries,
      libraryDir: customLibrary,
      homeDir: home,
      scope: "global",
      paths: getStatePaths(join(home, "data")),
    });
    assert.equal(plan.blocked, true);
    const byName = new Map(plan.items.map((item) => [item.name, item]));
    const identical = byName.get("renamed-identical");
    assert.equal(identical?.action, "no-op");
    assert.equal(identical?.libraryMembership, false);
    assert.equal(identical?.existing, "dir");
    assert.match(identical?.reason ?? "", /identical revision/);
    const conflict = byName.get("renamed-conflict");
    assert.equal(conflict?.action, "conflict");
    assert.equal(conflict?.libraryMembership, false);
    assert.equal(conflict?.existing, "dir");
    assert.match(conflict?.reason ?? "", /different content/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("global codex membership never creates a placement under the Library", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-plan-membership-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# alpha\n");
    const entries = await scanLibrary(library);
    const alpha = entries[0];
    assert.ok(alpha);
    const plan = await buildPlacementPlan({
      manifest: {
        version: 1,
        entries: [
          {
            name: "renamed-in-manifest",
            host: "codex",
            mode: "copy",
            revisionHash: alpha.hash,
          },
        ],
      },
      libraryEntries: entries,
      homeDir: home,
      scope: "global",
      paths: getStatePaths(join(home, "data")),
    });
    assert.equal(plan.blocked, false);
    assert.deepEqual(plan.summary, {
      link: 0,
      copy: 0,
      noop: 1,
      conflict: 0,
      total: 1,
    });
    const item = plan.items[0];
    assert.equal(item?.action, "no-op");
    assert.equal(item?.libraryMembership, true);
    assert.equal(item?.targetPath, join(library, "renamed-in-manifest"));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
