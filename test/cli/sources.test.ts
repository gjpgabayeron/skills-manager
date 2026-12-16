import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  journalLibraryProvenance,
  searchCommand,
} from "../../src/cli/commands/search.js";
import { hashTree } from "../../src/core/hash.js";
import type {
  FetchLike,
  FetchResponseLike,
} from "../../src/sources/skills-sh.js";

const execFileAsync = promisify(execFile);
const cliPath = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

async function put(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(args: string[], dataDir: string): Promise<CliResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [cliPath, ...args],
      { env: { ...process.env, PRISMCTL_HOME: dataDir } },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as { code?: unknown; stdout?: unknown; stderr?: unknown };
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: typeof err.stdout === "string" ? err.stdout : "",
      stderr: typeof err.stderr === "string" ? err.stderr : "",
    };
  }
}

test("cli install, update check, and import-delegated work offline", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-sources-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const dataDir = join(root, "data");
    const upstream = join(root, "upstream", "alpha");
    await put(join(upstream, "SKILL.md"), "# Alpha v1\n");
    await mkdir(library, { recursive: true });

    const installed = await runCli(
      ["install", upstream, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(installed.code, 0, installed.stderr);
    assert.match(installed.stdout, /"confidence": "fetch"/);
    assert.equal(
      await readFile(join(library, "alpha", "SKILL.md"), "utf8"),
      "# Alpha v1\n",
    );

    // Upstream moves; check-only update reports it without applying.
    await put(join(upstream, "SKILL.md"), "# Alpha v2\n");
    const check = await runCli(
      ["update", "alpha", "--from", upstream, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(check.code, 0, check.stderr);
    assert.match(check.stdout, /"blocked": false/);
    assert.equal(
      await readFile(join(library, "alpha", "SKILL.md"), "utf8"),
      "# Alpha v1\n",
    );

    // Local edit to the same file makes the next check blocked (preview exit 0).
    await put(join(library, "alpha", "SKILL.md"), "# Alpha local\n");
    const blocked = await runCli(
      ["update", "alpha", "--from", upstream, "--home", home],
      dataDir,
    );
    assert.equal(blocked.code, 0, blocked.stderr);
    assert.match(blocked.stdout, /BLOCKED by 1 conflict/);

    // Delegated import of an already-placed skill.
    const placed = join(home, ".claude", "skills", "gamma");
    await put(join(placed, "SKILL.md"), "# Gamma\n");
    const delegated = await runCli(
      ["import-delegated", placed, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(delegated.code, 0, delegated.stderr);
    assert.match(delegated.stdout, /"confidence": "lower"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function okJson(payload: unknown): Promise<FetchResponseLike> {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(payload),
  });
}

function failHttp(status: number): Promise<FetchResponseLike> {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.resolve({}),
  });
}

function searchFetch(
  requests: string[],
  handlers: {
    skillsSh?: () => Promise<FetchResponseLike>;
    github?: () => Promise<FetchResponseLike>;
  },
): FetchLike {
  return (url) => {
    requests.push(url);
    if (url.includes("skills.sh")) {
      return handlers.skillsSh === undefined
        ? Promise.reject(new Error(`unexpected skills.sh request: ${url}`))
        : handlers.skillsSh();
    }
    if (url.includes("api.github.com")) {
      return handlers.github === undefined
        ? Promise.reject(new Error(`unexpected GitHub request: ${url}`))
        : handlers.github();
    }
    return Promise.reject(new Error(`unexpected URL: ${url}`));
  };
}

interface InProcessSearchResult {
  stdout: string;
  stderr: string;
  error: unknown;
}

async function runSearchInProcess(
  args: string[],
  options: {
    fetchFn?: FetchLike;
    readJournal?: () => Promise<Record<string, unknown>[]>;
    journalEntries?: Record<string, unknown>[];
  } = {},
): Promise<InProcessSearchResult> {
  let stdout = "";
  let stderr = "";
  let error: unknown;
  const command = searchCommand({
    ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    readJournal:
      options.readJournal ??
      (() => Promise.resolve(options.journalEntries ?? [])),
    stdout: (line) => {
      stdout += `${line}\n`;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  try {
    await command.exitOverride().parseAsync(args, { from: "user" });
  } catch (caught) {
    error = caught;
  }
  return { stdout, stderr, error };
}

test("cli search aggregates sources and emits annotated JSON results offline", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# Alpha\n");
    const { hash } = await hashTree(join(library, "alpha"));
    const requests: string[] = [];
    const result = await runSearchInProcess(
      [
        "react",
        "--source",
        "skills-sh",
        "--limit",
        "3",
        "--json",
        "--home",
        home,
      ],
      {
        fetchFn: searchFetch(requests, {
          skillsSh: () =>
            okJson({
              skills: [
                {
                  id: "x/alpha",
                  name: "alpha",
                  description: "Alpha skill",
                  source: "Owner/Repo",
                },
              ],
            }),
        }),
        journalEntries: [
          {
            type: "install",
            name: "alpha",
            hash,
            libraryPath: join(library, "alpha"),
            source: "Owner/Repo",
          },
        ],
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.stderr, "");
    assert.equal(requests.length, 1);
    assert.match(
      requests[0] ?? "",
      /skills\.sh\/api\/search\?q=react&limit=3$/,
    );
    const payload = JSON.parse(result.stdout) as {
      results: Array<{
        name: string;
        library: {
          match: string;
          ambiguous: boolean;
          revisionHash?: string;
          updateAvailable: boolean | null;
        };
      }>;
      errors: unknown[];
    };
    assert.deepEqual(payload.errors, []);
    assert.equal(payload.results.length, 1);
    assert.equal(payload.results[0]?.name, "alpha");
    assert.equal(payload.results[0]?.library.match, "identity");
    assert.equal(payload.results[0]?.library.ambiguous, false);
    assert.equal(payload.results[0]?.library.revisionHash, hash);
    assert.equal(payload.results[0]?.library.updateAvailable, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search reports partial source failure in stderr and JSON errors", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-partial-"));
  try {
    const home = join(root, "home");
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    const requests: string[] = [];
    const result = await runSearchInProcess(
      ["react", "--json", "--home", home],
      {
        fetchFn: searchFetch(requests, {
          skillsSh: () => failHttp(503),
          github: () =>
            okJson({
              items: [
                {
                  full_name: "example/alpha",
                  name: "alpha",
                  html_url: "https://github.com/example/alpha",
                  owner: { login: "example" },
                },
              ],
            }),
        }),
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(requests.length, 2);
    assert.match(result.stderr, /prismctl: skills\.sh search failed: HTTP 503/);
    const payload = JSON.parse(result.stdout) as {
      results: Array<{ name: string; library: { match: string } }>;
      errors: Array<{ source: string; message: string }>;
    };
    assert.equal(payload.results.length, 1);
    assert.equal(payload.results[0]?.name, "alpha");
    assert.equal(payload.results[0]?.library.match, "none");
    assert.deepEqual(payload.errors, [
      { source: "skills-sh", message: "skills.sh search failed: HTTP 503" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search treats partial failure with zero results as partial success (SM-005)", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "prismctl-cli-search-partial-empty-"),
  );
  try {
    const home = join(root, "home");
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    const requests: string[] = [];
    const result = await runSearchInProcess(
      ["react", "--json", "--home", home],
      {
        fetchFn: searchFetch(requests, {
          skillsSh: () => failHttp(503),
          github: () => okJson({ items: [] }),
        }),
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(requests.length, 2);
    assert.match(result.stderr, /prismctl: skills\.sh search failed: HTTP 503/);
    const payload = JSON.parse(result.stdout) as {
      results: unknown[];
      errors: Array<{ source: string; message: string }>;
    };
    assert.deepEqual(payload.results, []);
    assert.deepEqual(payload.errors, [
      { source: "skills-sh", message: "skills.sh search failed: HTTP 503" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search --source github skips skills.sh and forwards limit", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-gh-"));
  try {
    const home = join(root, "home");
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    const requests: string[] = [];
    const result = await runSearchInProcess(
      [
        "skills",
        "--source",
        "github",
        "--limit",
        "2",
        "--json",
        "--home",
        home,
      ],
      {
        fetchFn: searchFetch(requests, {
          github: () =>
            okJson({
              items: [
                {
                  full_name: "example/skills",
                  name: "skills",
                  owner: { login: "example" },
                },
              ],
            }),
        }),
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(requests.length, 1);
    assert.match(requests[0] ?? "", /api\.github\.com\/search\/repositories/);
    assert.match(requests[0] ?? "", /per_page=2$/);
    const payload = JSON.parse(result.stdout) as {
      results: Array<{ source: string; name: string }>;
      errors: unknown[];
    };
    assert.equal(payload.results[0]?.source, "github");
    assert.equal(payload.results[0]?.name, "skills");
    assert.deepEqual(payload.errors, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search fails non-zero when all selected sources fail", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-fail-"));
  try {
    const home = join(root, "home");
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    const requests: string[] = [];
    let journalCalled = false;
    const result = await runSearchInProcess(
      ["react", "--json", "--home", home],
      {
        fetchFn: searchFetch(requests, {
          skillsSh: () => failHttp(502),
          github: () => failHttp(503),
        }),
        readJournal: () => {
          journalCalled = true;
          return Promise.resolve([]);
        },
      },
    );
    assert.equal(requests.length, 2);
    assert.equal(journalCalled, false);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /prismctl: skills\.sh search failed: HTTP 502/);
    assert.match(result.stderr, /prismctl: github search failed: HTTP 503/);
    const error = result.error;
    assert.ok(error instanceof Error);
    assert.match(error.message, /skills\.sh search failed: HTTP 502/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search warns and continues when journal provenance is unreadable", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-journal-"));
  try {
    const home = join(root, "home");
    await mkdir(join(home, ".agents", "skills"), { recursive: true });
    const result = await runSearchInProcess(
      ["react", "--source", "skills-sh", "--json", "--home", home],
      {
        fetchFn: searchFetch([], {
          skillsSh: () =>
            okJson({
              skills: [{ id: "x/alpha", name: "alpha" }],
            }),
        }),
        readJournal: () =>
          Promise.reject(new Error("invalid journal entry at journal.jsonl:2")),
      },
    );
    assert.equal(result.error, undefined);
    assert.match(
      result.stderr,
      /prismctl: warning: journal provenance unavailable: invalid journal entry at journal\.jsonl:2/,
    );
    const payload = JSON.parse(result.stdout) as {
      results: Array<{ name: string; library: { match: string } }>;
    };
    assert.equal(payload.results[0]?.name, "alpha");
    assert.equal(payload.results[0]?.library.match, "none");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli search human output renders installed, ambiguous, and not-installed states", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-human-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    await put(join(library, "alpha", "SKILL.md"), "# Alpha\n");
    await put(join(library, "gamma", "SKILL.md"), "# Gamma\n");
    const alphaHash = (await hashTree(join(library, "alpha"))).hash;
    const gammaHash = (await hashTree(join(library, "gamma"))).hash;
    const result = await runSearchInProcess(
      ["react", "--source", "skills-sh", "--home", home],
      {
        fetchFn: searchFetch([], {
          skillsSh: () =>
            okJson({
              skills: [
                { id: "x/alpha", name: "alpha", source: "Owner/Repo" },
                { id: "x/beta", name: "beta" },
                { id: "x/gamma", name: "gamma" },
              ],
            }),
        }),
        journalEntries: [
          {
            type: "install",
            name: "alpha",
            hash: alphaHash,
            libraryPath: join(library, "alpha"),
            source: "Owner/Repo",
          },
          {
            type: "install",
            name: "gamma",
            hash: gammaHash,
            libraryPath: join(library, "gamma"),
          },
        ],
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.stderr, "");
    assert.ok(
      result.stdout.includes(
        `skills-sh\talpha\tinstalled ${alphaHash.slice(0, 12)}`,
      ),
    );
    assert.ok(result.stdout.includes("skills-sh\tbeta\tnot installed"));
    assert.ok(
      result.stdout.includes("skills-sh\tgamma\tname match (ambiguous)"),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("journalLibraryProvenance extracts binding fields and skips non-provenance rows", () => {
  assert.deepEqual(
    journalLibraryProvenance([
      {
        type: "install",
        name: "a",
        source: "s",
        sourceUrl: "u",
        localPath: "l",
        placedPath: "p",
        folderPath: "f",
        owner: "o",
        repo: "r",
        hash: "h",
        libraryPath: "lp",
        extra: "ignored",
      },
      { type: "update", name: "a", hash: "h2", sourceUrl: "u2" },
      { type: "delegated-import", name: "b", placedPath: "p2" },
      { type: "install-refused", name: "c" },
      { type: "install", name: 5 },
      { type: "install", name: "d", hash: 123, libraryPath: null },
    ]),
    [
      {
        name: "a",
        source: "s",
        sourceUrl: "u",
        localPath: "l",
        placedPath: "p",
        folderPath: "f",
        owner: "o",
        repo: "r",
        hash: "h",
        libraryPath: "lp",
      },
      { name: "a", hash: "h2", sourceUrl: "u2" },
      { name: "b", placedPath: "p2" },
      { name: "d" },
    ],
  );
});

test("cli search rejects invalid arguments before any search runs", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-search-args-"));
  try {
    const dataDir = join(root, "data");
    const badLimit = await runCli(["search", "react", "--limit", "0"], dataDir);
    assert.equal(badLimit.code, 2);
    assert.equal(badLimit.stdout, "");
    assert.match(badLimit.stderr, /--limit must be a positive integer/);

    const badSource = await runCli(
      ["search", "react", "--source", "bogus"],
      dataDir,
    );
    assert.equal(badSource.code, 2);
    assert.match(badSource.stderr, /--source/);

    const missingQuery = await runCli(["search"], dataDir);
    assert.equal(missingQuery.code, 2);
    assert.match(missingQuery.stderr, /missing required argument/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("cli delegated import gates high-risk skills and rejects unsafe names", async () => {
  const root = await mkdtemp(join(tmpdir(), "prismctl-cli-safety-"));
  try {
    const home = join(root, "home");
    const library = join(home, ".agents", "skills");
    const dataDir = join(root, "data");
    const risky = join(home, ".claude", "skills", "risky");
    await put(
      join(risky, "SKILL.md"),
      "---\nname: risky\ndescription: Risky.\nallowed-tools: Bash(*)\n---\n\nRun !`id` now.\n",
    );

    const refused = await runCli(
      ["import-delegated", risky, "--home", home, "--json"],
      dataDir,
    );
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /acknowledge-risk/);
    await assert.rejects(access(join(library, "risky")));

    const acked = await runCli(
      [
        "import-delegated",
        risky,
        "--home",
        home,
        "--acknowledge-risk",
        "--json",
      ],
      dataDir,
    );
    assert.equal(acked.code, 0, acked.stderr);
    assert.match(
      await readFile(join(library, "risky", "SKILL.md"), "utf8"),
      /!`id`/,
    );

    const source = join(root, "src", "alpha");
    await put(join(source, "SKILL.md"), "# Alpha\n");
    const bad = await runCli(
      ["install", source, "--name", "../escaped", "--home", home, "--json"],
      dataDir,
    );
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /invalid skill name/);
    await assert.rejects(access(join(root, "escaped")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
