/** `prismctl rollback` — undo an apply via its receipt. */

import { Command } from "commander";

import {
  findLatestReceipt,
  readReceipt,
  rollbackReceipt,
} from "../../core/receipts.js";
import { getPaths, style } from "../context.js";
import { emitFrame } from "../format.js";

interface RollbackOptions {
  receipt?: string;
  json?: boolean;
}

export function rollbackCommand(): Command {
  return new Command("rollback")
    .description("Undo an apply via its receipt (drifted placements untouched)")
    .option("--receipt <path>", "Receipt file (default: latest)")
    .option("--json", "Machine-readable output")
    .action(async (options: RollbackOptions) => {
      const paths = getPaths();
      let receipt: Awaited<ReturnType<typeof findLatestReceipt>>;
      if (options.receipt === undefined) {
        receipt = await findLatestReceipt(paths);
        if (receipt === null) {
          throw new Error("no receipts found; nothing to roll back");
        }
      } else {
        receipt = await readReceipt(options.receipt);
      }
      const result = await rollbackReceipt(receipt, paths);
      const drifted = result.outcomes.filter(
        (o) => o.outcome === "skipped-drifted",
      ).length;
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        emitFrame(style.intro("prismctl rollback"));
        const lines = [
          `rollback ${result.receiptId}: ` +
            `${String(result.outcomes.filter((o) => o.outcome === "removed").length)} removed, ` +
            `${drifted > 0 ? style.red(`${String(drifted)} drifted (left untouched)`) : `${String(drifted)} drifted (left untouched)`}, ` +
            `${String(result.outcomes.filter((o) => o.outcome === "skipped-missing").length)} missing`,
        ];
        for (const outcome of result.outcomes) {
          const outcomeText =
            outcome.outcome === "removed"
              ? style.green(outcome.outcome)
              : outcome.outcome === "skipped-drifted"
                ? style.red(outcome.outcome)
                : style.dim(outcome.outcome);
          lines.push(
            `${outcome.name}\t${outcomeText}\t${outcome.targetPath}` +
              (outcome.reason === undefined ? "" : `\t${outcome.reason}`),
          );
        }
        process.stdout.write(`${lines.join("\n")}\n`);
        emitFrame(
          style.outro(
            drifted > 0
              ? "rolled back — drifted placements left untouched"
              : "rolled back",
          ),
        );
      }
      if (drifted > 0) {
        process.exitCode = 1;
      }
    });
}
