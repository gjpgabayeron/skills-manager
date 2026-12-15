import { realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import { hashTree } from "../core/hash.js";
import {
  scanSkillFolder,
  type SecurityScanResult,
} from "../core/security-flags.js";
import type { StatePaths } from "../state/paths.js";
import { importFetchedSkill, type ImportedSkill } from "./install.js";

export interface ImportDelegatedInstallInput {
  placedPath: string;
  libraryDir: string;
  paths: StatePaths;
  name?: string;
  source?: string;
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
  const hash = (await hashTree(placedPath)).hash;
  const security = await scanSkillFolder(placedPath);

  const imported = await importFetchedSkill({
    name,
    sourceDir: placedPath,
    libraryDir: input.libraryDir,
    paths: input.paths,
    journalEntry: {
      type: "delegated-import",
      confidence: "lower",
      hash,
      placedPath,
      ...(input.source !== undefined ? { source: input.source } : {}),
      flagCounts: security.counts,
    },
  });

  return { ...imported, confidence: "lower", security, placedPath };
}
