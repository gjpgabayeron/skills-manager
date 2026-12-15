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
  isVolatileDirName,
  isVolatileFileName,
} from "../core/hash.js";
import {
  requiresAcknowledgement,
  scanSkillFolder,
  type SecurityScanResult,
} from "../core/security-flags.js";
import { appendJournalEntry } from "../state/journal.js";
import {
  ensureDataLayout,
  snapshotDirForHash,
  type StatePaths,
} from "../state/paths.js";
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
 * mirrors `hashTree`'s contract exactly (SM-002): broken links and links
 * escaping the source root are excluded, link loops are not followed, and
 * internal links are materialized as the content they point at — so the
 * hash of the copy equals the hash of the source.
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
      const lst = await lstat(srcPath);
      if (lst.isSymbolicLink()) {
        const target = await stat(srcPath).catch(() => null);
        if (!target) continue;
        const targetReal = await realpath(srcPath);
        if (!isInsideRoot(rootReal, targetReal)) continue;
        if (target.isDirectory()) {
          if (ancestors.has(targetReal)) continue;
          await mkdir(destPath, { recursive: true });
          ancestors.add(targetReal);
          await walk(srcPath, destPath, ancestors);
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
        await walk(srcPath, destPath, ancestors);
        ancestors.delete(dirReal);
      } else if (lst.isFile()) {
        await cp(srcPath, destPath);
      }
    }
  }
  await walk(sourceDir, destDir, new Set([rootReal]));
}

/**
 * Ensures `snapshotDir` holds exactly the tree hashing to `expectedHash`
 * (SM-005): an existing directory is trusted only after its content hash
 * verifies (a partial snapshot left by an interrupted copy is replaced),
 * and a fresh copy is staged, verified, then renamed into place — a
 * snapshot directory is never observable in a partial state.
 */
export async function ensureVerifiedSnapshot(
  sourceDir: string,
  snapshotDir: string,
  expectedHash: string,
): Promise<void> {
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
  const stagingDir = `${snapshotDir}.staging-${String(process.pid)}-${String(Date.now())}`;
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
 * Snapshots a fetched/placed skill as a pristine base and imports it into
 * the Library (unplaced). Refuses to overwrite a different-content Library
 * folder of the same name.
 */
export async function importFetchedSkill(
  input: ImportFetchedSkillInput,
): Promise<ImportedSkill> {
  const { name, sourceDir, libraryDir, paths } = input;
  const hash = (await hashTree(sourceDir)).hash;
  const libraryPath = join(libraryDir, name);
  const snapshotDir = snapshotDirForHash(paths, hash);

  let alreadyInstalled = false;
  try {
    const existingHash = (await hashTree(libraryPath)).hash;
    if (existingHash === hash) {
      alreadyInstalled = true;
    } else {
      throw new Error(
        `library already contains "${name}" with different content; refusing to overwrite`,
      );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("refusing to overwrite")
    ) {
      throw error;
    }
    // Library folder absent: import below.
  }

  await ensureDataLayout(paths);
  await ensureVerifiedSnapshot(sourceDir, snapshotDir, hash);
  if (!alreadyInstalled) {
    await copyPristine(sourceDir, libraryPath);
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

function flagSummary(security: SecurityScanResult): string {
  return security.flags
    .map(
      (flag) =>
        `${flag.kind} (${flag.severity}) at ${flag.file}: ${flag.detail}`,
    )
    .join("; ");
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

    // Security gate runs before any Library/snapshot/journal writes.
    const security = await scanSkillFolder(fetched.skillDir);
    if (requiresAcknowledgement(security) && !input.acknowledgeRisk) {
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
