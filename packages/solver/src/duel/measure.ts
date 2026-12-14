/**
 * Solves one Duel rule set: the equilibrium, the reference strategies against
 * it and what a best response wins against each, the glance, the early laps,
 * the practice bot, and every target.
 */

import { selfPlayProfile, type LapProfile } from "./analysis.ts";
import { bestResponse, type ResponseOptions } from "./best-response.ts";
import { bestBot, botPolicy, type BotChoice } from "./bot.ts";
import { solveEquilibrium, type Equilibrium, type EquilibriumOptions } from "./equilibrium.ts";
import { evaluate } from "./evaluate.ts";
import { makePolicy, thresholdRule, type Policy } from "./policy.ts";
import { escrowOf, type DuelConstants } from "./rules.ts";
import { checkDuelTargets, type DuelTargetCheck, type DuelTargetInputs } from "./targets.ts";
import { nodeOf } from "./tree.ts";

export interface StrategyRow {
  readonly name: string;
  /** Expected chips per match against the equilibrium. */
  readonly vsEquilibrium: number;
  /** What an exact best response to this strategy wins against it per match (null for a class of strategies). */
  readonly exploited: number | null;
}

/** How a strategy does against the bot. */
export interface BotMatch {
  readonly name: string;
  /** The strategy's expected chips per match against the bot. */
  readonly value: number;
}

export interface GlanceReport {
  /** The best responder to the equilibrium: never glancing, always glancing in lap 0, glancing when it pays. */
  readonly never: number;
  readonly always: number;
  readonly best: number;
  /** Per lap, the chance the best glancing responder glances at the start of that lap. */
  readonly rateByLap: number[];
  /** The best strategy that ignores the number it sees, without and with the glance. */
  readonly blindNever: number;
  readonly blindBest: number;
  readonly blindRate: number;
}

/** The equilibrium made to stay in some laps whatever it sees (everything else unchanged). */
export interface EarlyLapRow {
  readonly laps: readonly number[];
  /** Its chips per match against the equilibrium. */
  readonly vsEquilibrium: number;
  /** What a best response wins against it. */
  readonly exploited: number;
}

export interface DuelReport {
  readonly rules: DuelConstants;
  readonly escrow: number;
  /** Every call fixed at this table (a sensitivity check), or null for the model's median call. */
  readonly fixedCalls: Int16Array | null;
  readonly equilibrium: Equilibrium;
  readonly profile: LapProfile[];
  readonly strategies: StrategyRow[];
  readonly glance: GlanceReport;
  readonly earlyLaps: EarlyLapRow[];
  /** The best responder that also picks its call to win (not the median), and one told its own number. */
  readonly exactCall: number;
  readonly knowsOwn: number;
  readonly bot: (BotChoice & { exploited: number; equilibriumWins: number; against: BotMatch[] }) | null;
  readonly checks: DuelTargetCheck[];
  readonly met: number;
  readonly seconds: number;
}

export interface MeasureOptions {
  /** Also fit the bot and value the extras (exact calls, a known number, the early laps). */
  readonly full?: boolean;
  /**
   * Fix every seat's call at this table ([history * n + seen]) everywhere: in the equilibrium, the
   * reference strategies and every best response. The default is the model's median call.
   */
  readonly calls?: Int16Array;
  /** How hard to solve the equilibrium (defaults: equilibrium.ts). */
  readonly equilibrium?: EquilibriumOptions;
  readonly log?: (line: string) => void;
}

const sum = (xs: readonly number[]) => xs.reduce((t, x) => t + x, 0);

export function measureDuel(c: DuelConstants, options: MeasureOptions = {}): DuelReport {
  const started = performance.now();
  const equilibrium = solveEquilibrium(c, { ...options.equilibrium, calls: options.calls, log: options.log });
  const sigma = equilibrium.policy;
  const profile = selfPlayProfile(c, sigma);
  // Every best response calls the model's median, unless the calls are fixed.
  const base: ResponseOptions = options.calls ? { calls: options.calls } : {};
  const respond = (opponent: Policy, extra: ResponseOptions = {}) => bestResponse(c, opponent, { ...base, ...extra });

  // Reference strategies read the opponent's choices for their call the way the equilibrium does.
  const reference = (name: string, rule: Parameters<typeof makePolicy>[2]) => makePolicy(c, name, rule, sigma.call);
  const alwaysStay = reference("always stay", () => 1);
  const alwaysPass = reference("always pass", () => 0);
  const coinFlip = reference("stay half the time at random", () => 0.5);
  const followLast = reference("stay in lap 0, then do what the opponent did last", (lap, history) =>
    lap === 0 ? 1 : Math.floor(history / 4 ** (lap - 1)) % 2,
  );
  const reader = reference("simple reader: stay iff the number seen is 32 or less", thresholdRule([31, 31, 31]));
  const row = (policy: Policy): StrategyRow => ({
    name: policy.name,
    vsEquilibrium: evaluate(c, policy, sigma),
    exploited: respond(policy).value,
  });

  const blind = respond(sigma, { blind: true });
  const blindGlance = respond(sigma, { blind: true, glance: "best" });
  const glanceBest = respond(sigma, { glance: "best" });
  const glanceFirst = respond(sigma, { glance: "first" });

  const strategies: StrategyRow[] = [
    { name: "equilibrium", vsEquilibrium: 0, exploited: equilibrium.exploitability },
    row(alwaysStay),
    row(alwaysPass),
    row(coinFlip),
    row(followLast),
    { name: "best strategy that ignores the number seen", vsEquilibrium: blind.value, exploited: null },
    { name: "... and glances when it pays", vsEquilibrium: blindGlance.value, exploited: null },
    row(reader),
  ];

  let bot: DuelReport["bot"] = null;
  let exactCall = Number.NaN;
  let knowsOwn = Number.NaN;
  const earlyLaps: EarlyLapRow[] = [];
  if (options.full) {
    const fit = bestBot(c, sigma);
    const policy = botPolicy(c, fit.atOrBelow, `bot: stay at or below ${fit.atOrBelow.join(", ")}`);
    const exploited = respond(policy).value;
    const against: BotMatch[] = [sigma, alwaysStay, alwaysPass, reader].map((p) => ({
      name: p.name,
      value: evaluate(c, p, policy),
    }));
    against.push({ name: "best response to the bot", value: exploited });
    bot = { ...fit, exploited, equilibriumWins: against[0].value, against };
    strategies.push({ name: policy.name, vsEquilibrium: fit.value, exploited });
    if (!options.calls) {
      exactCall = bestResponse(c, sigma, { exactCall: true }).value;
      knowsOwn = bestResponse(c, sigma, { knowsOwn: true }).value;
    }
    const n = c.numberCount;
    for (const laps of [[0], [1], [0, 1]]) {
      const stay = sigma.stay.slice();
      for (const lap of laps) stay.fill(1, nodeOf(lap, 0) * n, nodeOf(lap + 1, 0) * n);
      const forced: Policy = { name: "forced", stay, call: sigma.call };
      earlyLaps.push({ laps, vsEquilibrium: evaluate(c, forced, sigma), exploited: respond(forced).value });
    }
  }

  const inputs: DuelTargetInputs = {
    alwaysStay: strategies[1].vsEquilibrium,
    alwaysPass: strategies[2].vsEquilibrium,
    bestBlind: Math.max(blind.value, blindGlance.value),
    spreads: profile.map((lap) => lap.spread),
    close: sum(profile.map((lap) => lap.close)) / profile.length,
    glanceRate: sum(glanceBest.glanceRate),
    glanceOverAlways: glanceBest.value - glanceFirst.value,
    glanceOverNever: glanceBest.value - equilibrium.exploitability,
  };
  const checks = checkDuelTargets(inputs);
  return {
    rules: c,
    escrow: escrowOf(c),
    fixedCalls: options.calls ?? null,
    equilibrium,
    profile,
    strategies,
    glance: {
      never: equilibrium.exploitability,
      always: glanceFirst.value,
      best: glanceBest.value,
      rateByLap: glanceBest.glanceRate,
      blindNever: blind.value,
      blindBest: blindGlance.value,
      blindRate: sum(blindGlance.glanceRate),
    },
    earlyLaps,
    exactCall,
    knowsOwn,
    bot,
    checks,
    met: checks.filter((check) => check.met).length,
    seconds: (performance.now() - started) / 1000,
  };
}
