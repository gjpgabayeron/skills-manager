import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scanLibrary } from "../../src/core/scan.js";
import {
  buildImportPlan,
  scanHostPlacements,
  type DiscoveredSkill,
} from "../../src/core/import-plan.js";
import { findDivergedNames, groupByName } from "../../src/core/identity.js";
import { hostRootDescriptors } from "../../src/hosts/registry.js";

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

async function linkTo(target: string, link: string): Promise<void> {
  await mkdir(join(link, ".."), { recursive: true });
  await symlink(
    target,
    link,
    process.platform === "win32" ? "junction" : "dir",
  );
}

/** Digest of relative paths + file contents + link targets, for zero-write proofs. */
async function treeDigest(root: string): Promise<string> {
  const lines: string[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        lines.push(`${relPath} -> ${await readlink(full)}`);
      } else if (entry.isDirectory()) {
        await walk(full, relPath);
      } else {
        const content = await readFile(full);
        const digest = createHash("sha256").update(content).digest("hex");
        lines.push(`${relPath} ${digest}`);
      }
    }
  }
  await walk(root, "");
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

test("import preview mirrors the reference machine, diverged copies conflict, zero writes", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-import-home-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "locked-skill", "SKILL.md"), "# locked\n");
    await put(join(library, "manual-skill", "SKILL.md"), "# manual\n");
    await put(join(library, "use-railway", "SKILL.md"), "# railway v1\n");
    await put(join(library, "figma-x", "SKILL.md"), "# figma\n");

    // Claude sees locked-skill through a junction into the Library.
    await linkTo(
      join(library, "locked-skill"),
      join(home, ".claude", "skills", "locked-skill"),
    );
    // Cursor holds a real copy of use-railway with identical content.
    await put(
      join(home, ".cursor", "skills", "use-railway", "SKILL.md"),
      "# railway v1\n",
    );
    // The deprecated Codex root holds a diverged real copy.
    await put(
      join(home, ".codex", "skills", "use-railway", "SKILL.md"),
      "# railway v2 diverged\n",
    );
    // OpenCode holds a same-content copy of figma-x and a host-only skill.
    await put(
      join(home, ".config", "opencode", "skills", "figma-x", "SKILL.md"),
      "# figma\n",
    );
    await put(
      join(home, ".config", "opencode", "skills", "extras-skill", "SKILL.md"),
      "# extras\n",
    );

    const lockEntries = [
      {
        name: "locked-skill",
        source: "example/locked",
        commit: "abc1234",
        folderHash: "c".repeat(64),
        folderHashKind: "github-tree-sha" as const,
      },
    ];

    const before = await treeDigest(home);
    const libraryEntries = await scanLibrary(library);
    const placements = await scanHostPlacements(
      hostRootDescriptors({ homeDir: home }),
    );
    const plan = buildImportPlan({ libraryEntries, placements, lockEntries });
    const after = await treeDigest(home);
    assert.equal(after, before, "preview must perform zero writes");

    assert.deepEqual(plan.summary, {
      adopt: 4,
      alreadyManaged: 0,
      conflict: 1,
      total: 5,
    });
    const byName = new Map(plan.items.map((item) => [item.name, item]));

    const conflict = byName.get("use-railway");
    assert.equal(conflict?.action, "conflict");
    assert.equal(conflict?.hashes.length, 2);

    const locked = byName.get("locked-skill");
    assert.equal(locked?.action, "adopt");
    assert.equal(locked?.provenance.manual, false);
    assert.equal(locked?.provenance.source, "example/locked");
    assert.equal(locked?.provenance.commit, "abc1234");

    assert.equal(byName.get("manual-skill")?.action, "adopt");
    assert.equal(byName.get("manual-skill")?.provenance.manual, true);
    assert.equal(byName.get("figma-x")?.action, "adopt");
    assert.equal(byName.get("extras-skill")?.action, "adopt");
    assert.match(byName.get("extras-skill")?.reason ?? "", /host-only/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a hash already managed is reported already-managed, not adopt", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-managed-home-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "figma-x", "SKILL.md"), "# figma\n");
    const libraryEntries = await scanLibrary(library);
    const figmaHash = libraryEntries[0]?.hash;
    assert.ok(figmaHash);

    const plan = buildImportPlan({
      libraryEntries,
      managedHashes: new Set([figmaHash]),
    });
    assert.equal(plan.summary.alreadyManaged, 1);
    assert.equal(plan.items[0]?.action, "already-managed");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a broken link placement is a conflict needing attention", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-broken-home-"));
  try {
    const library = join(home, ".agents", "skills");
    await mkdir(library, { recursive: true });

    // Create a junction to a real folder, then delete the folder.
    const gone = join(home, "gone-target");
    await put(join(gone, "SKILL.md"), "# gone\n");
    await linkTo(gone, join(home, ".claude", "skills", "dead-skill"));
    await rm(gone, { recursive: true, force: true });

    const placements = await scanHostPlacements(
      hostRootDescriptors({ homeDir: home }),
    );
    const dead = placements.find((p) => p.name === "dead-skill");
    assert.equal(dead?.brokenLink, true);
    assert.equal(dead?.hash, null);

    const plan = buildImportPlan({
      libraryEntries: await scanLibrary(library),
      placements,
    });
    assert.equal(plan.items[0]?.action, "conflict");
    assert.match(plan.items[0]?.reason ?? "", /broken link/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a null-hash placement without brokenLink is a conflict, never adopt", () => {
  const plan = buildImportPlan({
    libraryEntries: [],
    placements: [
      {
        name: "orphan",
        path: "/host/skills/orphan",
        hash: null,
        kind: "folder",
        root: "/host/skills",
      },
    ],
  });
  assert.equal(plan.items[0]?.action, "conflict");
  assert.equal(plan.items[0]?.hash, null);
  assert.match(plan.items[0]?.reason ?? "", /no computed content hash/);
  assert.equal(plan.summary.adopt, 0);
});

test("conflict reasons combine divergence and broken-link causes", () => {
  const plan = buildImportPlan({
    libraryEntries: [],
    placements: [
      {
        name: "mixed",
        path: "/host/a/mixed",
        hash: "a".repeat(64),
        kind: "folder",
        root: "/host/a",
      },
      {
        name: "mixed",
        path: "/host/b/mixed",
        hash: "b".repeat(64),
        kind: "folder",
        root: "/host/b",
      },
      {
        name: "mixed",
        path: "/host/c/mixed",
        hash: null,
        kind: "linked",
        root: "/host/c",
        brokenLink: true,
      },
    ],
  });
  const item = plan.items[0];
  assert.equal(item?.action, "conflict");
  assert.match(item?.reason ?? "", /diverged content/);
  assert.match(item?.reason ?? "", /broken link/);
});

test("lock provenance matches comparable revisions, not names of conflicts", () => {
  const hashA = "a".repeat(64);
  const hashB = "b".repeat(64);
  const baseLocation = {
    name: "skill-a",
    path: "/lib/skill-a",
    hash: hashA,
    kind: "library" as const,
    root: "/lib/skill-a",
  };
  const matchingLock = {
    name: "skill-a",
    source: "github:owner/repo",
    sourceType: "github",
    sourceUrl: "https://github.com/owner/repo",
    ref: "main",
    commit: "abc1234",
    skillPath: "skills/a",
    folderHash: hashA,
    folderHashKind: "computed-hash" as const,
  };

  const matched = buildImportPlan({
    libraryEntries: [],
    placements: [baseLocation],
    lockEntries: [matchingLock],
  });
  assert.equal(matched.items[0]?.provenance.manual, false);
  assert.equal(matched.items[0]?.provenance.sourceUrl, matchingLock.sourceUrl);
  assert.equal(matched.items[0]?.provenance.ref, "main");
  assert.equal(matched.items[0]?.provenance.skillPath, "skills/a");

  const mismatched = buildImportPlan({
    libraryEntries: [],
    placements: [baseLocation],
    lockEntries: [
      {
        ...matchingLock,
        folderHash: hashB,
      },
    ],
  });
  assert.equal(mismatched.items[0]?.provenance.manual, true);

  const conflict = buildImportPlan({
    libraryEntries: [],
    placements: [
      baseLocation,
      {
        name: "skill-a",
        path: "/host/skill-a",
        hash: hashB,
        kind: "folder",
        root: "/host",
      },
    ],
    lockEntries: [matchingLock],
  });
  assert.equal(conflict.items[0]?.action, "conflict");
  assert.equal(conflict.items[0]?.provenance.manual, true);
});

test("single-hash conflict with a broken location gets manual provenance", () => {
  const hash = "a".repeat(64);
  const plan = buildImportPlan({
    libraryEntries: [],
    placements: [
      {
        name: "skill-a",
        path: "/host/a",
        hash,
        kind: "folder",
        root: "/host",
      },
      {
        name: "skill-a",
        path: "/host/b",
        hash: null,
        kind: "linked",
        root: "/host",
        brokenLink: true,
      },
    ],
    lockEntries: [
      {
        name: "skill-a",
        source: "github:owner/repo",
        folderHash: hash,
        folderHashKind: "computed-hash",
      },
    ],
  });
  const item = plan.items[0];
  assert.equal(item?.action, "conflict");
  assert.equal(item?.provenance.manual, true);
  assert.equal(item?.provenance.source, undefined);
});

test("library entries dedupe with linked placements by physical target path", () => {
  const hash = "c".repeat(64);
  const plan = buildImportPlan({
    libraryEntries: [
      {
        name: "linked-skill",
        path: "/symlink/lib/linked-skill",
        targetPath: "/real/lib/linked-skill",
        hash,
        fileCount: 1,
        ignoredVolatile: [],
        warnings: [],
      },
    ],
    placements: [
      {
        name: "linked-skill",
        path: "/home/.claude/skills/linked-skill",
        hash,
        kind: "linked",
        targetPath: "/real/lib/linked-skill",
        root: "/home/.claude/skills",
      },
    ],
  });
  assert.equal(plan.items[0]?.locations.length, 1);
  assert.equal(plan.items[0]?.locations[0]?.kind, "library");
});

test("import preview classifies names through the canonical identity grouping", () => {
  const hashA = "a".repeat(64);
  const hashB = "b".repeat(64);
  const placements: DiscoveredSkill[] = [
    {
      name: "dup",
      path: "/host/b/dup",
      hash: hashB,
      kind: "folder",
      root: "/host/b",
    },
    {
      name: "dup",
      path: "/host/a/dup",
      hash: hashA,
      kind: "folder",
      root: "/host/a",
    },
    {
      name: "same",
      path: "/host/z/same",
      hash: hashA,
      kind: "folder",
      root: "/host/z",
    },
    {
      name: "same",
      path: "/host/a/same",
      hash: hashA,
      kind: "folder",
      root: "/host/a",
    },
  ];
  const hashed = placements.filter(
    (placement): placement is DiscoveredSkill & { hash: string } =>
      placement.hash !== null,
  );
  const identityGroups = groupByName(hashed);
  const plan = buildImportPlan({ libraryEntries: [], placements });
  const byName = new Map(plan.items.map((item) => [item.name, item]));

  const dup = byName.get("dup");
  const dupIdentity = identityGroups.find((group) => group.name === "dup");
  assert.equal(dupIdentity?.diverged, true);
  assert.equal(dup?.action, "conflict");
  assert.deepEqual(
    dup?.hashes,
    dupIdentity?.revisions.map((revision) => revision.hash),
  );

  const same = byName.get("same");
  const sameIdentity = identityGroups.find((group) => group.name === "same");
  assert.equal(sameIdentity?.diverged, false);
  assert.equal(same?.action, "adopt");
  assert.equal(same?.hashes.length, 1);
  assert.deepEqual(
    same?.locations.map((location) => location.path),
    ["/host/a/same", "/host/z/same"],
  );
  assert.deepEqual(
    findDivergedNames(hashed).map((group) => group.name),
    ["dup"],
  );
});

test("location dedupe keys on physical target, keeping the Library facet", () => {
  const libraryHash = "c".repeat(64);
  const plan = buildImportPlan({
    libraryEntries: [
      {
        name: "linked-skill",
        path: "/lib/linked-skill",
        hash: libraryHash,
        fileCount: 1,
        ignoredVolatile: [],
        warnings: [],
      },
    ],
    placements: [
      {
        name: "linked-skill",
        path: "/home/.claude/skills/linked-skill",
        hash: libraryHash,
        kind: "linked",
        targetPath: "/lib/linked-skill",
        root: "/home/.claude/skills",
      },
    ],
  });
  assert.equal(plan.items[0]?.locations.length, 1);
  assert.equal(plan.items[0]?.locations[0]?.kind, "library");
});

test("folder placements under a symlinked host root dedupe with the Library", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-symlink-root-"));
  try {
    const library = join(home, ".agents", "skills");
    await put(join(library, "lib-skill", "SKILL.md"), "# library\n");
    await linkTo(library, join(home, ".claude", "skills"));

    const libraryEntries = await scanLibrary(library);
    const placements = await scanHostPlacements(
      hostRootDescriptors({ homeDir: home }),
    );
    const plan = buildImportPlan({ libraryEntries, placements });
    const item = plan.items.find((entry) => entry.name === "lib-skill");
    assert.ok(item !== undefined);
    assert.equal(item.action, "adopt");
    assert.equal(item.locations.length, 1);
    assert.equal(item.locations[0]?.kind, "library");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("discovery propagates non-benign root stat errors with cause", async () => {
  const cause = Object.assign(new Error("permission denied"), {
    code: "EACCES",
  });
  const root = join(tmpdir(), "prismctl-discovery-root-denied");
  const fs = {
    stat: (): Promise<{ isDirectory(): boolean }> => Promise.reject(cause),
    lstat: () =>
      Promise.resolve({
        isSymbolicLink: () => false,
        isDirectory: () => false,
      }),
    readdir: () => Promise.resolve([]),
    realpath: (path: string) => Promise.resolve(path),
  };
  await assert.rejects(
    scanHostPlacements(
      [
        {
          hostId: "claude",
          scope: "global",
          kind: "write",
          root,
          libraryMembership: false,
        },
      ],
      fs,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, `failed to inspect ${root}`);
      assert.equal((error as Error & { cause?: unknown }).cause, cause);
      return true;
    },
  );
});

test("discovery propagates non-benign child lstat errors with cause", async () => {
  const cause = Object.assign(new Error("permission denied"), {
    code: "EACCES",
  });
  const root = join(tmpdir(), "prismctl-discovery-child-denied");
  const fs = {
    stat: () => Promise.resolve({ isDirectory: () => true }),
    lstat: (): Promise<{
      isSymbolicLink(): boolean;
      isDirectory(): boolean;
    }> => Promise.reject(cause),
    readdir: () => Promise.resolve([{ name: "skill-a" }]),
    realpath: (path: string) => Promise.resolve(path),
  };
  await assert.rejects(
    scanHostPlacements(
      [
        {
          hostId: "claude",
          scope: "global",
          kind: "write",
          root,
          libraryMembership: false,
        },
      ],
      fs,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, `failed to inspect ${join(root, "skill-a")}`);
      assert.equal((error as Error & { cause?: unknown }).cause, cause);
      return true;
    },
  );
});

test("discovery propagates non-benign link target errors with cause", async () => {
  const cause = Object.assign(new Error("permission denied"), {
    code: "EACCES",
  });
  const root = join(tmpdir(), "prismctl-discovery-link-denied");
  const linkPath = join(root, "linked-skill");
  const fs = {
    stat: (path: string) =>
      path === root
        ? Promise.resolve({ isDirectory: () => true })
        : Promise.reject(cause),
    lstat: () =>
      Promise.resolve({
        isSymbolicLink: () => true,
        isDirectory: () => false,
      }),
    readdir: () => Promise.resolve([{ name: "linked-skill" }]),
    realpath: (path: string) => Promise.resolve(path),
  };
  await assert.rejects(
    scanHostPlacements(
      [
        {
          hostId: "claude",
          scope: "global",
          kind: "write",
          root,
          libraryMembership: false,
        },
      ],
      fs,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, `failed to inspect link ${linkPath}`);
      assert.equal((error as Error & { cause?: unknown }).cause, cause);
      return true;
    },
  );
});

test("discovery propagates readdir errors instead of returning an empty plan", async () => {
  const cause = Object.assign(new Error("i/o error"), { code: "EIO" });
  const root = join(tmpdir(), "prismctl-discovery-readdir-denied");
  const fs = {
    stat: () => Promise.resolve({ isDirectory: () => true }),
    lstat: () =>
      Promise.resolve({
        isSymbolicLink: () => false,
        isDirectory: () => false,
      }),
    readdir: (): Promise<readonly { name: string }[]> => Promise.reject(cause),
    realpath: (path: string) => Promise.resolve(path),
  };
  await assert.rejects(
    scanHostPlacements(
      [
        {
          hostId: "claude",
          scope: "global",
          kind: "write",
          root,
          libraryMembership: false,
        },
      ],
      fs,
    ),
    (error: unknown) => {
      assert.equal(error, cause);
      return true;
    },
  );
});

test("scanLibrary wraps non-ENOENT root inspection errors with cause", async () => {
  await assert.rejects(scanLibrary("\0"), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /failed to inspect library root/);
    assert.ok((error as Error & { cause?: unknown }).cause instanceof Error);
    return true;
  });
});

test("scanLibrary propagates entry stat errors instead of skipping them", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-scan-dead-entry-"));
  try {
    const library = join(root, "library");
    await mkdir(library, { recursive: true });
    const gone = join(root, "gone-target");
    await put(join(gone, "SKILL.md"), "# gone\n");
    await linkTo(gone, join(library, "dead-skill"));
    await rm(gone, { recursive: true, force: true });
    await assert.rejects(scanLibrary(library), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /failed to inspect library entry:/);
      assert.ok(error.message.includes("dead-skill"));
      assert.ok((error as Error & { cause?: unknown }).cause instanceof Error);
      return true;
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
