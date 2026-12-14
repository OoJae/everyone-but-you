/**
 * npm run press
 *
 * Weighs PRESS (docs/RULES.md, "PRESS (evaluated, not part of v1)") under the frozen
 * constants and prints a verdict, SHIP or DROP, with the numbers behind it.
 * PRESS ships only if all three hold:
 *
 * 1. The optimal player uses it in at least 10% of rooms.
 * 2. It creates real bluffs: at least a quarter of the optimal player's
 *    presses are made when a STAY would more likely lose than win, so the
 *    press pays by making ghosts bolt rather than by a strong number.
 * 3. It keeps the targets: every target met without PRESS is still met.
 *
 *   npm run press                  PRESS_DROP = 16, as RULES.md proposes
 *   npm run press -- --drop 8      another drop
 *   npm run press -- --expiry-none under the earlier expiry rule (a missing call scored nothing)
 */

import { RULES } from "../../rules/src/index.ts";
import type { ExpiryRule } from "./game.ts";
import { PRESS_DROP, studyPress } from "./press.ts";
import { solveRules } from "./report.ts";

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const chips = (x: number) => x.toFixed(3);

const args = process.argv.slice(2);
const dropAt = args.indexOf("--drop");
const drop = dropAt >= 0 ? Number(args[dropAt + 1]) : PRESS_DROP;
const expiry: ExpiryRule = args.includes("--expiry-none") ? "no call" : "miss";

const started = performance.now();
const without = solveRules(RULES, undefined, false, expiry);
const press = studyPress(RULES, drop, expiry);
const seconds = (performance.now() - started) / 1000;

const value = (name: string) => without.strategies.find((s) => s.name === name)!.value;
const used = press.pressShare >= 0.1;
const bluffs = press.bluffOfPresses >= 0.25;
const lost = without.checks.filter((check, i) => check.met && !press.checks[i].met).map((check) => check.target.id);
const kept = lost.length === 0;
const verdict = used && bluffs && kept ? "SHIP" : "DROP";

console.log(
  [
    `## PRESS under the frozen constants (PRESS_DROP = ${drop}${expiry === "no call" ? ", under the earlier expiry rule (a missing call scored nothing)" : ""}): ${verdict}`,
    "",
    `ESCROW with PRESS = ${press.escrow} (without: ${without.escrow}).`,
    "",
    "| Chips a night | Without PRESS | With PRESS |",
    "| --- | --- | --- |",
    `| optimal, always acting | ${chips(without.optimal.value)} | ${chips(press.optimal)} |`,
    `| optimal, walking away when it pays | ${chips(value("optimal, walking away when it pays"))} | ${chips(press.walking)} |`,
    `| best visible-only | ${chips(value("best visible-only"))} | ${chips(press.visibleOnly)} |`,
    `| always stay | ${chips(value("always stay"))} | ${chips(press.alwaysStay)} |`,
    "",
    "| Test | Measured | Passes |",
    "| --- | --- | --- |",
    `| The optimal player presses in at least 10% of rooms | ${pct(press.pressShare)} (rooms 0, 1, 2: ${press.pressRooms.map(pct).join(", ")}) | ${used ? "yes" : "no"} |`,
    `| At least a quarter of presses are bluffs (a STAY would more likely lose) | ${pct(press.bluffOfPresses)} of presses, ${pct(press.bluffShare)} of rooms | ${bluffs ? "yes" : "no"} |`,
    `| Every target met without PRESS is still met | ${kept ? "all kept" : `lost: ${lost.join(", ")}`} | ${kept ? "yes" : "no"} |`,
    "",
    "Targets with PRESS:",
    "",
    "| # | Without PRESS | With PRESS |",
    "| --- | --- | --- |",
    ...press.checks.map((check, i) => {
      const before = without.checks[i];
      const show = (x: number) => (check.target.unit === "chips" ? chips(x) : pct(x));
      return `| ${check.target.id} | ${show(before.measured)} ${before.met ? "(met)" : "(missed)"} | ${show(check.measured)} ${check.met ? "(met)" : "(missed)"} |`;
    }),
    "",
    `Solved in ${seconds.toFixed(0)} s.`,
  ].join("\n"),
);
