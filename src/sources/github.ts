import {
  fetchSearchJson,
  isRecord,
  resolveSearchLimit,
  stringField,
  validateSearchQuery,
  type SearchRequestOptions,
} from "./skills-sh.js";
import type { SearchResult } from "./types.js";

/**
 * GitHub repository search client (T018). Uses the public repository
 * search API; an optional token (`options.token` or `GITHUB_TOKEN`)
 * raises rate limits but is never required.
 */

export interface GitHubSearchOptions extends SearchRequestOptions {
  token?: string;
}

function extractGitHubItems(
  label: string,
  data: unknown,
  status: number,
): unknown[] {
  if (isRecord(data) && Array.isArray(data["items"])) {
    return data["items"] as unknown[];
  }
  throw new Error(
    `${label} search failed: unrecognized response shape (HTTP ${status})`,
  );
}

export async function searchGitHub(
  query: string,
  options: GitHubSearchOptions = {},
): Promise<SearchResult[]> {
  const label = "GitHub";
  validateSearchQuery(label, query);
  const limit = resolveSearchLimit(label, options.limit);
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}+in:name,description&per_page=${String(limit)}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "prismctl",
  };
  const token = options.token ?? process.env["GITHUB_TOKEN"];
  if (token !== undefined && token.length > 0) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const { data, status } = await fetchSearchJson(label, url, headers, {
    ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const items = extractGitHubItems(label, data, status);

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
    const segments = fullName === undefined ? [] : fullName.split("/");
    const owner = ownerLogin ?? (segments[0] || undefined);
    if (owner !== undefined) result.owner = owner;
    const fromFullName = segments[1];
    const repo =
      fromFullName !== undefined && fromFullName.length > 0
        ? fromFullName
        : name.includes("/")
          ? undefined
          : name;
    if (repo !== undefined && repo.length > 0) result.repo = repo;

    results.push(result);
  }
  return results;
}
