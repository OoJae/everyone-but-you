/**
 * npm run solve
 *
 * Solves the Night under the constants frozen in the rules engine: the exact
 * expected chips per night of the optimal player and of every reference
 * strategy, and every design target. Prints markdown. The exit code is 0 when
 * every target is met, so the command can gate a change of constants.
 *
 *   npm run solve                  the frozen rules
 *   npm run solve -- --json        the same, as JSON
 *   npm run solve -- --expiry-none under the earlier expiry rule (a missing call scored nothing)
 */

import { RULES } from "../../rules/src/index.ts";
import { reportMarkdown } from "./format.ts";
import type { ExpiryRule } from "./game.ts";
import { TableCache, solveRules } from "./report.ts";

const args = process.argv.slice(2);
const expiry: ExpiryRule = args.includes("--expiry-none") ? "no call" : "miss";
const report = solveRules(RULES, new TableCache(), true, expiry);

if (args.includes("--json")) {
  console.log(
    JSON.stringify(
      {
        rules: report.rules,
        expiry: report.expiry,
        escrow: report.escrow,
        strategies: report.strategies.map((s) => ({ name: s.name, value: s.value })),
        targets: report.checks.map((c) => ({ id: c.target.id, goal: c.target.goal, measured: c.measured, met: c.met })),
        seconds: report.seconds,
      },
      null,
      2,
    ),
  );
} else {
  const title =
    expiry === "no call"
      ? "The Night under the frozen constants, if an expired night's call scored nothing (the earlier rule)"
      : "The Night under the frozen constants";
  console.log(reportMarkdown(report, title));
}

process.exitCode = report.met === report.checks.length ? 0 : 1;
