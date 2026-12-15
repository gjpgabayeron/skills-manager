import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findDivergedNames,
  groupByHash,
  groupByName,
  type IdentifiedSkill,
} from "../../src/core/identity.js";

const entries: IdentifiedSkill[] = [
  { name: "alpha", hash: "h1", path: "/lib/alpha" },
  { name: "beta", hash: "h1", path: "/lib/beta" },
  { name: "alpha", hash: "h2", path: "/host/alpha-copy" },
  { name: "gamma", hash: "h3", path: "/lib/gamma" },
  { name: "gamma", hash: "h3", path: "/host/gamma-copy" },
];

test("groupByHash dedupes identical content across names and paths", () => {
  const groups = groupByHash(entries);
  assert.deepEqual(
    groups.map((g) => g.hash),
    ["h1", "h2", "h3"],
  );
  const h1 = groups[0];
  assert.ok(h1 !== undefined);
  assert.deepEqual(h1.names, ["alpha", "beta"]);
  assert.equal(h1.entries.length, 2);
});

test("groupByName presents diverged same-name content as distinct revisions", () => {
  const groups = groupByName(entries);
  assert.deepEqual(
    groups.map((g) => g.name),
    ["alpha", "beta", "gamma"],
  );
  const alpha = groups[0];
  const gamma = groups[2];
  assert.ok(alpha !== undefined && gamma !== undefined);
  assert.equal(alpha.diverged, true);
  assert.deepEqual(
    alpha.revisions.map((r) => r.hash),
    ["h1", "h2"],
  );
  assert.equal(gamma.diverged, false);
  assert.equal(gamma.revisions[0]?.entries.length, 2);
});

test("findDivergedNames returns only the FR-006 presentation set", () => {
  const diverged = findDivergedNames(entries);
  assert.deepEqual(
    diverged.map((g) => g.name),
    ["alpha"],
  );
});
