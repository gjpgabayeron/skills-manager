import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  getHostAdapter,
  HOST_ADAPTERS,
  HOST_IDS,
  hostRootDescriptors,
  resolveHostRoots,
} from "../../src/hosts/registry.js";
import type { HostId } from "../../src/hosts/types.js";

const HOME = join("home", "user");
const PROJECT = join("work", "myapp");

interface ExpectedAdapter {
  id: HostId;
  globalWriteRoot: string;
  projectWriteRoot: string;
  globalObservationRoots: string[];
  projectObservationRoots: string[];
  globalRootShared: boolean;
  projectRootShared: boolean;
  globalWriteRootIsLibrary: boolean;
}

const EXPECTED: ExpectedAdapter[] = [
  {
    id: "claude",
    globalWriteRoot: join(HOME, ".claude", "skills"),
    projectWriteRoot: join(PROJECT, ".claude", "skills"),
    globalObservationRoots: [],
    projectObservationRoots: [],
    globalRootShared: false,
    projectRootShared: false,
    globalWriteRootIsLibrary: false,
  },
  {
    id: "codex",
    globalWriteRoot: join(HOME, ".agents", "skills"),
    projectWriteRoot: join(PROJECT, ".agents", "skills"),
    globalObservationRoots: [join(HOME, ".codex", "skills")],
    projectObservationRoots: [join(PROJECT, ".codex", "skills")],
    globalRootShared: true,
    projectRootShared: true,
    globalWriteRootIsLibrary: true,
  },
  {
    id: "opencode",
    globalWriteRoot: join(HOME, ".config", "opencode", "skills"),
    projectWriteRoot: join(PROJECT, ".opencode", "skills"),
    globalObservationRoots: [
      join(HOME, ".claude", "skills"),
      join(HOME, ".agents", "skills"),
    ],
    projectObservationRoots: [
      join(PROJECT, ".claude", "skills"),
      join(PROJECT, ".agents", "skills"),
    ],
    globalRootShared: false,
    projectRootShared: false,
    globalWriteRootIsLibrary: false,
  },
  {
    id: "cursor",
    globalWriteRoot: join(HOME, ".cursor", "skills"),
    projectWriteRoot: join(PROJECT, ".cursor", "skills"),
    globalObservationRoots: [
      join(HOME, ".agents", "skills"),
      join(HOME, ".claude", "skills"),
      join(HOME, ".codex", "skills"),
    ],
    projectObservationRoots: [
      join(PROJECT, ".agents", "skills"),
      join(PROJECT, ".claude", "skills"),
      join(PROJECT, ".codex", "skills"),
    ],
    globalRootShared: false,
    projectRootShared: false,
    globalWriteRootIsLibrary: false,
  },
  {
    id: "gemini",
    globalWriteRoot: join(HOME, ".gemini", "skills"),
    projectWriteRoot: join(PROJECT, ".gemini", "skills"),
    globalObservationRoots: [join(HOME, ".agents", "skills")],
    projectObservationRoots: [join(PROJECT, ".agents", "skills")],
    globalRootShared: false,
    projectRootShared: false,
    globalWriteRootIsLibrary: false,
  },
];

test("registry covers all five hosts with unique IDs and exported ID list", () => {
  assert.deepEqual(
    HOST_IDS,
    EXPECTED.map((e) => e.id),
  );
  assert.equal(new Set(HOST_IDS).size, HOST_IDS.length);
  assert.deepEqual(
    HOST_ADAPTERS.map((adapter) => adapter.id),
    EXPECTED.map((e) => e.id),
  );
  assert.throws(() => getHostAdapter("nope"), /unknown agent host/);
});

test("every adapter matches documented roots, observation facets, and shared flags", () => {
  for (const expected of EXPECTED) {
    const adapter = getHostAdapter(expected.id);
    assert.equal(
      adapter.globalWriteRoot(HOME),
      expected.globalWriteRoot,
      `${expected.id} global write root`,
    );
    assert.equal(
      adapter.projectWriteRoot(PROJECT),
      expected.projectWriteRoot,
      `${expected.id} project write root`,
    );
    assert.deepEqual(
      adapter.globalObservationRoots(HOME),
      expected.globalObservationRoots,
      `${expected.id} global observation roots`,
    );
    assert.deepEqual(
      adapter.projectObservationRoots(PROJECT),
      expected.projectObservationRoots,
      `${expected.id} project observation roots`,
    );
    assert.equal(
      adapter.globalRootShared,
      expected.globalRootShared,
      `${expected.id} globalRootShared`,
    );
    assert.equal(
      adapter.projectRootShared,
      expected.projectRootShared,
      `${expected.id} projectRootShared`,
    );
    assert.equal(
      adapter.globalWriteRootIsLibrary,
      expected.globalWriteRootIsLibrary,
      `${expected.id} globalWriteRootIsLibrary`,
    );
  }
});

test("resolveHostRoots covers global-only and project values including membership", () => {
  for (const expected of EXPECTED) {
    const adapter = getHostAdapter(expected.id);
    const globalOnly = resolveHostRoots(adapter, { homeDir: HOME });
    assert.equal(globalOnly.globalWriteRoot, expected.globalWriteRoot);
    assert.equal(
      globalOnly.globalWriteRootIsLibrary,
      expected.globalWriteRootIsLibrary,
    );
    assert.equal(globalOnly.projectWriteRoot, null);
    assert.deepEqual(
      globalOnly.globalObservationRoots,
      expected.globalObservationRoots,
    );
    assert.deepEqual(globalOnly.projectObservationRoots, []);

    const withProject = resolveHostRoots(adapter, {
      homeDir: HOME,
      projectDir: PROJECT,
    });
    assert.equal(withProject.globalWriteRoot, expected.globalWriteRoot);
    assert.equal(
      withProject.globalWriteRootIsLibrary,
      expected.globalWriteRootIsLibrary,
    );
    assert.equal(withProject.projectWriteRoot, expected.projectWriteRoot);
    assert.deepEqual(
      withProject.globalObservationRoots,
      expected.globalObservationRoots,
    );
    assert.deepEqual(
      withProject.projectObservationRoots,
      expected.projectObservationRoots,
    );
  }
});

test("hostRootDescriptors emits exact global-only and project descriptor lists", () => {
  const globalOnly = hostRootDescriptors({ homeDir: HOME });
  const expectedGlobal = EXPECTED.flatMap((expected) => [
    {
      hostId: expected.id,
      scope: "global",
      kind: "write",
      root: expected.globalWriteRoot,
      libraryMembership: expected.globalWriteRootIsLibrary,
    },
    ...expected.globalObservationRoots.map((root) => ({
      hostId: expected.id,
      scope: "global",
      kind: "observation",
      root,
      libraryMembership: false,
    })),
  ]);
  assert.deepEqual(globalOnly, expectedGlobal);
  assert.equal(globalOnly.length, 12);

  const withProject = hostRootDescriptors({
    homeDir: HOME,
    projectDir: PROJECT,
  });
  const expectedWithProject = EXPECTED.flatMap((expected) => [
    {
      hostId: expected.id,
      scope: "global",
      kind: "write",
      root: expected.globalWriteRoot,
      libraryMembership: expected.globalWriteRootIsLibrary,
    },
    ...expected.globalObservationRoots.map((root) => ({
      hostId: expected.id,
      scope: "global",
      kind: "observation",
      root,
      libraryMembership: false,
    })),
    {
      hostId: expected.id,
      scope: "project",
      kind: "write",
      root: expected.projectWriteRoot,
      libraryMembership: false,
    },
    ...expected.projectObservationRoots.map((root) => ({
      hostId: expected.id,
      scope: "project",
      kind: "observation",
      root,
      libraryMembership: false,
    })),
  ]);
  assert.deepEqual(withProject, expectedWithProject);
  assert.equal(withProject.length, 24);
});

test("only codex global write descriptor is marked as Library membership", () => {
  const descriptors = hostRootDescriptors({
    homeDir: HOME,
    projectDir: PROJECT,
  });
  const membership = descriptors.filter((d) => d.libraryMembership);
  assert.deepEqual(membership, [
    {
      hostId: "codex",
      scope: "global",
      kind: "write",
      root: join(HOME, ".agents", "skills"),
      libraryMembership: true,
    },
  ]);
});

test("configured libraryDir overrides default membership classification", () => {
  const codex = getHostAdapter("codex");
  const defaultLibrary = join(HOME, ".agents", "skills");
  const customLibrary = join(HOME, "custom-library");

  assert.equal(
    resolveHostRoots(codex, { homeDir: HOME, libraryDir: defaultLibrary })
      .globalWriteRootIsLibrary,
    true,
  );
  assert.equal(
    resolveHostRoots(codex, {
      homeDir: HOME,
      libraryDir: join(HOME, ".agents", "skills", "."),
    }).globalWriteRootIsLibrary,
    true,
  );
  assert.equal(
    resolveHostRoots(codex, { homeDir: HOME, libraryDir: customLibrary })
      .globalWriteRootIsLibrary,
    false,
  );

  const customDescriptors = hostRootDescriptors({
    homeDir: HOME,
    projectDir: PROJECT,
    libraryDir: customLibrary,
  });
  assert.deepEqual(
    customDescriptors.filter((descriptor) => descriptor.libraryMembership),
    [],
  );

  const claudeLibrary = join(HOME, ".claude", "skills");
  const claudeMembership = hostRootDescriptors({
    homeDir: HOME,
    libraryDir: claudeLibrary,
  }).filter((descriptor) => descriptor.libraryMembership);
  assert.deepEqual(claudeMembership, [
    {
      hostId: "claude",
      scope: "global",
      kind: "write",
      root: claudeLibrary,
      libraryMembership: true,
    },
  ]);
});

test("configured libraryDir membership follows filesystem aliases", async () => {
  const home = await mkdtemp(join(tmpdir(), "prismctl-registry-alias-"));
  try {
    const codexRoot = join(home, ".agents", "skills");
    const alias = join(home, "library-alias");
    await mkdir(codexRoot, { recursive: true });
    await symlink(
      codexRoot,
      alias,
      process.platform === "win32" ? "junction" : "dir",
    );
    const codex = getHostAdapter("codex");
    assert.equal(
      resolveHostRoots(codex, { homeDir: home, libraryDir: alias })
        .globalWriteRootIsLibrary,
      true,
    );
    const memberships = hostRootDescriptors({
      homeDir: home,
      libraryDir: alias,
    }).filter((descriptor) => descriptor.libraryMembership);
    assert.deepEqual(memberships, [
      {
        hostId: "codex",
        scope: "global",
        kind: "write",
        root: codexRoot,
        libraryMembership: true,
      },
    ]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("budget constants and listing models match T001 research", () => {
  const claude = getHostAdapter("claude");
  assert.equal(claude.budget.verified, true);
  assert.equal(claude.budget.fractionOfContext, 0.01);
  assert.equal(claude.budget.perEntryDescriptionCapChars, 1536);
  assert.equal(claude.budget.fallbackChars, 8000);
  assert.deepEqual(claude.budget.listing.defaultFields, [
    "name",
    "description",
    "whenToUse",
  ]);
  assert.equal(claude.budget.listing.descriptionsByDefault, true);
  assert.deepEqual(claude.budget.listing.cappedFields, [
    "description",
    "whenToUse",
  ]);

  const codex = getHostAdapter("codex");
  assert.equal(codex.budget.verified, true);
  assert.equal(codex.budget.fractionOfContext, 0.02);
  assert.equal(codex.budget.fallbackChars, 8000);
  assert.equal(codex.budget.maxCustomTokens, 10000);
  assert.equal(codex.budget.perEntryDescriptionCapChars, 1024);
  assert.deepEqual(codex.budget.listing.defaultFields, ["name", "location"]);
  assert.deepEqual(codex.budget.listing.withDescriptionsFields, [
    "name",
    "location",
    "description",
  ]);
  assert.equal(codex.budget.listing.descriptionsByDefault, false);
  assert.deepEqual(codex.budget.listing.cappedFields, ["description"]);

  const opencode = getHostAdapter("opencode");
  assert.deepEqual(opencode.budget.listing.defaultFields, [
    "skillId",
    "name",
    "description",
  ]);

  for (const id of ["opencode", "cursor", "gemini"] as const) {
    const adapter = getHostAdapter(id);
    assert.equal(adapter.budget.verified, false);
    assert.equal(adapter.budget.fractionOfContext, undefined);
    assert.equal(adapter.budget.fallbackChars, undefined);
    assert.equal(adapter.budget.perEntryDescriptionCapChars, undefined);
    assert.equal(adapter.budget.listing.descriptionsByDefault, true);
    assert.ok(adapter.budget.listing.defaultFields.includes("name"));
    assert.ok(adapter.budget.listing.defaultFields.includes("description"));
  }

  for (const adapter of HOST_ADAPTERS) {
    assert.equal(
      adapter.budget.verified,
      adapter.budget.fallbackChars !== undefined,
      `${adapter.id} budget verified/fallbackChars invariant`,
    );
  }
});

test("adapter notes scope out conditional, nested, and env-derived roots", () => {
  const codexNotes = getHostAdapter("codex").notes.join(" ");
  assert.match(codexNotes, /CODEX_HOME/);
  assert.match(codexNotes, /admin/i);

  const cursorNotes = getHostAdapter("cursor").notes.join(" ");
  assert.match(cursorNotes, /Nested/i);

  const opencodeNotes = getHostAdapter("opencode").notes.join(" ");
  assert.match(opencodeNotes, /\.opencode\/skill\//);
});
