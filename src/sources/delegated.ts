import { mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  requiresAcknowledgement,
  scanSkillFolder,
  type SecurityScanResult,
} from "../core/security-flags.js";
import type { StatePaths } from "../state/paths.js";
import {
  assertValidSkillName,
  copyPristine,
  flagSummary,
  importFetchedSkill,
  journalInstallRefusal,
  type ImportedSkill,
} from "./install.js";

export interface ImportDelegatedInstallInput {
  placedPath: string;
  libraryDir: string;
  paths: StatePaths;
  name?: string;
  source?: string;
  acknowledgeRisk?: boolean;
}

export interface ImportDelegatedInstallResult extends ImportedSkill {
  confidence: "lower";
  security: SecurityScanResult;
  placedPath: string;
}

/**
 * Imports the placed result of an upstream-CLI install (npm, plugin,
 * well-known) into the Library and snapshots it. Provenance is marked
 * lower-confidence than a direct fetch capture (FR-010): the upstream CLI
 * chose the placement, so source/ref/commit are only what the caller knows.
 */
export async function importDelegatedInstall(
  input: ImportDelegatedInstallInput,
): Promise<ImportDelegatedInstallResult> {
  const placedPath = await realpath(input.placedPath);
  const info = await stat(placedPath);
  if (!info.isDirectory()) {
    throw new Error(`delegated install path is not a directory: ${placedPath}`);
  }
  const name = input.name ?? basename(placedPath);
  assertValidSkillName(name);

  const tempRoot = await mkdtemp(join(tmpdir(), "prismctl-delegated-"));
  try {
    // Stage the placed folder before scanning/importing (SM-005): the tree
    // that is scanned is the tree that becomes the snapshot and Library copy.
    const stagedDir = join(tempRoot, name);
    await copyPristine(placedPath, stagedDir);

    const security = await scanSkillFolder(stagedDir);
    if (requiresAcknowledgement(security) && !input.acknowledgeRisk) {
      await journalInstallRefusal(input.paths, {
        name,
        reason: "acknowledgement-required",
        sourceKind: "delegated-import",
        flags: security.flags,
        scanComplete: security.complete,
        skipped: security.skipped,
      });
      throw new Error(
        security.highRisk
          ? `delegated skill "${name}" has high-risk flags requiring acknowledgement (--acknowledge-risk): ${flagSummary(security)}`
          : `delegated skill "${name}" could not be fully scanned; acknowledgement (--acknowledge-risk) is required to proceed`,
      );
    }

    const imported = await importFetchedSkill({
      name,
      sourceDir: stagedDir,
      libraryDir: input.libraryDir,
      paths: input.paths,
      journalEntry: {
        type: "delegated-import",
        confidence: "lower",
        placedPath,
        ...(input.source !== undefined ? { source: input.source } : {}),
        flagCounts: security.counts,
        highRisk: security.highRisk,
        scanComplete: security.complete,
        acknowledgedRisk: input.acknowledgeRisk === true,
        skipped: security.skipped,
      },
    });

    return { ...imported, confidence: "lower", security, placedPath };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}
