import assert from "node:assert/strict";
import { test } from "node:test";
import { searchGitHub } from "../../src/sources/github.js";
import { searchSkillsSh, type FetchLike } from "../../src/sources/skills-sh.js";
import {
  annotateSearchResults,
  type SearchResult,
} from "../../src/sources/types.js";

interface SeenRequest {
  url: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

function jsonFetch(
  payload: unknown,
  seen?: SeenRequest[],
  options: { status?: number; ok?: boolean } = {},
): FetchLike {
  return (url, init) => {
    const request: SeenRequest = { url };
    if (init?.headers !== undefined) request.headers = init.headers;
    if (init?.signal !== undefined) request.signal = init.signal;
    seen?.push(request);
    return Promise.resolve({
      ok: options.ok ?? true,
      status: options.status ?? 200,
      json: () => Promise.resolve(payload),
    });
  };
}

function hangingFetch(seenSignals?: (AbortSignal | undefined)[]): FetchLike {
  return (_url, init) => {
    seenSignals?.push(init?.signal);
    return new Promise((_resolve, reject) => {
      const rejectAbort = (): void => {
        reject(new Error("fetch aborted"));
      };
      if (init?.signal?.aborted === true) {
        rejectAbort();
        return;
      }
      init?.signal?.addEventListener("abort", rejectAbort, { once: true });
    });
  };
}

async function withGitHubToken(
  value: string | undefined,
  fn: () => Promise<void>,
): Promise<void> {
  const previous = process.env["GITHUB_TOKEN"];
  if (value === undefined) {
    delete process.env["GITHUB_TOKEN"];
  } else {
    process.env["GITHUB_TOKEN"] = value;
  }
  try {
    await fn();
  } finally {
    if (previous === undefined) {
      delete process.env["GITHUB_TOKEN"];
    } else {
      process.env["GITHUB_TOKEN"] = previous;
    }
  }
}

function libraryEntry(name: string, hashChar: string, path?: string) {
  return {
    name,
    hash: hashChar.repeat(64),
    path: path ?? `/lib/${name}`,
    fileCount: 1,
    ignoredVolatile: [],
    warnings: [],
  };
}

test("skills.sh client parses the legacy search shape", async () => {
  const seen: SeenRequest[] = [];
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
  assert.equal(seen[0]?.signal instanceof AbortSignal, true);
});

test("skills.sh client accepts top-level arrays and explicit empty results", async () => {
  const arrayResults = await searchSkillsSh("x", {
    fetchFn: jsonFetch([
      { name: "array-item", description: "from array" },
      { name: "empty-item" },
    ]),
  });
  assert.equal(arrayResults.length, 2);
  assert.equal(arrayResults[0]?.name, "array-item");

  const explicitEmpty = await searchSkillsSh("x", {
    fetchFn: jsonFetch({ skills: [] }),
  });
  assert.deepEqual(explicitEmpty, []);
  const topLevelEmpty = await searchSkillsSh("x", {
    fetchFn: jsonFetch([]),
  });
  assert.deepEqual(topLevelEmpty, []);
});

test("skills.sh client rejects unrecognized payload shapes with HTTP context", async () => {
  for (const payload of [{}, { skills: "nope" }, null, "text", 42]) {
    await assert.rejects(
      searchSkillsSh("x", { fetchFn: jsonFetch(payload) }),
      /skills\.sh search failed: unrecognized response shape \(HTTP 200\)/,
    );
  }
});

test("skills.sh client maps field fallbacks and drops non-record/empty items", async () => {
  const results = await searchSkillsSh("x", {
    fetchFn: jsonFetch([
      null,
      "skip",
      {},
      { name: "name-only", source: "Owner/Repo", link: "https://l" },
      { id: "id-only" },
      { source: "solo" },
      { id: "i", name: "n", href: "https://h" },
      { id: "i2", name: "n2", url: "https://u" },
      { id: "slash", name: "slash", source: "owner/" },
      { id: "leading", name: "leading", source: "/repo" },
    ]),
  });
  assert.deepEqual(
    results.map((r) => ({ id: r.id, name: r.name, href: r.href })),
    [
      { id: "name-only", name: "name-only", href: "https://l" },
      { id: "id-only", name: "id-only", href: undefined },
      { id: "solo", name: "solo", href: undefined },
      { id: "i", name: "n", href: "https://h" },
      { id: "i2", name: "n2", href: "https://u" },
      { id: "slash", name: "slash", href: undefined },
      { id: "leading", name: "leading", href: undefined },
    ],
  );
  assert.equal(results[0]?.owner, "Owner");
  assert.equal(results[0]?.repo, "Repo");
  assert.equal(results[2]?.owner, undefined);
  assert.equal(results[4]?.href, "https://u");
  assert.equal(results[5]?.owner, undefined);
  assert.equal(results[5]?.repo, undefined);
  assert.equal(results[6]?.owner, undefined);
  assert.equal(results[6]?.repo, undefined);
});

test("skills.sh client throws labelled, caused errors on decode and transport failures", async () => {
  const badJson: FetchLike = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("Unexpected token")),
    });
  await assert.rejects(searchSkillsSh("x", { fetchFn: badJson }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(
      error.message,
      /skills\.sh search failed: invalid JSON body \(HTTP 200\): Unexpected token/,
    );
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });

  const transport: FetchLike = () =>
    Promise.reject(new Error("DNS lookup failed"));
  await assert.rejects(searchSkillsSh("x", { fetchFn: transport }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(
      error.message,
      /skills\.sh search failed: network request failed: DNS lookup failed/,
    );
    assert.ok(error.cause instanceof Error);
    return true;
  });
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

test("search clients enforce query/limit validation before fetching", async () => {
  let calls = 0;
  const fetchFn: FetchLike = () => {
    calls += 1;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve([]),
    });
  };
  await assert.rejects(
    searchSkillsSh("   ", { fetchFn }),
    /skills\.sh search failed: query must not be empty/,
  );
  await assert.rejects(
    searchGitHub("", { fetchFn }),
    /GitHub search failed: query must not be empty/,
  );
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      searchSkillsSh("x", { limit, fetchFn }),
      /limit must be a positive integer/,
    );
    await assert.rejects(
      searchGitHub("x", { limit, fetchFn }),
      /limit must be a positive integer/,
    );
  }
  assert.equal(calls, 0);
});

test("search clients encode query and limit in URLs", async () => {
  const seen: SeenRequest[] = [];
  await searchSkillsSh("agent skills", {
    limit: 7,
    fetchFn: jsonFetch([], seen),
  });
  await searchGitHub("agent skills", {
    limit: 5,
    fetchFn: jsonFetch({ items: [] }, seen),
  });
  assert.match(
    seen[0]?.url ?? "",
    /skills\.sh\/api\/search\?q=agent%20skills&limit=7$/,
  );
  assert.match(
    seen[1]?.url ?? "",
    /api\.github\.com\/search\/repositories\?q=agent%20skills\+in:name,description&per_page=5$/,
  );
});

test("search clients time out stalled requests and honor caller abort signals", async () => {
  await assert.rejects(
    searchSkillsSh("x", { fetchFn: hangingFetch(), timeoutMs: 10 }),
    /skills\.sh search failed: timed out after 10ms/,
  );
  await assert.rejects(
    searchGitHub("x", { fetchFn: hangingFetch(), timeoutMs: 10 }),
    /GitHub search failed: timed out after 10ms/,
  );

  const controller = new AbortController();
  const promise = searchSkillsSh("x", {
    fetchFn: hangingFetch(),
    signal: controller.signal,
    timeoutMs: 5_000,
  });
  controller.abort();
  await assert.rejects(promise, /skills\.sh search failed: request aborted/);

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    searchGitHub("x", {
      fetchFn: jsonFetch({ items: [] }),
      signal: preAborted.signal,
    }),
    /GitHub search failed: request aborted/,
  );

  await assert.rejects(
    searchSkillsSh("x", { fetchFn: jsonFetch([]), timeoutMs: 0 }),
    /timeoutMs must be a positive number/,
  );
});

test("github client parses repository search items and field fallbacks", async () => {
  const seen: SeenRequest[] = [];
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
          null,
          {},
          { name: "no-full-name" },
          { full_name: "fallback-owner/fallback-repo" },
          { full_name: "malformed-owner/" },
        ],
      },
      seen,
    ),
  });
  assert.match(seen[0]?.url ?? "", /api\.github\.com\/search\/repositories/);
  assert.equal(results.length, 4);
  assert.equal(results[0]?.source, "github");
  assert.equal(results[0]?.owner, "example");
  assert.equal(results[0]?.repo, "agent-skills");
  assert.equal(results[0]?.href, "https://github.com/example/agent-skills");
  assert.equal(results[1]?.id, "no-full-name");
  assert.equal(results[1]?.repo, "no-full-name");
  assert.equal(results[1]?.owner, undefined);
  assert.equal(results[2]?.id, "fallback-owner/fallback-repo");
  assert.equal(results[2]?.owner, "fallback-owner");
  assert.equal(results[2]?.repo, "fallback-repo");
  assert.equal(results[2]?.name, "fallback-owner/fallback-repo");
  assert.equal(results[3]?.owner, "malformed-owner");
  assert.equal(results[3]?.repo, undefined);
  assert.equal(results[3]?.name, "malformed-owner/");
});

test("github client rejects non-OK HTTP responses", async () => {
  const fetchFn: FetchLike = () =>
    Promise.resolve({
      ok: false,
      status: 403,
      json: () => Promise.resolve({ message: "rate limited" }),
    });
  await assert.rejects(
    searchGitHub("x", { fetchFn }),
    /GitHub search failed: HTTP 403/,
  );
});

test("github client requires the items-object shape", async () => {
  assert.deepEqual(
    await searchGitHub("x", { fetchFn: jsonFetch({ items: [] }) }),
    [],
  );
  for (const payload of [[], {}, { items: "nope" }, null]) {
    await assert.rejects(
      searchGitHub("x", { fetchFn: jsonFetch(payload) }),
      /GitHub search failed: unrecognized response shape \(HTTP 200\)/,
    );
  }
});

test("github client wraps malformed JSON and transport errors with cause", async () => {
  const badJson: FetchLike = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("bad json")),
    });
  await assert.rejects(searchGitHub("x", { fetchFn: badJson }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(
      error.message,
      /GitHub search failed: invalid JSON body \(HTTP 200\): bad json/,
    );
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });
  const transport: FetchLike = () =>
    Promise.reject(new Error("socket hang up"));
  await assert.rejects(
    searchGitHub("x", { fetchFn: transport }),
    /GitHub search failed: network request failed: socket hang up/,
  );
});

test("github client sends Authorization only for a non-empty token", async () => {
  await withGitHubToken(undefined, async () => {
    const seen: SeenRequest[] = [];
    await searchGitHub("x", {
      token: "option-token",
      fetchFn: jsonFetch({ items: [] }, seen),
    });
    assert.equal(seen[0]?.headers?.["Authorization"], "Bearer option-token");

    await searchGitHub("x", { fetchFn: jsonFetch({ items: [] }, seen) });
    assert.equal(seen[1]?.headers?.["Authorization"], undefined);
  });

  await withGitHubToken("env-token", async () => {
    const seen: SeenRequest[] = [];
    await searchGitHub("x", { fetchFn: jsonFetch({ items: [] }, seen) });
    assert.equal(seen[0]?.headers?.["Authorization"], "Bearer env-token");

    await searchGitHub("x", {
      token: "",
      fetchFn: jsonFetch({ items: [] }, seen),
    });
    assert.equal(seen[1]?.headers?.["Authorization"], undefined);
  });
});

test("annotateSearchResults marks name-only matches as ambiguous and includes placements", () => {
  const results: SearchResult[] = [
    { source: "github", id: "a/alpha", name: "alpha" },
    { source: "github", id: "b/beta", name: "beta" },
  ];
  const annotated = annotateSearchResults(results, {
    libraryEntries: [libraryEntry("alpha", "a")],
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
      {
        name: "alpha",
        path: "/home/.claude/skills/alpha",
        hash: "a".repeat(64),
        kind: "linked",
        hostId: "claude",
        scope: "project",
        root: "/home/.claude/skills",
        brokenLink: true,
      },
      {
        name: "beta",
        path: "/home/.cursor/skills/beta",
        hash: null,
        kind: "linked",
        root: "/home/.cursor/skills",
      },
    ],
  });
  assert.equal(annotated[0]?.library.installed, true);
  assert.equal(annotated[0]?.library.match, "name-only");
  assert.equal(annotated[0]?.library.ambiguous, true);
  assert.equal(annotated[0]?.library.revisionHash, undefined);
  assert.equal(annotated[0]?.library.updateAvailable, null);
  assert.deepEqual(annotated[0]?.library.placements, [
    "library:claude:global",
    "linked:claude:project:broken",
  ]);
  assert.equal(annotated[1]?.library.installed, false);
  assert.equal(annotated[1]?.library.match, "none");
  assert.equal(annotated[1]?.library.ambiguous, false);
  assert.equal(annotated[1]?.library.updateAvailable, null);
  assert.deepEqual(annotated[1]?.library.placements, [
    "linked:unhosted:global",
  ]);
  assert.equal("library" in results[0]!, false);
});

test("identity provenance disambiguates same-name results and collisions stay ambiguous", () => {
  const results: SearchResult[] = [
    {
      source: "github",
      id: "owner/repo/alpha",
      name: "alpha",
      owner: "Owner",
      repo: "Repo",
      folderPath: "skills/alpha",
      href: "https://github.com/Owner/Repo",
    },
    {
      source: "github",
      id: "other/repo/alpha",
      name: "alpha",
      owner: "other",
      repo: "repo",
      folderPath: "skills/other",
      href: "https://github.com/other/repo",
    },
    {
      source: "skills-sh",
      id: "x/gamma",
      name: "gamma",
      folderPath: "skills/gamma",
    },
  ];
  const annotated = annotateSearchResults(results, {
    libraryEntries: [libraryEntry("alpha", "a"), libraryEntry("gamma", "g")],
    libraryProvenance: [
      {
        name: "alpha",
        hash: "a".repeat(64),
        libraryPath: "/lib/alpha",
        owner: "owner",
        repo: "repo",
        folderPath: "skills/alpha",
        sourceUrl: "https://github.com/owner/repo",
      },
      {
        name: "gamma",
        hash: "g".repeat(64),
        libraryPath: "/lib/gamma",
        folderPath: "skills/gamma-other",
      },
    ],
  });
  assert.equal(annotated[0]?.library.match, "identity");
  assert.equal(annotated[0]?.library.ambiguous, false);
  assert.equal(annotated[0]?.library.revisionHash, "a".repeat(64));
  assert.equal(annotated[0]?.library.updateAvailable, null);
  assert.equal(annotated[1]?.library.match, "name-only");
  assert.equal(annotated[1]?.library.ambiguous, true);
  assert.equal(annotated[1]?.library.revisionHash, undefined);
  assert.equal(annotated[2]?.library.match, "name-only");
  assert.equal(annotated[2]?.library.ambiguous, true);
});

test("provenance identity is bound to the current Library entry hash and path (R-002)", () => {
  const entry = libraryEntry("alpha", "b", "/lib/alpha");
  const resultA: SearchResult = {
    source: "github",
    id: "owner/repo/alpha",
    name: "alpha",
    owner: "owner",
    repo: "repo",
    folderPath: "skills/alpha",
    href: "https://github.com/owner/repo",
  };

  // Stale install history hash no longer matches the scanned entry.
  const staleHash = annotateSearchResults([resultA], {
    libraryEntries: [entry],
    libraryProvenance: [
      {
        name: "alpha",
        hash: "a".repeat(64),
        libraryPath: "/lib/alpha",
        owner: "owner",
        repo: "repo",
        folderPath: "skills/alpha",
        sourceUrl: "https://github.com/owner/repo",
      },
    ],
  });
  assert.equal(staleHash[0]?.library.match, "name-only");
  assert.equal(staleHash[0]?.library.ambiguous, true);
  assert.equal(staleHash[0]?.library.revisionHash, undefined);

  // Same hash recorded for a different Library location is not current.
  const otherLibrary = annotateSearchResults([resultA], {
    libraryEntries: [entry],
    libraryProvenance: [
      {
        name: "alpha",
        hash: "b".repeat(64),
        libraryPath: "/other-library/alpha",
        owner: "owner",
        repo: "repo",
      },
    ],
  });
  assert.equal(otherLibrary[0]?.library.match, "name-only");
  assert.equal(otherLibrary[0]?.library.revisionHash, undefined);

  // Only the latest bound provenance record is current: older history for
  // the same name/hash/path cannot reassert identity for a changed source.
  const results: SearchResult[] = [
    resultA,
    {
      source: "github",
      id: "other/repo/alpha",
      name: "alpha",
      owner: "other",
      repo: "repo",
      href: "https://github.com/other/repo",
    },
  ];
  const latest = annotateSearchResults(results, {
    libraryEntries: [entry],
    libraryProvenance: [
      {
        name: "alpha",
        hash: "b".repeat(64),
        libraryPath: "/lib/alpha",
        owner: "owner",
        repo: "repo",
      },
      {
        name: "alpha",
        hash: "b".repeat(64),
        libraryPath: "/lib/alpha",
        owner: "other",
        repo: "repo",
      },
    ],
  });
  assert.equal(latest[0]?.library.match, "name-only");
  assert.equal(latest[0]?.library.revisionHash, undefined);
  assert.equal(latest[1]?.library.match, "identity");
  assert.equal(latest[1]?.library.revisionHash, "b".repeat(64));
});

test("update provenance without libraryPath binds by hash and href equality", () => {
  const annotated = annotateSearchResults(
    [
      {
        source: "github",
        id: "x/alpha",
        name: "alpha",
        href: "https://github.com/Owner/Repo",
      },
    ],
    {
      libraryEntries: [libraryEntry("alpha", "c", "/lib/alpha")],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "a".repeat(64),
          libraryPath: "/lib/alpha",
          sourceUrl: "https://github.com/old/repo",
        },
        {
          name: "alpha",
          hash: "c".repeat(64),
          sourceUrl: "https://github.com/owner/repo",
        },
      ],
    },
  );
  assert.equal(annotated[0]?.library.match, "identity");
  assert.equal(annotated[0]?.library.revisionHash, "c".repeat(64));
});

test("provenance matching handles repo-spec fallback, path sources, and folder case", () => {
  const entry = libraryEntry("alpha", "d", "/lib/alpha");
  const annotated = annotateSearchResults(
    [
      {
        source: "github",
        id: "1",
        name: "alpha",
        owner: "Owner",
        repo: "Repo",
      },
      {
        source: "github",
        id: "2",
        name: "alpha",
        owner: "Owner",
        repo: "Repo",
        folderPath: "skills/alpha",
      },
      {
        source: "github",
        id: "3",
        name: "alpha",
        folderPath: "Skills/Alpha",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "d".repeat(64),
          source: "Owner/Repo",
        },
      ],
    },
  );
  assert.equal(annotated[0]?.library.match, "identity");
  assert.equal(annotated[1]?.library.match, "identity");

  const pathSource = annotateSearchResults(
    [
      {
        source: "github",
        id: "2",
        name: "alpha",
        owner: "Owner",
        repo: "Repo",
        folderPath: "skills/alpha",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "d".repeat(64),
          libraryPath: "/lib/alpha",
          source: "/Users/me/source/alpha",
          folderPath: "skills/alpha",
        },
      ],
    },
  );
  assert.equal(pathSource[0]?.library.match, "identity");

  const caseSensitiveFolder = annotateSearchResults(
    [
      {
        source: "github",
        id: "3",
        name: "alpha",
        folderPath: "Skills/Alpha",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "d".repeat(64),
          libraryPath: "/lib/alpha",
          folderPath: "skills/alpha",
        },
      ],
    },
  );
  assert.equal(caseSensitiveFolder[0]?.library.match, "name-only");
  assert.equal(caseSensitiveFolder[0]?.library.revisionHash, undefined);
});

test("placements dedupe, exclude unknown/differing hashes for installed entries, and keep uninstalled placements", () => {
  const annotated = annotateSearchResults(
    [
      { source: "github", id: "x/alpha", name: "alpha" },
      { source: "github", id: "x/beta", name: "beta" },
    ],
    {
      libraryEntries: [libraryEntry("alpha", "a")],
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
        {
          name: "alpha",
          path: "/home/.claude/skills/alpha",
          hash: "a".repeat(64),
          kind: "library",
          hostId: "claude",
          scope: "global",
          root: "/lib",
        },
        {
          name: "alpha",
          path: "/home/.cursor/skills/alpha",
          hash: "f".repeat(64),
          kind: "linked",
          hostId: "cursor",
          scope: "global",
          root: "/home/.cursor/skills",
        },
        {
          name: "alpha",
          path: "/home/.claude/skills/broken",
          hash: null,
          kind: "linked",
          hostId: "claude",
          scope: "global",
          root: "/home/.claude/skills",
          brokenLink: true,
        },
        {
          name: "beta",
          path: "/home/.cursor/skills/beta",
          hash: "b".repeat(64),
          kind: "linked",
          hostId: "cursor",
          scope: "global",
          root: "/home/.cursor/skills",
        },
        {
          name: "beta",
          path: "/home/.cursor/skills/broken-beta",
          hash: null,
          kind: "linked",
          hostId: "cursor",
          scope: "global",
          root: "/home/.cursor/skills",
          brokenLink: true,
        },
      ],
    },
  );
  assert.deepEqual(annotated[0]?.library.placements, ["library:claude:global"]);
  assert.equal(annotated[0]?.library.match, "name-only");
  assert.equal(annotated[0]?.library.ambiguous, true);
  assert.equal(annotated[0]?.library.updateAvailable, null);
  assert.deepEqual(annotated[1]?.library.placements, [
    "linked:cursor:global",
    "linked:cursor:global:broken",
  ]);
});

test("duplicate same-name Library entries select the first entry", () => {
  const annotated = annotateSearchResults(
    [
      {
        source: "github",
        id: "x/alpha",
        name: "alpha",
        owner: "owner",
        repo: "repo",
      },
    ],
    {
      libraryEntries: [
        libraryEntry("alpha", "a", "/lib/first/alpha"),
        libraryEntry("alpha", "b", "/lib/second/alpha"),
      ],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "b".repeat(64),
          libraryPath: "/lib/second/alpha",
          owner: "owner",
          repo: "repo",
        },
      ],
    },
  );
  assert.equal(annotated[0]?.library.match, "name-only");
  assert.equal(annotated[0]?.library.revisionHash, undefined);
});

test("annotation match/installed/ambiguous/revisionHash fields stay coherent (R-001)", () => {
  const annotated = annotateSearchResults(
    [
      { source: "github", id: "x/none", name: "none" },
      {
        source: "github",
        id: "x/ambiguous",
        name: "ambiguous",
        owner: "other",
        repo: "repo",
      },
      {
        source: "github",
        id: "x/identity",
        name: "identity",
        owner: "owner",
        repo: "repo",
      },
    ],
    {
      libraryEntries: [
        libraryEntry("ambiguous", "a"),
        libraryEntry("identity", "b"),
      ],
      libraryProvenance: [
        {
          name: "identity",
          hash: "b".repeat(64),
          libraryPath: "/lib/identity",
          owner: "owner",
          repo: "repo",
        },
      ],
    },
  );
  for (const result of annotated) {
    const library = result.library;
    if (library.match === "identity") {
      assert.equal(library.installed, true);
      assert.equal(library.ambiguous, false);
      assert.equal(typeof library.revisionHash, "string");
    } else if (library.match === "name-only") {
      assert.equal(library.installed, true);
      assert.equal(library.ambiguous, true);
      assert.equal(library.revisionHash, undefined);
    } else {
      assert.equal(library.installed, false);
      assert.equal(library.ambiguous, false);
      assert.equal(library.revisionHash, undefined);
    }
  }
});

test("provenance repo identity is inferred from GitHub source URLs (R-003)", () => {
  const entry = libraryEntry("alpha", "e", "/lib/alpha");
  const httpsInstall = annotateSearchResults(
    [
      {
        source: "skills-sh",
        id: "owner/repo/alpha",
        name: "alpha",
        owner: "owner",
        repo: "repo",
        href: "https://skills.sh/owner/repo/alpha",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "e".repeat(64),
          libraryPath: "/lib/alpha",
          sourceUrl: "https://github.com/Owner/Repo.git",
        },
      ],
    },
  );
  assert.equal(httpsInstall[0]?.library.match, "identity");
  assert.equal(httpsInstall[0]?.library.revisionHash, "e".repeat(64));

  const sshInstall = annotateSearchResults(
    [
      {
        source: "skills-sh",
        id: "owner/repo/alpha",
        name: "alpha",
        owner: "Owner",
        repo: "Repo",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "e".repeat(64),
          libraryPath: "/lib/alpha",
          sourceUrl: "git@github.com:owner/repo.git",
        },
      ],
    },
  );
  assert.equal(sshInstall[0]?.library.match, "identity");

  const mismatch = annotateSearchResults(
    [
      {
        source: "skills-sh",
        id: "other/repo/alpha",
        name: "alpha",
        owner: "other",
        repo: "repo",
      },
    ],
    {
      libraryEntries: [entry],
      libraryProvenance: [
        {
          name: "alpha",
          hash: "e".repeat(64),
          libraryPath: "/lib/alpha",
          sourceUrl: "https://github.com/owner/repo",
        },
      ],
    },
  );
  assert.equal(mismatch[0]?.library.match, "name-only");
  assert.equal(mismatch[0]?.library.revisionHash, undefined);
});
