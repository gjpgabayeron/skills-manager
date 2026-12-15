import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
        // zeta reuses alpha's revision under a new name; Codex global root is shared.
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
      link: 2,
      copy: 1,
      noop: 1,
      conflict: 2,
      total: 6,
    });
    const byName = new Map(plan.items.map((i) => [i.name, i]));
    assert.equal(byName.get("alpha")?.action, "link");
    assert.equal(
      byName.get("alpha")?.targetPath,
      join(home, ".claude", "skills", "alpha"),
    );
    assert.equal(byName.get("beta")?.action, "copy");
    assert.equal(byName.get("gamma")?.action, "no-op");
    assert.equal(byName.get("delta")?.action, "conflict");
    assert.match(byName.get("delta")?.reason ?? "", /adopt as Fork/);
    assert.equal(byName.get("epsilon")?.action, "conflict");
    assert.match(byName.get("epsilon")?.reason ?? "", /not found/);
    assert.equal(byName.get("zeta")?.action, "link");
    assert.equal(byName.get("zeta")?.sharedRoot, true);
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
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
