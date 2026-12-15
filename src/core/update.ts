import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  copyPristine,
  fetchSkillSource,
  parseInstallSpec,
} from "../sources/install.js";
import { appendJournalEntry, readJournalEntries } from "../state/journal.js";
import {
  ensureDataLayout,
  snapshotDirForHash,
  type StatePaths,
} from "../state/paths.js";
import { hashTree, isVolatileDirName, isVolatileFileName } from "./hash.js";
import { scanSkillFolder, type SecurityScanResult } from "./security-flags.js";

function contentDigest(content: Buffer): string {
  const normalized = content.includes(0)
    ? content
    : Buffer.from(content.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  return createHash("sha256").update(normalized).digest("hex");
}

/** Map of relative path ("/" separated) → content digest, volatile paths skipped. */
async function buildFileMap(root: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  async function walk(dir: string, rel: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (isVolatileDirName(entry.name) || isVolatileFileName(entry.name)) {
        continue;
      }
      const full = join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        const target = await stat(full).catch(() => null);
        if (!target) continue;
        isDir = target.isDirectory();
        isFile = target.isFile();
      }
      if (isDir) {
        await walk(full, relPath);
      } else if (isFile) {
        map.set(relPath, contentDigest(await readFile(full)));
      }
    }
  }
  await walk(root, "");
  return map;
}

export interface GuardedUpdateInput {
  name: string;
  spec: string;
  libraryDir: string;
  paths: StatePaths;
  folderPath?: string;
  ref?: string;
  commit?: string;
  baseHash?: string;
}

export interface GuardedUpdateCheck {
  name: string;
  blocked: boolean;
  baseHash: string;
  localHash: string;
  upstreamHash: string;
  upstreamChanges: string[];
  localChanges: string[];
  conflicts: string[];
  security: SecurityScanResult;
  resolvedCommit?: string;
  sourceUrl?: string;
}

interface PreparedUpdate extends GuardedUpdateCheck {
  tempRoot: string;
  skillDir: string;
  localDir: string;
  upstreamMap: Map<string, string>;
}

async function findBaseHash(
  name: string,
  paths: StatePaths,
  explicit?: string,
): Promise<string> {
  if (explicit) return explicit;
  const entries = await readJournalEntries(paths);
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i] ?? {};
    const type = entry["type"];
    if (
      (type === "install" ||
        type === "delegated-import" ||
        type === "update") &&
      entry["name"] === name &&
      typeof entry["hash"] === "string"
    ) {
      return entry["hash"];
    }
  }
  throw new Error(
    `no base snapshot recorded for "${name}"; install it with prismctl install first`,
  );
}

async function prepareUpdate(
  input: GuardedUpdateInput,
): Promise<PreparedUpdate> {
  const localDir = join(input.libraryDir, input.name);
  const localInfo = await stat(localDir).catch((error: unknown) => {
    throw new Error(`library skill not found: ${input.name}`, { cause: error });
  });
  if (!localInfo.isDirectory()) {
    throw new Error(`library skill is not a directory: ${input.name}`);
  }

  const baseHash = await findBaseHash(input.name, input.paths, input.baseHash);
  const baseDir = snapshotDirForHash(input.paths, baseHash);
  const baseInfo = await stat(baseDir).catch((error: unknown) => {
    throw new Error(
      `base snapshot missing for "${input.name}" (${baseHash}); reinstall to capture a new base`,
      { cause: error },
    );
  });
  if (!baseInfo.isDirectory()) {
    throw new Error(`base snapshot is not a directory: ${baseDir}`);
  }

  const tempRoot = await mkdtemp(join(tmpdir(), "prismctl-update-"));
  try {
    const fetched = await fetchSkillSource({
      specish: parseInstallSpec(input.spec),
      tempRoot,
      ...(input.folderPath !== undefined
        ? { folderPath: input.folderPath }
        : {}),
      ...(input.ref !== undefined ? { ref: input.ref } : {}),
      ...(input.commit !== undefined ? { commit: input.commit } : {}),
    });

    const baseMap = await buildFileMap(baseDir);
    const localMap = await buildFileMap(localDir);
    const upstreamMap = await buildFileMap(fetched.skillDir);

    const upstreamChanges: string[] = [];
    const localChanges: string[] = [];
    const conflicts: string[] = [];
    const allPaths = new Set<string>([
      ...baseMap.keys(),
      ...localMap.keys(),
      ...upstreamMap.keys(),
    ]);
    for (const path of [...allPaths].sort()) {
      const base = baseMap.get(path);
      const local = localMap.get(path);
      const upstream = upstreamMap.get(path);
      if (local === upstream) continue;
      if (base === local) {
        upstreamChanges.push(path);
      } else if (base === upstream) {
        localChanges.push(path);
      } else {
        conflicts.push(path);
      }
    }

    const security = await scanSkillFolder(fetched.skillDir);
    return {
      name: input.name,
      blocked: conflicts.length > 0,
      baseHash,
      localHash: (await hashTree(localDir)).hash,
      upstreamHash: (await hashTree(fetched.skillDir)).hash,
      upstreamChanges,
      localChanges,
      conflicts,
      security,
      ...(fetched.resolvedCommit !== undefined
        ? { resolvedCommit: fetched.resolvedCommit }
        : {}),
      ...(fetched.sourceUrl !== undefined
        ? { sourceUrl: fetched.sourceUrl }
        : {}),
      tempRoot,
      skillDir: fetched.skillDir,
      localDir,
      upstreamMap,
    };
  } catch (error) {
    await rm(tempRoot, { recursive: true, force: true });
    throw error;
  }
}

function toCheck(prepared: PreparedUpdate): GuardedUpdateCheck {
  const { tempRoot, skillDir, localDir, upstreamMap, ...check } = prepared;
  void tempRoot;
  void skillDir;
  void localDir;
  void upstreamMap;
  return check;
}

/** Read-only guarded update check (FR-018/FR-019): fetches to temp, diffs, writes nothing. */
export async function checkGuardedUpdate(
  input: GuardedUpdateInput,
): Promise<GuardedUpdateCheck> {
  const prepared = await prepareUpdate(input);
  try {
    return toCheck(prepared);
  } finally {
    await rm(prepared.tempRoot, { recursive: true, force: true });
  }
}

export interface ApplyGuardedUpdateInput extends GuardedUpdateInput {
  acknowledgeRisk?: boolean;
}

/**
 * Applies upstream-only changes on top of the Library revision (FR-019):
 * blocked plans and unacknowledged high-risk scans refuse with zero writes
 * to the Library. Local-only changes are kept; both-sides-changed files
 * block. The upstream folder becomes the new pristine base snapshot.
 */
export async function applyGuardedUpdate(
  input: ApplyGuardedUpdateInput,
): Promise<GuardedUpdateCheck> {
  const prepared = await prepareUpdate(input);
  try {
    if (prepared.blocked) {
      throw new Error(
        `guarded update blocked for "${prepared.name}": both sides changed ${prepared.conflicts.join(", ")}; nothing applied`,
      );
    }
    if (prepared.security.highRisk && !input.acknowledgeRisk) {
      const flags = prepared.security.flags
        .map((f) => `${f.kind} (${f.severity}) at ${f.file}: ${f.detail}`)
        .join("; ");
      throw new Error(
        `upstream for "${prepared.name}" has high-risk flags requiring acknowledgement (--acknowledge-risk): ${flags}`,
      );
    }

    await ensureDataLayout(input.paths);
    for (const path of prepared.upstreamChanges) {
      const dest = join(prepared.localDir, path);
      if (!prepared.upstreamMap.has(path)) {
        await rm(dest, { force: true });
      } else {
        await mkdir(dirname(dest), { recursive: true });
        await cp(join(prepared.skillDir, path), dest);
      }
    }

    const snapshotDir = snapshotDirForHash(input.paths, prepared.upstreamHash);
    const snapshotExists = await stat(snapshotDir).then(
      (info) => info.isDirectory(),
      () => false,
    );
    if (!snapshotExists) {
      await copyPristine(prepared.skillDir, snapshotDir);
    }

    await appendJournalEntry(input.paths, {
      type: "update",
      name: prepared.name,
      hash: prepared.upstreamHash,
      baseHash: prepared.baseHash,
      ...(prepared.resolvedCommit !== undefined
        ? { resolvedCommit: prepared.resolvedCommit }
        : {}),
      ...(prepared.sourceUrl !== undefined
        ? { sourceUrl: prepared.sourceUrl }
        : {}),
      upstreamChanges: prepared.upstreamChanges,
      localChanges: prepared.localChanges,
      snapshotDir,
    });

    return toCheck(prepared);
  } finally {
    await rm(prepared.tempRoot, { recursive: true, force: true });
  }
}
