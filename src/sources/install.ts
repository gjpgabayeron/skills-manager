import { execFile } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import {
  hashTree,
  isMissingPathError,
  isVolatileDirName,
  isVolatileFileName,
} from "../core/hash.js";
import {
  libraryStagingName,
  libraryStagingPrefix,
  parseStagingName,
  stagingName,
  stagingPrefix,
} from "../core/scan.js";
import {
  requiresAcknowledgement,
  scanSkillFolder,
  type SecurityScanResult,
} from "../core/security-flags.js";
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
import { acquireSkillLock, isProcessAlive } from "../state/skill-lock.js";
import type { SkillSourceKind } from "./types.js";

const execFileAsync = promisify(execFile);

export interface InstallSpecish {
  kind: Exclude<SkillSourceKind, "skills-sh">;
  spec: string;
  url?: string;
  localPath?: string;
  owner?: string;
  repo?: string;
}

const GITHUB_URL =
  /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const OWNER_REPO = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

export function parseInstallSpec(spec: string): InstallSpecish {
  const githubMatch = GITHUB_URL.exec(spec);
  if (githubMatch) {
    const [, owner, repo] = githubMatch;
    if (owner && repo) {
      return {
        kind: "github",
        spec,
        url: `https://github.com/${owner}/${repo}`,
        owner,
        repo,
      };
    }
  }
  if (
    spec.startsWith("git@") ||
    spec.startsWith("file://") ||
    spec.endsWith(".git")
  ) {
    return { kind: "git", spec, url: spec };
  }
  const shorthand = OWNER_REPO.exec(spec);
  if (shorthand && !spec.startsWith(".") && !spec.startsWith("/")) {
    const [, owner, repo] = shorthand;
    if (owner && repo) {
      return {
        kind: "github",
        spec,
        url: `https://github.com/${owner}/${repo}`,
        owner,
        repo,
      };
    }
  }
  return { kind: "local", spec, localPath: resolve(spec) };
}

async function resolveSpecish(spec: string): Promise<InstallSpecish> {
  try {
    const info = await stat(spec);
    if (info.isDirectory()) {
      return { kind: "local", spec, localPath: resolve(spec) };
    }
  } catch {
    // Not an existing directory; fall through to remote parsing.
  }
  return parseInstallSpec(spec);
}

async function runGit(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args);
    return stdout.trim();
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const detail = typeof stderr === "string" ? stderr.trim() : "git failed";
    throw new Error(`git ${args[0] ?? ""} failed: ${detail}`, {
      cause: error,
    });
  }
}

export interface FetchSkillSourceInput {
  specish: InstallSpecish;
  tempRoot: string;
  folderPath?: string;
  ref?: string;
  commit?: string;
}

export interface FetchedSkillSource {
  skillDir: string;
  resolvedCommit?: string;
  sourceUrl?: string;
}

/**
 * Fetches a skill into tempRoot. Local sources are copied into tempRoot
 * (preserving the folder basename for name derivation) so the tree that
 * was classified/scanned is exactly the tree later copied — a live local
 * folder mutating mid-operation cannot swap content after the scan.
 */
export async function fetchSkillSource(
  input: FetchSkillSourceInput,
): Promise<FetchedSkillSource> {
  const { specish, tempRoot, folderPath, ref, commit } = input;
  if (specish.kind === "local") {
    const localPath = specish.localPath ?? resolve(specish.spec);
    const info = await stat(localPath).catch((error: unknown) => {
      throw new Error(`local skill folder not found: ${localPath}`, {
        cause: error,
      });
    });
    if (!info.isDirectory()) {
      throw new Error(`local skill source is not a directory: ${localPath}`);
    }
    const localSkillDir = folderPath ? join(localPath, folderPath) : localPath;
    const stagedName = basename(resolve(localSkillDir)) || "local-source";
    const stagedDir = join(tempRoot, stagedName);
    await cp(localSkillDir, stagedDir, { recursive: true });
    return { skillDir: stagedDir };
  }

  const url = specish.url ?? specish.spec;
  const repoDir = join(tempRoot, "repo");
  await runGit(["clone", "--quiet", url, repoDir]);
  const checkoutTarget = commit ?? ref;
  if (checkoutTarget) {
    await runGit(["-C", repoDir, "checkout", "--quiet", checkoutTarget]);
  }
  const resolvedCommit = await runGit(["-C", repoDir, "rev-parse", "HEAD"]);
  return {
    skillDir: folderPath ? join(repoDir, folderPath) : repoDir,
    resolvedCommit,
    sourceUrl: url,
  };
}

function isInsideRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(rootReal + sep);
}

/**
 * Copies a skill folder excluding volatile paths at any depth. The walk
 * mirrors `hashTree`'s contract (SM-002, R-003): missing/broken links and
 * links escaping the source root are excluded, link loops are not followed,
 * internal links are materialized as the content they point at, and
 * non-missing symlink inspection/realpath failures propagate with cause —
 * so the hash of the copy equals the hash of the source.
 */
export async function copyPristine(
  sourceDir: string,
  destDir: string,
): Promise<void> {
  await mkdir(destDir, { recursive: true });
  const rootReal = await realpath(sourceDir);
  async function walk(
    srcAbs: string,
    destAbs: string,
    relDir: string,
    ancestors: Set<string>,
  ): Promise<void> {
    const entries = await readdir(srcAbs, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (isVolatileDirName(entry.name) || isVolatileFileName(entry.name)) {
        continue;
      }
      const srcPath = join(srcAbs, entry.name);
      const destPath = join(destAbs, entry.name);
      const relPath = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      const lst = await lstat(srcPath);
      if (lst.isSymbolicLink()) {
        const target = await stat(srcPath).catch((error: unknown) => {
          if (isMissingPathError(error)) return null;
          throw new Error(`failed to inspect symlink target: ${relPath}`, {
            cause: error,
          });
        });
        if (!target) continue;
        const targetReal = await realpath(srcPath).catch((error: unknown) => {
          throw new Error(`failed to resolve symlink target: ${relPath}`, {
            cause: error,
          });
        });
        if (!isInsideRoot(rootReal, targetReal)) continue;
        if (target.isDirectory()) {
          if (ancestors.has(targetReal)) continue;
          await mkdir(destPath, { recursive: true });
          ancestors.add(targetReal);
          await walk(srcPath, destPath, relPath, ancestors);
          ancestors.delete(targetReal);
        } else if (target.isFile()) {
          await cp(srcPath, destPath, { dereference: true });
        }
        continue;
      }
      if (lst.isDirectory()) {
        await mkdir(destPath, { recursive: true });
        const dirReal = await realpath(srcPath);
        ancestors.add(dirReal);
        await walk(srcPath, destPath, relPath, ancestors);
        ancestors.delete(dirReal);
      } else if (lst.isFile()) {
        await cp(srcPath, destPath);
      }
    }
  }
  await walk(sourceDir, destDir, "", new Set([rootReal]));
}

/**
 * Ensures `snapshotDir` holds exactly the tree hashing to `expectedHash`
 * (SM-005): an existing directory is trusted only after its content hash
 * verifies (a partial snapshot left by an interrupted copy is replaced),
 * and a fresh copy is staged, verified, then renamed into place — a
 * snapshot directory is never observable in a partial state.
 */
/** Pid encoded in a staging entry suffix (`-<pid>-<timestamp>`), if any. */
function stagingPid(entry: string, prefix: string): number | null {
  const parsed = parseStagingName(entry);
  if (parsed === null || parsed.pid <= 0) return null;
  if (stagingPrefix(parsed.base) !== prefix) return null;
  return parsed.pid;
}

/**
 * Removes staging directories under `dir` whose name starts with `prefix`
 * and whose encoded owning pid no longer exists. Live pids are skipped so an
 * in-progress writer is never disturbed.
 */
export async function cleanupStaleStaging(
  dir: string,
  prefix: string,
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const pid = stagingPid(entry, prefix);
    if (pid === null || pid === process.pid || isProcessAlive(pid)) continue;
    await rm(join(dir, entry), { recursive: true, force: true });
  }
}

export async function ensureVerifiedSnapshot(
  sourceDir: string,
  snapshotDir: string,
  expectedHash: string,
): Promise<void> {
  await cleanupStaleStaging(dirname(snapshotDir), stagingPrefix(expectedHash));
  const exists = await stat(snapshotDir).then(
    (info) => info.isDirectory(),
    () => false,
  );
  if (exists && (await hashTree(snapshotDir)).hash === expectedHash) {
    return;
  }
  if (exists) {
    await rm(snapshotDir, { recursive: true, force: true });
  }
  await mkdir(dirname(snapshotDir), { recursive: true });
  const stagingDir = stagingName(snapshotDir, process.pid, Date.now());
  try {
    await copyPristine(sourceDir, stagingDir);
    const verify = (await hashTree(stagingDir)).hash;
    if (verify !== expectedHash) {
      throw new Error(
        `snapshot verification failed for ${snapshotDir}: expected ${expectedHash}, got ${verify}`,
      );
    }
    await rename(stagingDir, snapshotDir);
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * A skill name is a single Library directory segment (SM-004). Reject
 * anything that could escape the Library directory or produce a path
 * that cannot be created portably.
 */
export function assertValidSkillName(name: string): void {
  if (
    name.length === 0 ||
    name === "." ||
    name === ".." ||
    name.trim() !== name ||
    name.endsWith(".") ||
    /[\\/]/.test(name) ||
    hasControlCharacter(name) ||
    /^[A-Za-z]:/.test(name) ||
    name !== basename(name) ||
    WINDOWS_RESERVED_NAME.test(name)
  ) {
    throw new Error(`invalid skill name: ${JSON.stringify(name)}`);
  }
}

export interface ImportFetchedSkillInput {
  name: string;
  sourceDir: string;
  libraryDir: string;
  paths: StatePaths;
  journalEntry: Record<string, unknown>;
}

export interface ImportedSkill {
  name: string;
  hash: string;
  libraryPath: string;
  snapshotDir: string;
  alreadyInstalled: boolean;
}

/**
 * Copies the Library folder through a verified staging directory and
 * renames it into place (SM-001): a crash or copy failure never leaves a
 * partial Library folder under the final name.
 */
async function copyLibraryStaged(
  sourceDir: string,
  libraryPath: string,
  name: string,
  expectedHash: string,
): Promise<void> {
  await mkdir(dirname(libraryPath), { recursive: true });
  const stagingDir = join(
    dirname(libraryPath),
    libraryStagingName(name, process.pid, Date.now()),
  );
  try {
    await copyPristine(sourceDir, stagingDir);
    const verify = (await hashTree(stagingDir)).hash;
    if (verify !== expectedHash) {
      throw new Error(
        `library copy verification failed for "${name}": expected ${expectedHash}, got ${verify}`,
      );
    }
    await rename(stagingDir, libraryPath);
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

interface DanglingStartedState {
  state: "none" | "matching" | "superseded";
  previousHash?: unknown;
}

/**
 * Classifies the latest `<operation>-started` intent for this skill against
 * the journal: no dangling intent, a dangling intent for the same target
 * hash (resume without appending another), or a dangling intent for a
 * different hash (superseded by a new intent).
 */
async function danglingStartedState(
  paths: StatePaths,
  name: string,
  operation: string,
  hash: string,
): Promise<DanglingStartedState> {
  let entries: JournalEntry[];
  try {
    entries = await readJournalEntries(paths);
  } catch {
    return { state: "none" };
  }
  const startedType = `${operation}-started`;
  let lastIndex = -1;
  let lastHash: unknown;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] ?? {};
    if (entry["type"] === startedType && entry["name"] === name) {
      lastIndex = i;
      lastHash = entry["hash"];
    }
  }
  if (lastIndex < 0) return { state: "none" };
  for (let i = lastIndex + 1; i < entries.length; i += 1) {
    const entry = entries[i] ?? {};
    if (
      entry["type"] === operation &&
      entry["name"] === name &&
      entry["hash"] === lastHash
    ) {
      return { state: "none" };
    }
  }
  return lastHash === hash
    ? { state: "matching" }
    : { state: "superseded", previousHash: lastHash };
}

/**
 * Snapshots a fetched/placed skill as a pristine base and imports it into
 * the Library (unplaced). Refuses to overwrite a different-content Library
 * folder of the same name.
 */
export async function importFetchedSkill(
  input: ImportFetchedSkillInput,
): Promise<ImportedSkill> {
  const { name, sourceDir, libraryDir, paths } = input;
  assertValidSkillName(name);
  const releaseLock = await acquireSkillLock(paths, name);
  try {
    const hash = (await hashTree(sourceDir)).hash;
    const libraryPath = join(libraryDir, name);
    const snapshotDir = snapshotDirForHash(paths, hash);
    await cleanupStaleStaging(dirname(libraryPath), libraryStagingPrefix(name));

    let alreadyInstalled = false;
    const existing = await lstat(libraryPath).catch((error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "ENOENT"
      ) {
        return null;
      }
      throw error;
    });
    if (existing) {
      if (!existing.isDirectory()) {
        await journalInstallRefusal(paths, {
          name,
          reason: "library-path-not-directory",
          libraryPath,
        });
        throw new Error(
          `library path for "${name}" exists and is not a directory: ${libraryPath}`,
        );
      }
      const existingHash = (await hashTree(libraryPath)).hash;
      if (existingHash === hash) {
        alreadyInstalled = true;
      } else {
        await journalInstallRefusal(paths, {
          name,
          reason: "library-exists-different",
          libraryPath,
          existingHash,
          hash,
        });
        throw new Error(
          `library already contains "${name}" with different content; refusing to overwrite`,
        );
      }
    }

    await ensureDataLayout(paths);
    try {
      await ensureVerifiedSnapshot(sourceDir, snapshotDir, hash);
    } catch (error) {
      await journalInstallRefusal(paths, {
        name,
        reason: "snapshot-failed",
        detail: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    if (!alreadyInstalled) {
      const rawOperation = input.journalEntry["type"];
      const operation =
        typeof rawOperation === "string" && rawOperation.length > 0
          ? rawOperation
          : "install";
      const intent = await danglingStartedState(paths, name, operation, hash);
      if (intent.state === "superseded") {
        try {
          await appendJournalEntry(paths, {
            type: `${operation}-reconciled`,
            name,
            hash,
            previousHash: intent.previousHash,
            reason: "dangling-intent-superseded",
          });
        } catch {
          // Best-effort reconstruction aid only.
        }
      }
      if (intent.state !== "matching") {
        await appendJournalEntry(paths, {
          type: `${operation}-started`,
          name,
          hash,
          snapshotDir,
          libraryPath,
          ...(input.journalEntry["sourceKind"] !== undefined
            ? { sourceKind: input.journalEntry["sourceKind"] }
            : {}),
        });
      }
      try {
        await copyLibraryStaged(sourceDir, libraryPath, name, hash);
      } catch (error) {
        await journalInstallRefusal(paths, {
          name,
          reason: "copy-failed",
          detail: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }

    await appendJournalEntry(paths, {
      ...input.journalEntry,
      name,
      hash,
      snapshotDir,
      libraryPath,
      alreadyInstalled,
    });

    return { name, hash, libraryPath, snapshotDir, alreadyInstalled };
  } finally {
    await releaseLock();
  }
}

export interface InstallSkillInput {
  spec: string;
  libraryDir: string;
  paths: StatePaths;
  folderPath?: string;
  ref?: string;
  commit?: string;
  name?: string;
  acknowledgeRisk?: boolean;
}

export interface InstallSkillResult extends ImportedSkill {
  sourceKind: SkillSourceKind;
  confidence: "fetch";
  security: SecurityScanResult;
  resolvedCommit?: string;
  requestedRef?: string;
  requestedCommit?: string;
  folderPath?: string;
}

export function flagSummary(security: SecurityScanResult): string {
  return security.flags
    .map(
      (flag) =>
        `${flag.kind} (${flag.severity}) at ${flag.file}: ${flag.detail}`,
    )
    .join("; ");
}

/** Best-effort refusal record (SM-008); never masks the refusal itself. */
export async function journalInstallRefusal(
  paths: StatePaths,
  entry: Record<string, unknown>,
): Promise<void> {
  try {
    await appendJournalEntry(paths, { type: "install-refused", ...entry });
  } catch {
    // The thrown refusal is the operator-facing record; journaling is
    // best-effort reconstruction aid only.
  }
}

export async function installSkill(
  input: InstallSkillInput,
): Promise<InstallSkillResult> {
  const tempRoot = await mkdtemp(join(tmpdir(), "prismctl-install-"));
  try {
    const specish = await resolveSpecish(input.spec);
    const fetched = await fetchSkillSource({
      specish,
      tempRoot,
      ...(input.folderPath !== undefined
        ? { folderPath: input.folderPath }
        : {}),
      ...(input.ref !== undefined ? { ref: input.ref } : {}),
      ...(input.commit !== undefined ? { commit: input.commit } : {}),
    });
    const name = input.name ?? basename(fetched.skillDir);
    assertValidSkillName(name);

    // Security gate runs before any Library/snapshot/journal writes.
    const security = await scanSkillFolder(fetched.skillDir);
    if (requiresAcknowledgement(security) && !input.acknowledgeRisk) {
      await journalInstallRefusal(input.paths, {
        name,
        reason: "acknowledgement-required",
        sourceKind: specish.kind,
        flags: security.flags,
        scanComplete: security.complete,
        skipped: security.skipped,
      });
      throw new Error(
        security.highRisk
          ? `skill "${name}" has high-risk flags requiring acknowledgement (--acknowledge-risk): ${flagSummary(security)}`
          : `skill "${name}" could not be fully scanned; acknowledgement (--acknowledge-risk) is required to proceed`,
      );
    }

    const imported = await importFetchedSkill({
      name,
      sourceDir: fetched.skillDir,
      libraryDir: input.libraryDir,
      paths: input.paths,
      journalEntry: {
        type: "install",
        sourceKind: specish.kind,
        confidence: "fetch",
        ...(specish.kind === "local"
          ? {
              source: input.spec,
              localPath: specish.localPath ?? resolve(input.spec),
            }
          : {}),
        ...(fetched.sourceUrl !== undefined
          ? { sourceUrl: fetched.sourceUrl }
          : {}),
        ...(input.ref !== undefined ? { ref: input.ref } : {}),
        ...(input.commit !== undefined ? { commit: input.commit } : {}),
        ...(fetched.resolvedCommit !== undefined
          ? { resolvedCommit: fetched.resolvedCommit }
          : {}),
        ...(input.folderPath !== undefined
          ? { folderPath: input.folderPath }
          : {}),
        flagCounts: security.counts,
        highRisk: security.highRisk,
        scanComplete: security.complete,
        acknowledgedRisk: input.acknowledgeRisk === true,
        skipped: security.skipped,
      },
    });

    return {
      ...imported,
      sourceKind: specish.kind,
      confidence: "fetch",
      security,
      ...(fetched.resolvedCommit !== undefined
        ? { resolvedCommit: fetched.resolvedCommit }
        : {}),
      ...(input.ref !== undefined ? { requestedRef: input.ref } : {}),
      ...(input.commit !== undefined ? { requestedCommit: input.commit } : {}),
      ...(input.folderPath !== undefined
        ? { folderPath: input.folderPath }
        : {}),
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}
