import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import {
  getHostAdapter,
  hostRootDescriptors,
  resolveHostRoots,
} from "../../src/hosts/registry.js";

const HOME = join("home", "user");
const PROJECT = join("work", "myapp");

test("registry covers the five hosts with native write roots", () => {
  const claude = getHostAdapter("claude");
  assert.equal(claude.globalWriteRoot(HOME), join(HOME, ".claude", "skills"));
  assert.equal(
    claude.projectWriteRoot(PROJECT),
    join(PROJECT, ".claude", "skills"),
  );
  assert.equal(claude.globalRootShared, false);

  const opencode = getHostAdapter("opencode");
  assert.equal(
    opencode.globalWriteRoot(HOME),
    join(HOME, ".config", "opencode", "skills"),
  );
  assert.equal(
    opencode.projectWriteRoot(PROJECT),
    join(PROJECT, ".opencode", "skills"),
  );
  assert.ok(
    opencode
      .globalObservationRoots(HOME)
      .includes(join(HOME, ".agents", "skills")),
  );
});

test("codex primary roots are the shared .agents roots (all-or-nothing)", () => {
  const codex = getHostAdapter("codex");
  assert.equal(codex.globalRootShared, true);
  assert.equal(codex.projectRootShared, true);
  assert.equal(codex.globalWriteRoot(HOME), join(HOME, ".agents", "skills"));
  assert.equal(
    codex.projectWriteRoot(PROJECT),
    join(PROJECT, ".agents", "skills"),
  );
  // Deprecated roots stay observation-only until a runtime probe.
  assert.ok(
    codex.globalObservationRoots(HOME).includes(join(HOME, ".codex", "skills")),
  );
  assert.ok(
    codex
      .projectObservationRoots(PROJECT)
      .includes(join(PROJECT, ".codex", "skills")),
  );
});

test("gemini writes its native root and only observes the alias", () => {
  const gemini = getHostAdapter("gemini");
  assert.equal(gemini.globalWriteRoot(HOME), join(HOME, ".gemini", "skills"));
  assert.ok(
    gemini
      .globalObservationRoots(HOME)
      .includes(join(HOME, ".agents", "skills")),
  );
});

test("budget constants match T001 research; unverified hosts stay unknown", () => {
  const claude = getHostAdapter("claude");
  assert.equal(claude.budget.verified, true);
  assert.equal(claude.budget.fractionOfContext, 0.01);
  assert.equal(claude.budget.perEntryDescriptionCapChars, 1536);
  assert.equal(claude.budget.fallbackChars, 8000);

  const codex = getHostAdapter("codex");
  assert.equal(codex.budget.verified, true);
  assert.equal(codex.budget.fractionOfContext, 0.02);
  assert.equal(codex.budget.fallbackChars, 8000);

  for (const id of ["opencode", "cursor", "gemini"] as const) {
    const adapter = getHostAdapter(id);
    assert.equal(adapter.budget.verified, false);
    assert.equal(adapter.budget.fractionOfContext, undefined);
  }
});

test("resolveHostRoots and descriptors include project roots when given", () => {
  const cursor = getHostAdapter("cursor");
  const globalOnly = resolveHostRoots(cursor, { homeDir: HOME });
  assert.equal(globalOnly.projectWriteRoot, null);
  assert.deepEqual(globalOnly.projectObservationRoots, []);

  const withProject = resolveHostRoots(cursor, {
    homeDir: HOME,
    projectDir: PROJECT,
  });
  assert.equal(
    withProject.projectWriteRoot,
    join(PROJECT, ".cursor", "skills"),
  );

  const descriptors = hostRootDescriptors({
    homeDir: HOME,
    projectDir: PROJECT,
  });
  assert.ok(
    descriptors.some(
      (d) =>
        d.hostId === "codex" &&
        d.scope === "project" &&
        d.kind === "write" &&
        d.root === join(PROJECT, ".agents", "skills"),
    ),
  );
  assert.throws(() => getHostAdapter("nope"), /unknown agent host/);
});
