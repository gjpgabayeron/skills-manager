/**
 * `prismctl plan` — show the placement plan for a projection. Read-only
 * unless `--adopt-conflicts` is passed, which adopts occupied Fork targets
 * and rewrites the manifest.
 */

import { Command } from "commander";

import { style } from "../context.js";
import { emitFrame, formatPlanHuman } from "../format.js";
import {
  addProjectionOptions,
  buildPlanForProjection,
  toProjectionOptions,
  type ProjectionRawOptions,
} from "../projection.js";

export function planCommand(): Command {
  const command = new Command("plan").description(
    "Show the placement plan for a projection (itemized; read-only unless --adopt-conflicts is passed; exits 0 even when blocked, with blocked: true)",
  );
  return addProjectionOptions(command).action(
    async (raw: ProjectionRawOptions) => {
      const options = toProjectionOptions(raw, "plan");
      const built = await buildPlanForProjection(options);
      if (options.json) {
        const output = { ...built.plan, notes: built.notes };
        process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl plan"));
        process.stdout.write(formatPlanHuman(built.plan, built.notes));
        emitFrame(
          style.outro(
            `${built.plan.summary.total} item(s) planned${built.plan.blocked ? " \u2014 blocked" : ""}`,
          ),
        );
      }
    },
  );
}
