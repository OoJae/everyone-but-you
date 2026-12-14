/**
 * Markdown for a solved rule set. `npm run solve` prints it, and RESULTS.md
 * quotes it.
 */

import { ROOM_COUNT, type NightRules } from "../../rules/src/index.ts";
import type { Report } from "./report.ts";

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const chips = (x: number) => (Math.abs(x) < 0.0005 ? "0.000" : x.toFixed(3));

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

const rooms = Array.from({ length: ROOM_COUNT }, (_, room) => room);

/** The constants of a rule set as the RULES.md table. */
export function constantsTable(rules: NightRules): string {
  const header = ["Name", ...rooms.map((room) => `Room ${room}`)];
  return [
    table(header, [
      ["`ANTE`", ...rules.ante.map(String)],
      ["`STAY`", ...rules.stay.map(String)],
      ["`NERVE` of ghost A", ...rules.nerve.map((n) => String(n.A))],
      ["`NERVE` of ghost B", ...rules.nerve.map((n) => String(n.B))],
    ]),
    "",
    `- \`COIN_COUNT\` = ${rules.coinCount}, \`CALL_FEE\` = ${rules.callFee}, \`CALL_EXACT\` = ${rules.callExact}, ` +
      `\`CALL_NEAR\` = ${rules.callNear}, \`CALL_NEAR_RANGE\` = ${rules.callNearRange}.`,
  ].join("\n");
}

/** Expected chips per night of every strategy, with the share of each room and of the call. */
export function strategiesTable(report: Report): string {
  const header = ["Strategy", "Chips a night", ...rooms.map((room) => `Room ${room}`), "Call"];
  return table(
    header,
    report.strategies.map((s) => [
      s.name === "optimal" ? "**optimal**" : s.name,
      s.name === "optimal" ? `**${chips(s.value)}**` : chips(s.value),
      ...(s.measures.rooms.length > 0 ? s.measures.rooms.map((room) => chips(room.delta)) : rooms.map(() => "")),
      Number.isNaN(s.measures.callDelta) ? "" : chips(s.measures.callDelta),
    ]),
  );
}

/** Every target, its goal, the measured value and whether it is met. */
export function targetsTable(report: Report): string {
  const value = (unit: string, x: number) => (unit === "chips" ? chips(x) : pct(x));
  return table(
    ["#", "Target", "Goal", "Measured", "Met"],
    report.checks.map((check) => [
      check.target.id,
      check.target.name,
      check.target.goal,
      value(check.target.unit, check.measured),
      check.met ? "yes" : `**no** (short by ${value(check.target.unit, check.shortfall)})`,
    ]),
  );
}

/** How the optimal player's rooms go: how often they stay, what happens, what each room is worth. */
export function optimalRoomsTable(report: Report): string {
  const m = report.optimal;
  return table(
    ["Room", "A ghost bolts", "Stays", "Won", "Tied", "Lost", "Passed", "Close call", "Off the rule of thumb", "Chips"],
    m.rooms.map((room, i) => [
      String(i),
      pct(room.bolt),
      pct(room.choices[0]),
      pct(room.signals[0]),
      pct(room.signals[1]),
      pct(room.signals[2]),
      pct(room.signals[3]),
      pct(room.close),
      pct(room.offRule),
      chips(room.delta),
    ]),
  );
}

/** The whole report as markdown. */
export function reportMarkdown(report: Report, title: string): string {
  const m = report.optimal;
  return [
    `## ${title}`,
    "",
    constantsTable(report.rules),
    "",
    `ESCROW = ${report.escrow}.`,
    "",
    "### Expected chips per night",
    "",
    strategiesTable(report),
    "",
    "### Targets",
    "",
    targetsTable(report),
    "",
    `${report.met} of ${report.checks.length} targets met.`,
    "",
    "### The optimal player's rooms",
    "",
    optimalRoomsTable(report),
    "",
    `The optimal call is exact in ${pct(m.callExact)} of nights and within 4 in ${pct(m.callClose)}; ` +
      `the call is worth ${chips(m.callDelta)} chips a night.`,
    "",
    `Solved in ${report.seconds.toFixed(1)} s.`,
  ].join("\n");
}
