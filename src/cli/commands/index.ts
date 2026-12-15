/**
 * Command registry: every prismctl subcommand, in root-help order.
 * `ui`/`tui` are planned stubs until their phases land.
 */

import type { Command } from "commander";

import { UsageError } from "../args.js";
import { applyCommand } from "./apply.js";
import { doctorCommand } from "./doctor.js";
import { importCommand } from "./import.js";
import { importDelegatedCommand } from "./importDelegated.js";
import { installCommand } from "./install.js";
import { planCommand } from "./plan.js";
import { rollbackCommand } from "./rollback.js";
import { scanCommand } from "./scan.js";
import { searchCommand } from "./search.js";
import { statusCommand } from "./status.js";
import { updateCommand } from "./update.js";

export function registerCommands(program: Command): void {
  // Standalone-constructed subcommands do not inherit the program's
  // exitOverride (commander copies settings only for its `.command()`
  // helper), so propagate explicitly. Without this, parse errors inside a
  // subcommand call process.exit(1) directly instead of throwing
  // CommanderError to the entrypoint's exit-code mapping.
  const add = (command: Command): void => {
    command.copyInheritedSettings(program);
    program.addCommand(command);
  };
  add(scanCommand());
  add(importCommand());
  add(planCommand());
  add(applyCommand());
  add(rollbackCommand());
  add(statusCommand());
  add(searchCommand());
  add(installCommand());
  add(updateCommand());
  add(importDelegatedCommand());
  add(doctorCommand());
  program
    .command("ui")
    .description("Launch the local web wrapper (planned, Phase 6)")
    .action(() => {
      throw new UsageError("'ui' is not implemented yet (Phase 6)");
    });
  program
    .command("tui")
    .description("Launch the terminal UI (planned, optional Phase 6b)")
    .action(() => {
      throw new UsageError("'tui' is not implemented yet (optional Phase 6b)");
    });
}
