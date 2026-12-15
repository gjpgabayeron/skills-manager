import assert from "node:assert/strict";
import { test } from "node:test";
import { searchGitHub } from "../../src/sources/github.js";
import { searchSkillsSh } from "../../src/sources/skills-sh.js";
import {
  annotateSearchResults,
  type SearchResult,
} from "../../src/sources/types.js";
import type { FetchLike } from "../../src/sources/skills-sh.js";

function jsonFetch(payload: unknown, seen?: { url: string }[]): FetchLike {
  return (url) => {
    seen?.push({ url });
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(payload),
    });
  };
}

test("skills.sh client parses the legacy search shape", async () => {
  const seen: { url: string }[] = [];
  const results = await searchSkillsSh("react", {
    fetchFn: jsonFetch(
      {
        skills: [
          {
            id: "vercel-labs/react-best",
            name: "react-best-practices",
            description: "React guidance",
            url: "https://skills.sh/vercel-labs/react-best",
            installs: 1234,
          },
        ],
      },
      seen,
    ),
  });
  assert.match(seen[0]?.url ?? "", /skills\.sh\/api\/search\?q=react/);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.source, "skills-sh");
  assert.equal(results[0]?.name, "react-best-practices");
  assert.equal(results[0]?.description, "React guidance");
});

test("skills.sh client throws on non-OK HTTP", async () => {
  const fetchFn: FetchLike = () =>
    Promise.resolve({
      ok: false,
      status: 401,
      json: () => Promise.resolve({}),
    });
  await assert.rejects(searchSkillsSh("x", { fetchFn }), /HTTP 401/);
});

test("github client parses repository search items", async () => {
  const seen: { url: string }[] = [];
  const results = await searchGitHub("agent skills", {
    fetchFn: jsonFetch(
      {
        items: [
          {
            full_name: "example/agent-skills",
            name: "agent-skills",
            description: "Skills collection",
            html_url: "https://github.com/example/agent-skills",
            owner: { login: "example" },
          },
        ],
      },
      seen,
    ),
  });
  assert.match(seen[0]?.url ?? "", /api\.github\.com\/search\/repositories/);
  assert.equal(results[0]?.source, "github");
  assert.equal(results[0]?.owner, "example");
  assert.equal(results[0]?.repo, "agent-skills");
});

test("annotateSearchResults marks installed skills and placements", () => {
  const results: SearchResult[] = [
    { source: "github", id: "a/alpha", name: "alpha" },
    { source: "github", id: "b/beta", name: "beta" },
  ];
  const annotated = annotateSearchResults(results, {
    libraryEntries: [
      {
        name: "alpha",
        hash: "a".repeat(64),
        path: "/lib/alpha",
        fileCount: 1,
        ignoredVolatile: [],
        warnings: [],
      },
    ],
    placements: [
      {
        name: "alpha",
        path: "/lib/alpha",
        hash: "a".repeat(64),
        kind: "library",
        hostId: "claude",
        scope: "global",
        root: "/lib",
      },
    ],
  });
  assert.equal(annotated[0]?.library.installed, true);
  assert.equal(annotated[0]?.library.revisionHash, "a".repeat(64));
  assert.deepEqual(annotated[0]?.library.placements, ["claude:global"]);
  assert.equal(annotated[1]?.library.installed, false);
  assert.equal(annotated[1]?.library.updateAvailable, false);
});
