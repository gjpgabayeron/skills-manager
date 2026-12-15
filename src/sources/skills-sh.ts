import type { SearchResult } from "./types.js";

/**
 * skills.sh search client (T018).
 *
 * The documented API v1 (`/api/v1/*`) requires a Vercel OIDC token and
 * returns 401 unauthenticated (Phase 0 research §2.1). The legacy
 * unauthenticated `/api/search?q=` endpoint returned results without auth
 * but is undocumented — its stability is unverified. For a thin,
 * unauthenticated installer that is the only usable surface today, so it
 * is the decided fallback; failures surface cleanly with the HTTP status.
 */

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<FetchResponseLike>;

export interface SkillsShSearchOptions {
  fetchFn?: FetchLike;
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

export async function searchSkillsSh(
  query: string,
  options: SkillsShSearchOptions = {},
): Promise<SearchResult[]> {
  const doFetch: FetchLike =
    options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const limit = options.limit ?? 20;
  const url = `https://skills.sh/api/search?q=${encodeURIComponent(query)}&limit=${limit}`;
  const response = await doFetch(url, {
    headers: { "User-Agent": "prismctl", Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`skills.sh search failed: HTTP ${response.status}`);
  }

  const data: unknown = await response.json();
  const items: unknown[] = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data["skills"])
      ? (data["skills"] as unknown[])
      : [];

  const results: SearchResult[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const id =
      stringField(item, "id") ??
      stringField(item, "name") ??
      stringField(item, "source") ??
      "";
    const name = stringField(item, "name") ?? id;
    if (!id && !name) continue;

    const result: SearchResult = { source: "skills-sh", id, name };
    const description = stringField(item, "description");
    if (description !== undefined) result.description = description;
    const href =
      stringField(item, "url") ??
      stringField(item, "href") ??
      stringField(item, "link");
    if (href !== undefined) result.href = href;
    const source = stringField(item, "source");
    if (source !== undefined) {
      const slash = source.indexOf("/");
      if (slash > 0) {
        result.owner = source.slice(0, slash);
        result.repo = source.slice(slash + 1);
      }
    }
    results.push(result);
  }
  return results;
}
