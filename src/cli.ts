#!/usr/bin/env node
// Prism CLI entry point: commander program shell. Subcommand definitions
// live in src/cli/commands/; this file wires them to process exit codes:
//   0  success (including --help/--version display)
//   1  runtime failure (blocked plan, doctor findings, drifted rollback)
//   2  usage error (bad options, unknown command, handler UsageError)

import { Command, CommanderError } from "commander";

import { UsageError } from "./cli/args.js";
import { registerCommands } from "./cli/commands/index.js";
import { style } from "./cli/context.js";
import { renderBanner } from "./cli/style.js";

const VERSION = "0.0.1";

const program = new Command();
program
  .name("prismctl")
  .description(
    "Manage which AI agent skills each host can see, per project and per host.",
  )
  .version(VERSION)
  .addHelpText("before", () => {
    const lines = renderBanner(style);
    return lines.length === 0 ? "" : `${lines.join("\n")}\n\n`;
  })
  .addHelpText(
    "afterAll",
    `
Exit codes:
  0  success
  1  runtime failure (blocked plan, doctor findings, drifted rollback)
  2  usage error (bad options, unknown command)
`,
  )
  .exitOverride();

registerCommands(program);

const firstArg = process.argv[2];
if (firstArg === undefined) {
  // No arguments: root help on stdout, exit 0. Commander alone would print
  // help to stderr with a failure code for a bare invocation.
  program.outputHelp();
} else if (
  !firstArg.startsWith("-") &&
  !program.commands.some((candidate) => candidate.name() === firstArg)
) {
  // Unknown subcommand is a usage error even when followed by --help
  // (commander would otherwise display root help and exit 0).
  process.stderr.write(
    `prismctl: unknown command '${firstArg}'\n\n${program.helpInformation()}`,
  );
  process.exitCode = 2;
} else {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      // Commander already printed the message (help, version, or error).
      process.exitCode = error.exitCode === 0 ? 0 : 2;
    } else if (error instanceof UsageError) {
      process.stderr.write(`prismctl: ${error.message}\n`);
      process.exitCode = 2;
    } else {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`prismctl: ${message}\n`);
      process.exitCode = 1;
    }
  }
}
