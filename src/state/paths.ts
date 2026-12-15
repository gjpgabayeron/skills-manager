import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix, win32 } from "node:path";

/**
 * Machine-state layout. All durable, machine-local state (journal, state
 * file, snapshot store, receipts) lives under one data dir, overridable with
 * PRISMCTL_HOME. Nothing here is committed to a project repository.
 */

export interface DataDirOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export function resolveDataDir(options: DataDirOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();

  const p = platform === "win32" ? win32 : posix;
  const override = env["PRISMCTL_HOME"]?.trim();
  if (override !== undefined && override !== "") {
    return p.resolve(override);
  }

  if (platform === "win32") {
    const localAppData = env["LOCALAPPDATA"]?.trim();
    const base =
      localAppData !== undefined && localAppData !== ""
        ? localAppData
        : p.join(home, "AppData", "Local");
    return p.join(base, "prismctl");
  }

  if (platform === "darwin") {
    return p.join(home, "Library", "Application Support", "prismctl");
  }

  const xdg = env["XDG_DATA_HOME"]?.trim();
  const base =
    xdg !== undefined && xdg !== "" ? xdg : p.join(home, ".local", "share");
  return p.join(base, "prismctl");
}

export interface StatePaths {
  dataDir: string;
  statePath: string;
  journalPath: string;
  snapshotsDir: string;
  receiptsDir: string;
}

export function getStatePaths(dataDir: string = resolveDataDir()): StatePaths {
  return {
    dataDir,
    statePath: join(dataDir, "state.json"),
    journalPath: join(dataDir, "journal.jsonl"),
    snapshotsDir: join(dataDir, "snapshots"),
    receiptsDir: join(dataDir, "receipts"),
  };
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Content-addressed snapshot directory for one skill revision hash. */
export function snapshotDirForHash(paths: StatePaths, hash: string): string {
  if (!SHA256_HEX.test(hash)) {
    throw new Error(`invalid content hash: ${hash}`);
  }
  return join(paths.snapshotsDir, hash);
}

/** Create the data dir layout. Explicit — resolution alone never writes. */
export async function ensureDataLayout(paths: StatePaths): Promise<void> {
  await mkdir(paths.snapshotsDir, { recursive: true });
  await mkdir(paths.receiptsDir, { recursive: true });
}
