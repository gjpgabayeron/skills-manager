import { appendFile, mkdir, open, readFile } from "node:fs/promises";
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
  // Best-effort durability: flush the append so a crash cannot leave the
  // entry sitting only in the OS page cache. Failure to sync must not
  // fail the operation that already appended.
  try {
    const handle = await open(paths.journalPath, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Ignore: sync is a durability nicety, not correctness.
  }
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
  const lines = raw.split("\n");
  const nonEmpty: { index: number; line: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (line === undefined || line === "") continue;
    nonEmpty.push({ index: i, line });
  }
  const entries: JournalEntry[] = [];
  for (let position = 0; position < nonEmpty.length; position += 1) {
    const { index, line } = nonEmpty[position] as {
      index: number;
      line: string;
    };
    const isLast = position === nonEmpty.length - 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      // A crash mid-append can tear the final line. Tolerate exactly that
      // torn tail instead of bricking every later journal reader; invalid
      // lines anywhere else still fail loudly.
      if (isLast) break;
      throw new Error(
        `invalid journal entry at ${paths.journalPath}:${String(index + 1)}`,
      );
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      if (isLast) break;
      throw new Error(
        `invalid journal entry at ${paths.journalPath}:${String(index + 1)}`,
      );
    }
    entries.push(parsed as JournalEntry);
  }
  return entries;
}
