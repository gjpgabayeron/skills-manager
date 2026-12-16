/** `prismctl apply` — execute an approved plan, recording a receipt. */

import { Command } from "commander";

import { applyPlacementPlan, receiptFilePath } from "../../core/receipts.js";
import { style } from "../context.js";
import { emitFrame, formatPlanHuman } from "../format.js";
import {
  addProjectionOptions,
  buildPlanForProjection,
  toProjectionOptions,
  type ProjectionRawOptions,
} from "../projection.js";

export function applyCommand(): Command {
  const command = new Command("apply").description(
    "Execute an approved plan, recording a receipt (exits 1 with no changes when blocked)",
  );
  return addProjectionOptions(command).action(
    async (raw: ProjectionRawOptions) => {
      const options = toProjectionOptions(raw, "apply");
      const built = await buildPlanForProjection(options, {
        requireUnblockedAdoption: true,
      });
      if (built.plan.blocked) {
        if (options.json) {
          const output = { ...built.plan, notes: built.notes };
          process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
        } else {
          emitFrame(style.intro("prismctl apply"));
          process.stdout.write(formatPlanHuman(built.plan, built.notes));
        }
        process.stderr.write(
          `prismctl: plan blocked by ${String(built.plan.summary.conflict)} ` +
            "conflict(s); nothing applied\n",
        );
        process.exitCode = 1;
        return;
      }
      const receipt = await applyPlacementPlan(built.plan, built.paths);
      if (options.json) {
        const output = { ...receipt, notes: built.notes };
        process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl apply"));
        process.stdout.write(formatPlanHuman(built.plan, built.notes));
        process.stdout.write(`${style.dim("receipt:")} ${receipt.id}\n`);
        process.stdout.write(
          `${style.dim("receipt file:")} ${receiptFilePath(built.paths, receipt.id)}\n`,
        );
        emitFrame(style.outro("applied"));
      }
    },
  );
}
