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

test("empty input yields empty output from every classifier", () => {
  assert.deepEqual(groupByHash([]), []);
  assert.deepEqual(groupByName([]), []);
  assert.deepEqual(findDivergedNames([]), []);
});

test("findDivergedNames returns [] when no name diverges", () => {
  const undiverged: IdentifiedSkill[] = [
    { name: "alpha", hash: "h1", path: "/lib/alpha" },
    { name: "beta", hash: "h1", path: "/lib/beta" },
    { name: "gamma", hash: "h3", path: "/lib/gamma" },
    { name: "gamma", hash: "h3", path: "/host/gamma-copy" },
  ];
  assert.deepEqual(findDivergedNames(undiverged), []);
});

test("groupByHash sorts names and entry paths deterministically", () => {
  const groups = groupByHash([
    { name: "zeta", hash: "h1", path: "/z/zeta" },
    { name: "alpha", hash: "h1", path: "/a/alpha" },
    { name: "beta", hash: "h1", path: "/m/beta" },
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0]?.names, ["alpha", "beta", "zeta"]);
  assert.deepEqual(
    groups[0]?.entries.map((entry) => entry.path),
    ["/a/alpha", "/m/beta", "/z/zeta"],
  );
});

test("groupByHash dedupes identical (name, hash, path) records", () => {
  const duplicate: IdentifiedSkill = {
    name: "alpha",
    hash: "h1",
    path: "/lib/alpha",
  };
  const groups = groupByHash([
    duplicate,
    { ...duplicate },
    { name: "beta", hash: "h1", path: "/lib/beta" },
  ]);
  assert.equal(groups[0]?.entries.length, 2);
  assert.deepEqual(groups[0]?.names, ["alpha", "beta"]);
});

test("groupByName nested revisions carry global name aliases", () => {
  const groups = groupByName(entries);
  const alpha = groups.find((group) => group.name === "alpha");
  const alphaH1 = alpha?.revisions.find((revision) => revision.hash === "h1");
  assert.deepEqual(alphaH1?.names, ["alpha", "beta"]);

  const beta = groups.find((group) => group.name === "beta");
  assert.equal(beta?.diverged, false);
  assert.deepEqual(
    beta?.revisions.map((revision) => revision.hash),
    ["h1"],
  );
  assert.deepEqual(beta?.revisions[0]?.names, ["alpha", "beta"]);
  assert.deepEqual(
    beta?.revisions[0]?.entries.map((entry) => entry.path),
    ["/lib/beta"],
  );

  const gamma = groups.find((group) => group.name === "gamma");
  assert.deepEqual(gamma?.revisions[0]?.names, ["gamma"]);
});
