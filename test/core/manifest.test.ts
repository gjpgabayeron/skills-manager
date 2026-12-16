import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseManifest,
  serializeManifest,
  validateManifest,
} from "../../src/core/manifest.js";
import { HOST_IDS } from "../../src/hosts/registry.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

test("manifest round-trips and serializes sorted", () => {
  const text = parseManifest(
    JSON.stringify({
      version: 1,
      entries: [
        {
          name: "zed",
          host: "codex",
          mode: "copy",
          revisionHash: HASH_B,
          manual: true,
        },
        { name: "alpha", host: "claude", mode: "link", revisionHash: HASH_A },
      ],
    }),
  );
  assert.deepEqual(
    text.entries.map((e) => e.name),
    ["alpha", "zed"],
  );
  const serialized = serializeManifest(text);
  assert.deepEqual(parseManifest(serialized), text);
  assert.ok(serialized.endsWith("\n"));
});

test("manifest rejects paths, bad hashes, unknown hosts, and duplicates", () => {
  assert.throws(
    () =>
      validateManifest({
        version: 1,
        entries: [
          {
            name: "../escape",
            host: "claude",
            mode: "link",
            revisionHash: HASH_A,
          },
        ],
      }),
    /not a path/,
  );
  assert.throws(
    () =>
      validateManifest({
        version: 1,
        entries: [
          { name: "alpha", host: "claude", mode: "link", revisionHash: "nope" },
        ],
      }),
    /64-hex/,
  );
  assert.throws(
    () =>
      validateManifest({
        version: 1,
        entries: [
          { name: "alpha", host: "emacs", mode: "link", revisionHash: HASH_A },
        ],
      }),
    /not a known agent host/,
  );
  assert.throws(
    () =>
      validateManifest({
        version: 1,
        entries: [
          { name: "alpha", host: "claude", mode: "link", revisionHash: HASH_A },
          { name: "alpha", host: "claude", mode: "copy", revisionHash: HASH_B },
        ],
      }),
    /duplicate manifest entry/,
  );
});

test("manifest accepts every host id from the registry", () => {
  for (const host of HOST_IDS) {
    const manifest = validateManifest({
      version: 1,
      entries: [{ name: "alpha", host, mode: "link", revisionHash: HASH_A }],
    });
    assert.equal(manifest.entries[0]?.host, host);
  }
});

test("manifest fork entries carry forkOf base hash", () => {
  const manifest = validateManifest({
    version: 1,
    entries: [
      {
        name: "alpha",
        host: "codex",
        mode: "link",
        revisionHash: HASH_B,
        forkOf: HASH_A,
      },
    ],
  });
  assert.equal(manifest.entries[0]?.forkOf, HASH_A);
});
