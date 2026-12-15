#!/usr/bin/env node
// Skills Manager CLI entry point.
// Phase 1 skeleton: argument handling only. Engine commands (scan, import,
// plan, apply, rollback, status, doctor, ui, tui) land in later phases.

const VERSION = "0.0.1";

const HELP = `skills-manager ${VERSION}

Manage which AI agent skills each host can see, per project and per host.

Usage:
  skills-manager <command> [options]

Planned commands:
  scan       Inventory the Library (read-only)
  import     Preview then adopt an existing skill collection
  plan       Show the placement plan for a projection
  apply      Execute an approved plan
  rollback   Undo an apply via its receipt
  status     Show managed state
  doctor     Report drift, stale copies, broken links, budget overruns
  ui         Launch the local web wrapper
  tui        Launch the optional terminal UI

Run 'skills-manager <command> --help' for command options.
`;

const args = process.argv.slice(2);
const command = args[0];

if (command === undefined || command === "--help" || command === "-h") {
  process.stdout.write(HELP);
} else if (
  command === "--version" ||
  command === "-v" ||
  command === "version"
) {
  process.stdout.write(`skills-manager ${VERSION}\n`);
} else {
  process.stderr.write(
    `skills-manager: unknown command '${command}' (not implemented yet)\n\n${HELP}`,
  );
  process.exitCode = 2;
}
