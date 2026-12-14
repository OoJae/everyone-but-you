/**
 * A symmetric equilibrium of the Duel, by CFR+ (counterfactual regret
 * minimisation with regret matching+ and linear averaging) in self-play.
 *
 * The strategy space is every behavioural STAY rule: at each lap, after each
 * history of both seats' earlier choices, a STAY probability for each number
 * seen. That holds every history-dependent threshold and every mixture of
 * them.
 *
 * The call is the model's: the median of the posterior under the opponent's
 * strategy. It depends on the strategy, so the solver refreshes both seats'
 * call table from the average strategy every `period` iterations. Freezing the
 * table does not work: each seat then learns to steer the history so that the
 * other's fixed call misses, and the medians of the result drift far from the
 * table. Refreshing often, against an average that moves by O(1/t), lets the
 * table track the strategy; a call that sits on a knife edge flips back and
 * forth, which plays like a mixed call. The result reports whether the last
 * refresh moved any call.
 *
 * The game is symmetric (pots split exactly in half, see rules.ts), so both
 * seats share one strategy. Updating it from one seat's counterfactual values
 * is plain simultaneous self-play started from a symmetric point: the other
 * seat's update would be the same by symmetry.
 *
 * The quality of the result is its exploitability: what an exact best
 * response wins against it per match. By symmetry the equilibrium is worth 0
 * against itself.
 */

import { bestResponse } from "./best-response.ts";
import { terminalSummaries } from "./evaluate.ts";
import { blindCalls, medianCalls, type Policy } from "./policy.ts";
import { matchChips, type DuelConstants } from "./rules.ts";
import { extend, nodeCount, nodeOf, swapHistory } from "./tree.ts";

export interface EquilibriumOptions {
  /** CFR+ iterations between two refreshes of the calls. */
  readonly period?: number;
  /** Measure the exploitability every this many iterations. */
  readonly checkEvery?: number;
  /** Stop once the exploitability is at most this. */
  readonly tolerance?: number;
  /** Stop here in any case. */
  readonly maxIterations?: number;
  /**
   * Per lap: null to solve freely, 1 or 0 to make both seats always stay or always pass in that lap
   * (the equilibrium of that restricted game; the exploitability is still measured in the full game).
   */
  readonly fixed?: readonly (number | null)[];
  /** Keep both seats' calls at this table for good, instead of the posterior median (a sensitivity check). */
  readonly calls?: Int16Array;
  /** Progress lines. */
  readonly log?: (line: string) => void;
}

export interface Equilibrium {
  /** The strategy, with its call table. */
  readonly policy: Policy;
  /**
   * What the best response wins against it per match: the better of a responder that calls the median
   * of its posterior (the model) and one that calls from the equilibrium's own table.
   */
  readonly exploitability: number;
  /** Iterations at the checkpoint returned (the least exploitable one). */
  readonly iterations: number;
  /** Whether the refresh at that checkpoint left every call where it was (a fixed point of the median call). */
  readonly callsSettled: boolean;
}

/** Payoff matrices of every complete history for fixed calls: [history][a * n + b], already times P(a, b). */
function payoffMatrices(c: DuelConstants, calls: Int16Array): Float64Array[] {
  const n = c.numberCount;
  const laps = c.lapCount;
  const scale = 1 / (n * n);
  return terminalSummaries(c).map((summary, history) => {
    const before = history % 4 ** (laps - 1);
    const theirs = swapHistory(before, laps - 1);
    const m = new Float64Array(n * n);
    for (let a = 0; a < n; a++) {
      const callB = calls[theirs * n + a];
      for (let b = 0; b < n; b++) m[a * n + b] = matchChips(summary, a, b, calls[before * n + b], callB) * scale;
    }
    return m;
  });
}

export function solveEquilibrium(c: DuelConstants, options: EquilibriumOptions = {}): Equilibrium {
  const n = c.numberCount;
  const laps = c.lapCount;
  const nodes = nodeCount(laps);
  const period = options.period ?? 20;
  const checkEvery = options.checkEvery ?? Math.max(period, 2000 - (2000 % period));
  const tolerance = options.tolerance ?? 0.01;
  const maxIterations = options.maxIterations ?? 40000;
  const regret = new Float64Array(nodes * n * 2);
  const current = new Float64Array(nodes * n).fill(0.5);
  /** The fixed STAY probability of each node, or NaN where the strategy is free. */
  const forced = new Float64Array(nodes * n).fill(Number.NaN);
  for (let lap = 0; lap < laps; lap++) {
    const f = options.fixed?.[lap];
    if (f === null || f === undefined) continue;
    forced.fill(f, nodeOf(lap, 0) * n, nodeOf(lap + 1, 0) * n);
  }
  const applyForced = () => {
    for (let i = 0; i < nodes * n; i++) if (!Number.isNaN(forced[i])) current[i] = forced[i];
  };
  applyForced();
  const avgNum = new Float64Array(nodes * n);
  const avgDen = new Float64Array(nodes * n);
  let calls = options.calls ?? blindCalls(c);
  let matrices = payoffMatrices(c, calls);
  let weight = 0;

  const walk = (lap: number, history: number, reachA: Float64Array, reachB: Float64Array): Float64Array => {
    const v = new Float64Array(n);
    if (lap === laps) {
      const m = matrices[history];
      for (let a = 0; a < n; a++) {
        const r = reachB[a];
        if (r === 0) continue;
        const row = a * n;
        for (let b = 0; b < n; b++) v[b] += r * m[row + b];
      }
      return v;
    }
    const nodeA = nodeOf(lap, history);
    const nodeB = nodeOf(lap, swapHistory(history, lap));
    const cfv = [new Float64Array(n), new Float64Array(n)];
    for (let own = 0; own < 2; own++) {
      const childA = new Float64Array(n);
      for (let b = 0; b < n; b++) {
        const p = current[nodeA * n + b];
        childA[b] = reachA[b] * (own === 1 ? p : 1 - p);
      }
      for (let choice = 0; choice < 2; choice++) {
        const childB = new Float64Array(n);
        for (let a = 0; a < n; a++) {
          const p = current[nodeB * n + a];
          childB[a] = reachB[a] * (choice === 1 ? p : 1 - p);
        }
        const child = walk(lap + 1, extend(history, lap, own, choice), childA, childB);
        for (let b = 0; b < n; b++) cfv[own][b] += child[b];
      }
    }
    for (let b = 0; b < n; b++) {
      const i = nodeA * n + b;
      const p = current[i];
      v[b] = p * cfv[1][b] + (1 - p) * cfv[0][b];
      regret[2 * i] = Math.max(0, regret[2 * i] + cfv[0][b] - v[b]);
      regret[2 * i + 1] = Math.max(0, regret[2 * i + 1] + cfv[1][b] - v[b]);
      avgNum[i] += weight * reachA[b] * p;
      avgDen[i] += weight * reachA[b];
    }
    return v;
  };

  /** The average strategy; where its own seat has never reached a node, the current one. */
  const averageStay = (): Float64Array => {
    const avg = new Float64Array(nodes * n);
    for (let i = 0; i < nodes * n; i++) avg[i] = avgDen[i] > 1e-300 ? avgNum[i] / avgDen[i] : current[i];
    return avg;
  };

  const exploitabilityOf = (policy: Policy) =>
    options.calls
      ? bestResponse(c, policy, { calls: options.calls }).value
      : Math.max(bestResponse(c, policy).value, bestResponse(c, policy, { calls: policy.call }).value);

  let iterations = 0;
  let callsSettled = false;
  let policy: Policy = { name: "equilibrium", stay: current.slice(), call: calls };
  let best: Equilibrium = { policy, exploitability: Infinity, iterations: 0, callsSettled: false };
  while (iterations < maxIterations) {
    for (let t = 0; t < period; t++) {
      iterations++;
      weight = iterations;
      walk(0, 0, new Float64Array(n).fill(1), new Float64Array(n).fill(1));
      for (let i = 0; i < nodes * n; i++) {
        const r0 = regret[2 * i];
        const r1 = regret[2 * i + 1];
        current[i] = r0 + r1 > 0 ? r1 / (r0 + r1) : 0.5;
      }
      applyForced();
    }
    const stay = averageStay();
    const nextCalls = options.calls ?? medianCalls(c, { name: "equilibrium", stay, call: calls });
    callsSettled = nextCalls.every((call, i) => call === calls[i]);
    if (!callsSettled) {
      calls = nextCalls;
      matrices = payoffMatrices(c, calls);
    }
    policy = { name: "equilibrium", stay, call: calls };
    if (iterations % checkEvery !== 0 && iterations < maxIterations) continue;
    const measured = exploitabilityOf(policy);
    options.log?.(`${iterations} iterations: exploitability ${measured.toFixed(5)}`);
    // A check right after a call flipped can catch the strategy mid-adjustment: keep the best checkpoint.
    if (measured < best.exploitability) best = { policy, exploitability: measured, iterations, callsSettled };
    if (measured <= tolerance) break;
  }
  return best;
}
