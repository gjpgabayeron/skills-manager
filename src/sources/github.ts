import type { FetchLike } from "./skills-sh.js";
import type { SearchResult } from "./types.js";

/**
 * GitHub repository search client (T018). Uses the public repository
 * search API; an optional token (`options.token` or `GITHUB_TOKEN`)
 * raises rate limits but is never required.
 */

export interface GitHubSearchOptions {
  fetchFn?: FetchLike;
  token?: string;
  limit?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export async function searchGitHub(
  query: string,
  options: GitHubSearchOptions = {},
): Promise<SearchResult[]> {
  const doFetch: FetchLike =
    options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const limit = options.limit ?? 20;
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}+in:name,description&per_page=${limit}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "prismctl",
  };
  const token = options.token ?? process.env["GITHUB_TOKEN"];
  if (token !== undefined && token.length > 0) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await doFetch(url, { headers });
  if (!response.ok) {
    throw new Error(`GitHub search failed: HTTP ${response.status}`);
  }

  const data: unknown = await response.json();
  const items: unknown[] =
    isRecord(data) && Array.isArray(data["items"])
      ? (data["items"] as unknown[])
      : [];

  const results: SearchResult[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const fullName = stringField(item, "full_name");
    const name = stringField(item, "name") ?? fullName ?? "";
    if (!name) continue;

    const result: SearchResult = {
      source: "github",
      id: fullName ?? name,
      name,
    };
    const description = stringField(item, "description");
    if (description !== undefined) result.description = description;
    const href = stringField(item, "html_url");
    if (href !== undefined) result.href = href;

    const ownerRecord = item["owner"];
    const ownerLogin = isRecord(ownerRecord)
      ? stringField(ownerRecord, "login")
      : undefined;
    const owner = ownerLogin ?? (fullName?.split("/")[0] || undefined);
    if (owner !== undefined) result.owner = owner;
    const repo = fullName?.split("/")[1] ?? name;
    result.repo = repo;

    results.push(result);
  }
  return results;
}
