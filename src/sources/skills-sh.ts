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

export interface FetchInitLike {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export type FetchLike = (
  url: string,
  init?: FetchInitLike,
) => Promise<FetchResponseLike>;

export const DEFAULT_SEARCH_TIMEOUT_MS = 15_000;

/** Shared request options for both search clients. */
export interface SearchRequestOptions {
  fetchFn?: FetchLike;
  limit?: number;
  /** Per-request timeout in milliseconds (default 15s). */
  timeoutMs?: number;
  /** Caller cancellation signal; aborts both fetch and body decoding. */
  signal?: AbortSignal;
}

export type SkillsShSearchOptions = SearchRequestOptions;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Validate a search query at the client boundary (SM-004). */
export function validateSearchQuery(label: string, query: string): string {
  if (query.trim().length === 0) {
    throw new Error(`${label} search failed: query must not be empty`);
  }
  return query;
}

/** Validate a search result limit at the client boundary (SM-004). */
export function resolveSearchLimit(
  label: string,
  limit: number | undefined,
): number {
  const resolved = limit ?? 20;
  if (!Number.isInteger(resolved) || resolved <= 0) {
    throw new Error(`${label} search failed: limit must be a positive integer`);
  }
  return resolved;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : String(error);
}

/**
 * Shared JSON fetch pipeline for search clients: bounded timeout via
 * AbortSignal (SM-003), caller cancellation, source-labelled transport/HTTP
 * failures, and source-labelled body decode errors preserving the cause
 * (SM-006).
 */
export async function fetchSearchJson(
  label: string,
  url: string,
  headers: Record<string, string>,
  options: {
    fetchFn?: FetchLike;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ data: unknown; status: number }> {
  const doFetch: FetchLike =
    options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(
      `${label} search failed: timeoutMs must be a positive number`,
    );
  }
  const external = options.signal;
  if (external?.aborted === true) {
    throw new Error(`${label} search failed: request aborted`, {
      cause: external.reason,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = (): void => {
    controller.abort(external?.reason);
  };
  external?.addEventListener("abort", onExternalAbort, { once: true });
  let abortReject: ((reason?: unknown) => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    abortReject = reject;
  });
  const onAbort = (): void => {
    abortReject?.(controller.signal.reason);
  };
  controller.signal.addEventListener("abort", onAbort, { once: true });

  const failure = (error: unknown, context: string): Error => {
    if (timedOut) {
      return new Error(
        `${label} search failed: timed out after ${String(timeoutMs)}ms`,
        { cause: error },
      );
    }
    if (external?.aborted === true) {
      return new Error(`${label} search failed: request aborted`, {
        cause: error,
      });
    }
    return new Error(
      `${label} search failed: ${context}: ${errorMessage(error)}`,
      { cause: error },
    );
  };

  try {
    let response: FetchResponseLike;
    try {
      const fetchPromise = doFetch(url, {
        headers,
        signal: controller.signal,
      });
      response = await Promise.race([fetchPromise, aborted]);
    } catch (error) {
      throw failure(error, "network request failed");
    }
    if (!response.ok) {
      throw new Error(`${label} search failed: HTTP ${response.status}`);
    }
    let data: unknown;
    try {
      const jsonPromise = response.json();
      data = await Promise.race([jsonPromise, aborted]);
    } catch (error) {
      throw failure(error, `invalid JSON body (HTTP ${response.status})`);
    }
    return { data, status: response.status };
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
    controller.signal.removeEventListener("abort", onAbort);
  }
}

function extractSkillsShItems(
  label: string,
  data: unknown,
  status: number,
): unknown[] {
  if (Array.isArray(data)) return data;
  if (isRecord(data) && Array.isArray(data["skills"])) {
    return data["skills"] as unknown[];
  }
  throw new Error(
    `${label} search failed: unrecognized response shape (HTTP ${status})`,
  );
}

export async function searchSkillsSh(
  query: string,
  options: SkillsShSearchOptions = {},
): Promise<SearchResult[]> {
  const label = "skills.sh";
  validateSearchQuery(label, query);
  const limit = resolveSearchLimit(label, options.limit);
  const url = `https://skills.sh/api/search?q=${encodeURIComponent(query)}&limit=${String(limit)}`;
  const { data, status } = await fetchSearchJson(
    label,
    url,
    { "User-Agent": "prismctl", Accept: "application/json" },
    {
      ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
  const items = extractSkillsShItems(label, data, status);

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
      const owner = slash > 0 ? source.slice(0, slash) : "";
      const repo = slash > 0 ? source.slice(slash + 1) : "";
      if (owner.length > 0 && repo.length > 0) {
        result.owner = owner;
        result.repo = repo;
      }
    }
    results.push(result);
  }
  return results;
}
