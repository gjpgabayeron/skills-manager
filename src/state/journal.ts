import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { StatePaths } from "./paths.js";

/**
 * Append-only JSONL journal of machine-local events (scans, applies,
 * rollbacks, updates). One JSON object per line; never committed.
 */

export type JournalEntry = Record<string, unknown>;

export async function appendJournalEntry(
  paths: StatePaths,
  entry: JournalEntry,
): Promise<void> {
  await mkdir(dirname(paths.journalPath), { recursive: true });
  const record: JournalEntry = {
    ts: new Date().toISOString(),
    ...entry,
  };
  await appendFile(paths.journalPath, `${JSON.stringify(record)}\n`, "utf8");
}

export async function readJournalEntries(
  paths: StatePaths,
): Promise<JournalEntry[]> {
  let raw: string;
  try {
    raw = await readFile(paths.journalPath, "utf8");
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "ENOENT"
    ) {
      return [];
    }
    throw error;
  }
  const entries: JournalEntry[] = [];
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (line === undefined || line === "") continue;
    try {
      entries.push(JSON.parse(line) as JournalEntry);
    } catch {
      throw new Error(
        `invalid journal entry at ${paths.journalPath}:${String(i + 1)}`,
      );
    }
  }
  return entries;
}
