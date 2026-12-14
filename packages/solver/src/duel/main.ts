/**
 * npm run duel
 *
 * Solves the Duel under the constants this package recommends (DUEL-RESULTS.md):
 * the symmetric equilibrium, every reference strategy against it, the glance,
 * the practice bot and the party tables, and every target. Prints markdown.
 * The exit code is 0 when every target is met.
 *
 *   npm run duel                      the recommended constants
 *   npm run duel -- --v1              the v1 constants of docs/DUEL.md
 *   npm run duel -- --rules '{...}'   other constants (JSON, over the recommended ones)
 *   npm run duel -- --blind-calls     every call fixed at the blind call (raw 31): no call skill anywhere
 *   npm run duel -- --no-party        skip the party tables (the 4-seat table takes a few seconds)
 *   npm run duel -- --json            the headline numbers as JSON
 *   --period N, --tolerance X, --max-iterations N   solver settings (defaults in equilibrium.ts)
 */

import { partyCheck, type PartyCheck } from "./party.ts";
import { reportMarkdown } from "./format.ts";
import { measureDuel } from "./measure.ts";
import { constantCalls } from "./policy.ts";
import { blindCall, RECOMMENDED, V1, type DuelConstants } from "./rules.ts";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const rulesText = option("rules");
const v1 = args.includes("--v1");
const rules: DuelConstants = v1 ? V1 : rulesText ? { ...RECOMMENDED, ...JSON.parse(rulesText) } : RECOMMENDED;

const blindCalls = args.includes("--blind-calls");
const setting = (name: string) => (option(name) === undefined ? undefined : Number(option(name)));
const report = measureDuel(rules, {
  full: true,
  calls: blindCalls ? constantCalls(rules, blindCall(rules)) : undefined,
  equilibrium: { period: setting("period"), tolerance: setting("tolerance"), maxIterations: setting("max-iterations") },
});

const party: PartyCheck[] = [];
if (!args.includes("--no-party") && report.bot) {
  for (const seats of [3, 4]) {
    // Against the bot's thresholds, then against the best thresholds against those.
    const first = partyCheck(rules, seats, report.bot.atOrBelow);
    party.push(first);
    party.push(partyCheck(rules, seats, first.best.atOrBelow));
  }
}

if (args.includes("--json")) {
  console.log(
    JSON.stringify(
      {
        rules: report.rules,
        escrow: report.escrow,
        exploitability: report.equilibrium.exploitability,
        strategies: report.strategies,
        glance: report.glance,
        exactCall: report.exactCall,
        knowsOwn: report.knowsOwn,
        bot: report.bot && { atOrBelow: report.bot.atOrBelow, value: report.bot.value, against: report.bot.against },
        party: party.map((p) => ({ seats: p.seats, others: p.others, rows: p.rows, best: p.best })),
        targets: report.checks.map((c) => ({ id: c.target.id, goal: c.target.goal, measured: c.measured, met: c.met })),
        seconds: report.seconds,
      },
      null,
      2,
    ),
  );
} else {
  const which = v1 ? "the v1 constants" : rulesText ? "the given constants" : "the recommended constants";
  const title = `The Duel under ${which}${blindCalls ? ", every call fixed at the blind call" : ""}`;
  console.log(reportMarkdown(report, title, party));
}

// Neither always stay nor always pass may be the best threshold play at any party table checked.
const partyOk = party.every((p) => p.best.value > Math.max(p.rows[0].value, p.rows[1].value) + 1e-9);
if (party.length > 0) {
  console.log(
    `\nParty tables: ${partyOk ? "at every table checked, a threshold rule beats both always stay and always pass" : "**always stay or always pass is the best threshold play at some table**"}.`,
  );
}
process.exitCode = report.met === report.checks.length && partyOk ? 0 : 1;
