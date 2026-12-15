import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import {
  ensureVerifiedSnapshot,
  fetchSkillSource,
  parseInstallSpec,
} from "../sources/install.js";
import {
  appendJournalEntry,
  readJournalEntries,
  type JournalEntry,
} from "../state/journal.js";
import {
  ensureDataLayout,
  snapshotDirForHash,
  type StatePaths,
} from "../state/paths.js";
import { hashTree, isVolatileDirName, isVolatileFileName } from "./hash.js";
import {
  requiresAcknowledgement,
  scanSkillFolder,
  type SecurityScanResult,
} from "./security-flags.js";

/** Byte-level CRLF normalization (raw bytes otherwise, like `hashTree`). */
function normalizeCrlfBytes(content: Buffer): Buffer {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < content.length - 1; i++) {
    if (content[i] === 0x0d && content[i + 1] === 0x0a) {
      parts.push(content.subarray(start, i), Buffer.from([0x0a]));
      start = i + 2;
      i++;
    }
  }
  if (parts.length === 0) return content;
  parts.push(content.subarray(start));
  return Buffer.concat(parts);
}

function contentDigest(content: Buffer): string {
  // Hash the raw (CRLF-normalized) bytes: decoding to UTF-8 first would
  // collapse distinct invalid-UTF-8 contents onto the same replacement
  // characters and hide real changes (SM-002).
  return createHash("sha256").update(normalizeCrlfBytes(content)).digest("hex");
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + sep);
}

/**
 * Map of relative path ("/" separated) → content digest, volatile paths
 * skipped. The walk mirrors `hashTree`'s contract (SM-002): broken links
 * and links escaping the root are excluded, and link/directory cycles are
 * not followed (ancestor realpaths are tracked).
 */
async function buildFileMap(root: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const rootReal = await realpath(root);
  async function walk(
    dir: string,
    rel: string,
    ancestors: Set<string>,
  ): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (isVolatileDirName(entry.name) || isVolatileFileName(entry.name)) {
        continue;
      }
      const full = join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      const lst = await lstat(full);
      if (lst.isSymbolicLink()) {
        const target = await stat(full).catch(() => null);
        if (!target) continue;
        const targetReal = await realpath(full);
        if (!isInsideRoot(rootReal, targetReal)) continue;
        if (target.isDirectory()) {
          if (ancestors.has(targetReal)) continue;
          ancestors.add(targetReal);
          await walk(full, relPath, ancestors);
          ancestors.delete(targetReal);
        } else if (target.isFile()) {
          map.set(relPath, contentDigest(await readFile(full)));
        }
        continue;
      }
      if (lst.isDirectory()) {
        const dirReal = await realpath(full);
        ancestors.add(dirReal);
        await walk(full, relPath, ancestors);
        ancestors.delete(dirReal);
      } else if (lst.isFile()) {
        map.set(relPath, contentDigest(await readFile(full)));
      }
    }
  }
  await walk(root, "", new Set([rootReal]));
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
  localMap: Map<string, string>;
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

/**
 * Returns the upstream hash of the latest `update-started` intent for the
 * skill that no later `update` completion entry covers, or null when no
 * apply is dangling. A dangling intent means a previous apply may have
 * been interrupted mid-mutation (SM-006).
 */
async function findDanglingUpdateIntent(
  name: string,
  paths: StatePaths,
): Promise<string | null> {
  const entries = await readJournalEntries(paths);
  let startedIndex = -1;
  let startedHash: string | null = null;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] ?? {};
    if (
      entry["type"] === "update-started" &&
      entry["name"] === name &&
      typeof entry["upstreamHash"] === "string"
    ) {
      startedIndex = i;
      startedHash = entry["upstreamHash"];
    }
  }
  if (startedIndex < 0 || startedHash === null) return null;
  for (let i = startedIndex + 1; i < entries.length; i += 1) {
    const entry = entries[i] ?? {};
    if (
      entry["type"] === "update" &&
      entry["name"] === name &&
      entry["hash"] === startedHash
    ) {
      return null;
    }
  }
  return startedHash;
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

    // SM-001: a merged tree that needs one path to be both a file and a
    // directory (a kept local file `a` plus an upstream `a/b.txt`) can
    // never be applied by copying files; block it up front instead of
    // trapping mid-apply. Pure type replacements (upstream replaces a
    // directory with a file at the same path, or vice versa, with the
    // old side fully deleted) produce no merged clash and are applied
    // by the deletions-first loop in applyGuardedUpdate.
    if (conflicts.length === 0) {
      const finalFiles = new Set(localMap.keys());
      for (const path of upstreamChanges) {
        if (upstreamMap.has(path)) finalFiles.add(path);
        else finalFiles.delete(path);
      }
      const clashDetails = new Set<string>();
      for (const file of [...finalFiles].sort()) {
        const segments = file.split("/");
        for (let i = 1; i < segments.length; i += 1) {
          const prefix = segments.slice(0, i).join("/");
          if (finalFiles.has(prefix)) {
            clashDetails.add(
              `${prefix} (file/directory type clash with ${file})`,
            );
          }
        }
      }
      for (const detail of [...clashDetails].sort()) {
        conflicts.push(detail);
      }
    }

    const security = await scanSkillFolder(fetched.skillDir);
    const localHash = (await hashTree(localDir)).hash;
    const upstreamHash = (await hashTree(fetched.skillDir)).hash;

    // SM-006: if a previous apply was interrupted, only a retry against
    // the same upstream revision can safely resume classification. A
    // moved upstream would turn already-applied files into false
    // conflicts; refuse with the recovery instruction instead.
    const danglingHash = await findDanglingUpdateIntent(
      input.name,
      input.paths,
    );
    if (danglingHash !== null && danglingHash !== upstreamHash) {
      throw new Error(
        `incomplete guarded update for "${input.name}": a previous apply was interrupted while moving to upstream ${danglingHash} and the Library may be partially updated. Re-run the update against the same upstream source/revision to resume it; refusing to classify against a different upstream revision (${upstreamHash})`,
      );
    }

    return {
      name: input.name,
      blocked: conflicts.length > 0,
      baseHash,
      localHash,
      upstreamHash,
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
      localMap,
    };
  } catch (error) {
    await rm(tempRoot, { recursive: true, force: true });
    throw error;
  }
}

function toCheck(prepared: PreparedUpdate): GuardedUpdateCheck {
  const { tempRoot, skillDir, localDir, upstreamMap, localMap, ...check } =
    prepared;
  void tempRoot;
  void skillDir;
  void localDir;
  void upstreamMap;
  void localMap;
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

/** Best-effort refusal record (SM-012); never masks the refusal itself. */
async function journalUpdateRefusal(
  paths: StatePaths,
  entry: JournalEntry,
): Promise<void> {
  try {
    await appendJournalEntry(paths, { type: "update-refused", ...entry });
  } catch {
    // The thrown refusal is the operator-facing record; journaling is
    // best-effort reconstruction aid only.
  }
}

/**
 * Per-skill writer lock (SM-007): an atomically-created lock directory
 * under the data dir. A second concurrent apply for the same skill fails
 * observably instead of interleaving Library/journal writes.
 */
async function acquireUpdateLock(
  paths: StatePaths,
  name: string,
): Promise<() => Promise<void>> {
  await mkdir(paths.dataDir, { recursive: true });
  const lockKey = createHash("sha256").update(name).digest("hex").slice(0, 16);
  const lockDir = join(paths.dataDir, `.update-${lockKey}.lock`);
  try {
    await mkdir(lockDir);
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "EEXIST"
    ) {
      throw new Error(
        `another guarded update for "${name}" is already in progress (lock: ${lockDir}); refusing to run concurrently`,
        { cause: error },
      );
    }
    throw error;
  }
  await writeFile(
    join(lockDir, "owner.json"),
    JSON.stringify({
      pid: process.pid,
      name,
      startedAt: new Date().toISOString(),
    }),
  ).catch(() => undefined);
  return async () => {
    await rm(lockDir, { recursive: true, force: true });
  };
}

const DEST_DIR_MARKER = "__directory__";
const DEST_UNREADABLE_MARKER = "__unreadable__";

async function digestIfPresent(path: string): Promise<string | undefined> {
  const lst = await lstat(path).catch(() => null);
  if (!lst) return undefined;
  if (lst.isDirectory()) return DEST_DIR_MARKER;
  return readFile(path)
    .then((content) => contentDigest(content))
    .catch(() => DEST_UNREADABLE_MARKER);
}

/**
 * SM-004: immediately before mutating, verify every destination still has
 * exactly the content/type classification saw, every copy source still has
 * the scanned content, and no copy parent changed type. Any drift aborts
 * with zero Library writes instead of silently overwriting a file that
 * became both-sides-changed after preparation.
 */
async function reinspectDestinations(
  prepared: PreparedUpdate,
  deletionSet: Set<string>,
): Promise<void> {
  for (const path of prepared.upstreamChanges) {
    const dest = join(prepared.localDir, path);
    const expected = prepared.localMap.get(path);
    const current = await digestIfPresent(dest);
    if (current === DEST_DIR_MARKER) {
      if (!prepared.upstreamMap.has(path)) {
        throw new Error(
          `"${path}" changed on disk since the update was checked (now a directory); nothing applied`,
        );
      }
      const under = await buildFileMap(dest);
      for (const rel of under.keys()) {
        if (!deletionSet.has(`${path}/${rel}`)) {
          throw new Error(
            `"${path}" changed on disk since the update was checked; nothing applied`,
          );
        }
      }
    } else if (current !== expected) {
      throw new Error(
        `"${path}" changed on disk since the update was checked; nothing applied`,
      );
    }

    if (prepared.upstreamMap.has(path)) {
      const srcDigest = contentDigest(
        await readFile(join(prepared.skillDir, path)),
      );
      if (srcDigest !== prepared.upstreamMap.get(path)) {
        throw new Error(
          `upstream "${path}" changed since it was scanned; nothing applied`,
        );
      }
      const parentSegments = path.split("/").slice(0, -1);
      for (let i = 1; i <= parentSegments.length; i += 1) {
        const prefix = parentSegments.slice(0, i).join("/");
        const ancInfo = await lstat(join(prepared.localDir, prefix)).catch(
          () => null,
        );
        if (ancInfo && !ancInfo.isDirectory() && !deletionSet.has(prefix)) {
          throw new Error(
            `"${prefix}" changed type on disk since the update was checked; nothing applied`,
          );
        }
      }
    }
  }
}

/**
 * Applies upstream-only changes on top of the Library revision (FR-019):
 * blocked plans and unacknowledged high-risk scans refuse with zero writes
 * to the Library. Local-only changes are kept; both-sides-changed files
 * block. The upstream folder becomes the new pristine base snapshot,
 * staged and verified before the Library is touched (SM-005), with a
 * write-ahead `update-started` intent so an interrupted apply is
 * detectable and resumable (SM-006).
 */
export async function applyGuardedUpdate(
  input: ApplyGuardedUpdateInput,
): Promise<GuardedUpdateCheck> {
  const releaseLock = await acquireUpdateLock(input.paths, input.name);
  try {
    let prepared: PreparedUpdate;
    try {
      prepared = await prepareUpdate(input);
    } catch (error) {
      await journalUpdateRefusal(input.paths, {
        name: input.name,
        reason: "prepare-failed",
        detail: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    try {
      if (prepared.blocked) {
        await journalUpdateRefusal(input.paths, {
          name: prepared.name,
          reason: "blocked",
          baseHash: prepared.baseHash,
          upstreamHash: prepared.upstreamHash,
          conflicts: prepared.conflicts,
        });
        throw new Error(
          `guarded update blocked for "${prepared.name}": both sides changed ${prepared.conflicts.join(", ")}; nothing applied`,
        );
      }
      if (
        requiresAcknowledgement(prepared.security) &&
        !input.acknowledgeRisk
      ) {
        await journalUpdateRefusal(input.paths, {
          name: prepared.name,
          reason: "acknowledgement-required",
          baseHash: prepared.baseHash,
          upstreamHash: prepared.upstreamHash,
          flags: prepared.security.flags,
          scanComplete: prepared.security.complete,
        });
        const flags = prepared.security.flags
          .map((f) => `${f.kind} (${f.severity}) at ${f.file}: ${f.detail}`)
          .join("; ");
        throw new Error(
          prepared.security.highRisk
            ? `upstream for "${prepared.name}" has high-risk flags requiring acknowledgement (--acknowledge-risk): ${flags}`
            : `upstream for "${prepared.name}" could not be fully scanned; acknowledgement (--acknowledge-risk) is required to proceed`,
        );
      }

      // SM-003: already at this upstream revision — a reapply is a true
      // no-op and must not append another identical base journal entry.
      if (
        prepared.upstreamChanges.length === 0 &&
        prepared.baseHash === prepared.upstreamHash
      ) {
        return {
          ...toCheck(prepared),
          localHash: (await hashTree(prepared.localDir)).hash,
        };
      }

      await ensureDataLayout(input.paths);
      const snapshotDir = snapshotDirForHash(
        input.paths,
        prepared.upstreamHash,
      );
      // Snapshot first (staged + hash-verified): a source that drifted
      // since preparation fails verification here, before any write.
      await ensureVerifiedSnapshot(
        prepared.skillDir,
        snapshotDir,
        prepared.upstreamHash,
      );

      const deletionSet = new Set(
        prepared.upstreamChanges.filter((p) => !prepared.upstreamMap.has(p)),
      );
      await reinspectDestinations(prepared, deletionSet);

      // Write-ahead intent: if the process dies during mutation, the
      // next invocation finds this dangling intent and resumes (or
      // refuses a moved upstream) instead of misclassifying.
      await appendJournalEntry(input.paths, {
        type: "update-started",
        name: prepared.name,
        upstreamHash: prepared.upstreamHash,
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

      // Deletions deepest-first, then copies: type replacements
      // (directory ↔ file at the same path) apply cleanly instead of
      // copying onto a not-yet-deleted directory (SM-001).
      const deletions = [...deletionSet].sort(
        (a, b) =>
          b.split("/").length - a.split("/").length || b.localeCompare(a),
      );
      for (const path of deletions) {
        await rm(join(prepared.localDir, path), { force: true });
      }
      for (const path of prepared.upstreamChanges) {
        if (!prepared.upstreamMap.has(path)) continue;
        const dest = join(prepared.localDir, path);
        const destInfo = await lstat(dest).catch(() => null);
        if (destInfo?.isDirectory()) {
          await rm(dest, { recursive: true, force: true });
        }
        await mkdir(dirname(dest), { recursive: true });
        await cp(join(prepared.skillDir, path), dest, { dereference: true });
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

      // SM-008: report the post-apply Library hash, not the pre-apply one.
      return {
        ...toCheck(prepared),
        localHash: (await hashTree(prepared.localDir)).hash,
      };
    } finally {
      await rm(prepared.tempRoot, { recursive: true, force: true });
    }
  } finally {
    await releaseLock();
  }
}
