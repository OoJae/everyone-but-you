/**
 * How a policy plays against itself, lap by lap: how often it stays, as a
 * function of the number it sees, what happens at the table, and how close
 * its two choices are in value at each decision.
 */

import { terminalSummaries } from "./evaluate.ts";
import type { Policy } from "./policy.ts";
import { matchChips, type DuelConstants } from "./rules.ts";
import { extend, nodeOf, swapHistory } from "./tree.ts";

export interface LapProfile {
  readonly lap: number;
  /** P(STAY in this lap | the number seen), entry per number seen. */
  readonly stayBySeen: Float64Array;
  /** max - min of `stayBySeen`: how much the number seen moves the choice. */
  readonly spread: number;
  /** Chance a given seat stays. */
  readonly stayRate: number;
  /** Chance both stay, exactly one stays, nobody stays (the pot carries). */
  readonly bothStay: number;
  readonly oneStays: number;
  readonly nobodyStays: number;
  /**
   * Share of this lap's decisions (weighted by how often they are reached) where the two choices'
   * values, for the rest of the match, are less than this lap's ante apart.
   */
  readonly close: number;
  /** Share of this lap's decisions where the policy mixes (STAY probability strictly between 1% and 99%). */
  readonly mixed: number;
}

/** The lap-by-lap profile of `policy` playing against itself. */
export function selfPlayProfile(c: DuelConstants, policy: Policy): LapProfile[] {
  const n = c.numberCount;
  const laps = c.lapCount;
  const scale = 1 / (n * n);
  const summaries = terminalSummaries(c);
  const stayNum = Array.from({ length: laps }, () => new Float64Array(n));
  const stayDen = Array.from({ length: laps }, () => new Float64Array(n));
  const both = new Float64Array(laps);
  const one = new Float64Array(laps);
  const none = new Float64Array(laps);
  const close = new Float64Array(laps);
  const mixed = new Float64Array(laps);

  const walk = (lap: number, history: number, reachA: Float64Array, reachB: Float64Array): Float64Array => {
    const v = new Float64Array(n);
    if (lap === laps) {
      const summary = summaries[history];
      const before = history % 4 ** (laps - 1);
      const theirs = swapHistory(before, laps - 1);
      for (let a = 0; a < n; a++) {
        if (reachB[a] === 0) continue;
        const callB = policy.call[theirs * n + a];
        for (let b = 0; b < n; b++) {
          v[b] += reachB[a] * scale * matchChips(summary, a, b, policy.call[before * n + b], callB);
        }
      }
      return v;
    }
    const nodeA = nodeOf(lap, history);
    const nodeB = nodeOf(lap, swapHistory(history, lap));
    const pA = policy.stay.subarray(nodeA * n, nodeA * n + n);
    const pB = policy.stay.subarray(nodeB * n, nodeB * n + n);
    let stayA = 0;
    let passA = 0;
    let stayB = 0;
    let passB = 0;
    for (let i = 0; i < n; i++) {
      stayA += reachA[i] * pA[i];
      passA += reachA[i] * (1 - pA[i]);
      stayB += reachB[i] * pB[i];
      passB += reachB[i] * (1 - pB[i]);
    }
    both[lap] += stayA * stayB * scale;
    one[lap] += (stayA * passB + passA * stayB) * scale;
    none[lap] += passA * passB * scale;
    const cfv = [new Float64Array(n), new Float64Array(n)];
    for (let own = 0; own < 2; own++) {
      const childA = reachA.map((r, i) => r * (own === 1 ? pA[i] : 1 - pA[i]));
      for (let choice = 0; choice < 2; choice++) {
        const childB = reachB.map((r, i) => r * (choice === 1 ? pB[i] : 1 - pB[i]));
        const child = walk(lap + 1, extend(history, lap, own, choice), childA, childB);
        for (let b = 0; b < n; b++) cfv[own][b] += child[b];
      }
    }
    let opponentMass = 0;
    for (let a = 0; a < n; a++) opponentMass += reachB[a];
    const mass = opponentMass * scale;
    for (let b = 0; b < n; b++) {
      v[b] = pA[b] * cfv[1][b] + (1 - pA[b]) * cfv[0][b];
      const weight = reachA[b] * mass;
      if (weight === 0) continue;
      stayNum[lap][b] += weight * pA[b];
      stayDen[lap][b] += weight;
      if (Math.abs(cfv[1][b] - cfv[0][b]) / mass < c.ante[lap]) close[lap] += weight;
      if (pA[b] > 0.01 && pA[b] < 0.99) mixed[lap] += weight;
    }
    return v;
  };

  walk(0, 0, new Float64Array(n).fill(1), new Float64Array(n).fill(1));

  return Array.from({ length: laps }, (_, lap) => {
    const stayBySeen = stayNum[lap].map((x, b) => (stayDen[lap][b] > 0 ? x / stayDen[lap][b] : 0));
    let lo = Infinity;
    let hi = -Infinity;
    let rate = 0;
    for (let b = 0; b < n; b++) {
      lo = Math.min(lo, stayBySeen[b]);
      hi = Math.max(hi, stayBySeen[b]);
      rate += stayNum[lap][b];
    }
    return {
      lap,
      stayBySeen,
      spread: hi - lo,
      stayRate: rate,
      bothStay: both[lap],
      oneStays: one[lap],
      nobodyStays: none[lap],
      close: close[lap],
      mixed: mixed[lap],
    };
  });
}
