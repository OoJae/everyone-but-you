/**
 * Markdown for a solved Duel rule set. `npm run duel` prints it and
 * DUEL-RESULTS.md quotes it.
 */

import type { DuelReport } from "./measure.ts";
import type { PartyCheck } from "./party.ts";

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const chips = (x: number) => (Math.abs(x) < 0.0005 ? "0.000" : x.toFixed(3));

export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

export function constantsTable(report: DuelReport): string {
  const c = report.rules;
  return [
    table(
      ["Name", ...c.ante.map((_, lap) => `Lap ${lap}`)],
      [
        ["`ANTE`", ...c.ante.map(String)],
        ["`STAY`", ...c.stay.map(String)],
      ],
    ),
    "",
    `\`GLANCE_COST\` = ${c.glanceCost}, \`GLANCE_LINE\` = ${c.glanceLine} (raw), \`CALL_ANTE\` = ${c.callAnte}, ` +
      `\`ESCROW\` = ${report.escrow}.`,
  ].join("\n");
}

export function strategiesTable(report: DuelReport): string {
  return table(
    ["Strategy", "Chips a match against the equilibrium", "A best response wins against it"],
    report.strategies.map((s) => [s.name, chips(s.vsEquilibrium), s.exploited === null ? "" : chips(s.exploited)]),
  );
}

/** The equilibrium's stay rate by the number seen (shown 1 to 64), in four bands. */
export function profileTable(report: DuelReport): string {
  const band = (rates: Float64Array, lo: number, hi: number) => {
    let total = 0;
    for (let i = lo; i < hi; i++) total += rates[i];
    return pct(total / (hi - lo));
  };
  const n = report.rules.numberCount;
  const q = n / 4;
  return table(
    [
      "Lap",
      "Stays",
      `Sees ${1}-${q}`,
      `Sees ${q + 1}-${2 * q}`,
      `Sees ${2 * q + 1}-${3 * q}`,
      `Sees ${3 * q + 1}-${n}`,
      "Spread",
      "Both stay",
      "One stays",
      "Nobody stays",
      "Mixes",
      "Close call",
    ],
    report.profile.map((lap) => [
      String(lap.lap),
      pct(lap.stayRate),
      band(lap.stayBySeen, 0, q),
      band(lap.stayBySeen, q, 2 * q),
      band(lap.stayBySeen, 2 * q, 3 * q),
      band(lap.stayBySeen, 3 * q, n),
      pct(lap.spread),
      pct(lap.bothStay),
      pct(lap.oneStays),
      pct(lap.nobodyStays),
      pct(lap.mixed),
      pct(lap.close),
    ]),
  );
}

export function glanceTable(report: DuelReport): string {
  const g = report.glance;
  const rate = g.rateByLap.reduce((t, x) => t + x, 0);
  return table(
    ["Player against the equilibrium", "Chips a match", "Glances in"],
    [
      ["best response, never glances", chips(g.never), "0%"],
      ["best response, always glances at the start of lap 0", chips(g.always), "100%"],
      [
        "best response, glances when it pays",
        chips(g.best),
        `${pct(rate)} (lap 0: ${pct(g.rateByLap[0])}, lap 1: ${pct(g.rateByLap[1])}, lap 2: ${pct(g.rateByLap[2])})`,
      ],
      ["best strategy that ignores the number seen, never glances", chips(g.blindNever), "0%"],
      ["... glances when it pays", chips(g.blindBest), pct(g.blindRate)],
    ],
  );
}

export function earlyLapsTable(report: DuelReport): string {
  return table(
    ["The equilibrium, made to stay whatever it sees in", "Chips a match against the equilibrium", "A best response wins against it"],
    report.earlyLaps.map((row) => [
      row.laps.map((lap) => `lap ${lap}`).join(" and "),
      chips(row.vsEquilibrium),
      chips(row.exploited),
    ]),
  );
}

export function targetsTable(report: DuelReport): string {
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

export function partyTable(checks: readonly PartyCheck[]): string {
  return table(
    ["Seats", "Other seats stay at or below", "Always stay", "Always pass", "Same thresholds", "Best thresholds", "Best value"],
    checks.map((p) => [
      String(p.seats),
      p.others.join(", "),
      chips(p.rows[0].value),
      chips(p.rows[1].value),
      chips(p.rows[2].value),
      p.best.atOrBelow.join(", "),
      chips(p.best.value),
    ]),
  );
}

export function reportMarkdown(report: DuelReport, title: string, party: readonly PartyCheck[]): string {
  const eq = report.equilibrium;
  const lines = [
    `## ${title}`,
    "",
    constantsTable(report),
    "",
    "### The equilibrium",
    "",
    `CFR+ in self-play over every behavioural STAY rule (lap, history, number seen), ` +
      (report.fixedCalls
        ? `every call fixed at ${report.fixedCalls[0]} (a sensitivity check): `
        : `the call the posterior median: `) +
      `${eq.iterations} iterations. A best response wins ${chips(eq.exploitability)} chips a match against it ` +
      `(its exploitability).` +
      (report.fixedCalls ? "" : ` Calls ${eq.callsSettled ? "settled" : "still moving"} at that checkpoint.`),
    "",
    profileTable(report),
    "",
    "### Expected chips per match",
    "",
    strategiesTable(report),
    "",
    "### Glance",
    "",
    glanceTable(report),
  ];
  if (report.earlyLaps.length > 0) lines.push("", "### The early laps", "", earlyLapsTable(report));
  if (!Number.isNaN(report.exactCall)) {
    lines.push(
      "",
      "### Outside the model",
      "",
      `- A best response that also picks its call to beat the opponent's predictable median call (it sees the ` +
        `opponent's number and can work out that call from the public history) wins ${chips(report.exactCall)} chips a match.`,
      `- A best response that knows its own number from lap 0 (as after a Show) wins ${chips(report.knowsOwn)} chips a match.`,
    );
  }
  if (report.bot) {
    const b = report.bot;
    lines.push(
      "",
      "### The practice bot",
      "",
      `Best history-free thresholds against the equilibrium: stay iff the number seen is at or below ` +
        `${b.atOrBelow.join(", ")} (raw) in laps 0, 1, 2; call ${Math.floor((report.rules.numberCount - 1) / 2)}. ` +
        `Against the equilibrium the bot makes ${chips(b.value)} chips a match; a player of the equilibrium makes ` +
        `${chips(b.equilibriumWins)} against the bot, and a best response to the bot ${chips(b.exploited)}.`,
      "",
      table(
        ["Strategy", "Chips a match against the bot"],
        b.against.map((m) => [m.name, chips(m.value)]),
      ),
    );
  }
  if (party.length > 0) lines.push("", "### Party tables (points)", "", partyTable(party));
  lines.push(
    "",
    "### Targets",
    "",
    targetsTable(report),
    "",
    `${report.met} of ${report.checks.length} targets met. Solved in ${report.seconds.toFixed(1)} s.`,
  );
  return lines.join("\n");
}
