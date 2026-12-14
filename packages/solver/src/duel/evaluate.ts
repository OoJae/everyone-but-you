/**
 * Exact expected chips of one policy against another: every pair of numbers
 * (numberCount^2 of them, equally likely) and every history, weighted by both
 * policies' probabilities. Nothing is sampled.
 */

import type { Policy } from "./policy.ts";
import { matchChips, summarizePath, type DuelConstants, type PathSummary } from "./rules.ts";
import { extend, nodeOf, staysOf, swapHistory } from "./tree.ts";

/** The summary of every complete history (lapCount laps, A's side), with no glance. */
export function terminalSummaries(c: DuelConstants, glanceA: number | null = null, glanceB: number | null = null): PathSummary[] {
  const summaries: PathSummary[] = [];
  for (let history = 0; history < 4 ** c.lapCount; history++) {
    const { own, opponent } = staysOf(history, c.lapCount);
    summaries.push(summarizePath(c, own, opponent, glanceA, glanceB));
  }
  return summaries;
}

/**
 * A's expected chips per number A sees, against B: entry b is the sum over
 * every a of P(a, b) * E[A's chips | a, b]. The entries add up to A's value.
 */
export function evaluatePerSeen(c: DuelConstants, a: Policy, b: Policy): Float64Array {
  const n = c.numberCount;
  const laps = c.lapCount;
  const summaries = terminalSummaries(c);
  const scale = 1 / (n * n);
  const out = new Float64Array(n);

  const walk = (lap: number, history: number, reachA: Float64Array, reachB: Float64Array): void => {
    if (lap === laps) {
      const summary = summaries[history];
      const before = history % 4 ** (laps - 1);
      const theirs = swapHistory(before, laps - 1);
      for (let seenByA = 0; seenByA < n; seenByA++) {
        if (reachA[seenByA] === 0) continue;
        const callA = a.call[before * n + seenByA];
        let total = 0;
        for (let seenByB = 0; seenByB < n; seenByB++) {
          if (reachB[seenByB] === 0) continue;
          // seenByB is A's own number, seenByA is B's.
          total += reachB[seenByB] * matchChips(summary, seenByB, seenByA, callA, b.call[theirs * n + seenByB]);
        }
        out[seenByA] += reachA[seenByA] * total * scale;
      }
      return;
    }
    const nodeA = nodeOf(lap, history);
    const nodeB = nodeOf(lap, swapHistory(history, lap));
    for (let own = 0; own < 2; own++) {
      const nextA = new Float64Array(n);
      let any = false;
      for (let i = 0; i < n; i++) {
        const p = a.stay[nodeA * n + i];
        nextA[i] = reachA[i] * (own === 1 ? p : 1 - p);
        if (nextA[i] !== 0) any = true;
      }
      if (!any) continue;
      for (let opponent = 0; opponent < 2; opponent++) {
        const nextB = new Float64Array(n);
        let anyB = false;
        for (let i = 0; i < n; i++) {
          const p = b.stay[nodeB * n + i];
          nextB[i] = reachB[i] * (opponent === 1 ? p : 1 - p);
          if (nextB[i] !== 0) anyB = true;
        }
        if (!anyB) continue;
        walk(lap + 1, extend(history, lap, own, opponent), nextA, nextB);
      }
    }
  };

  walk(0, 0, new Float64Array(n).fill(1), new Float64Array(n).fill(1));
  return out;
}

/** A's expected chips per match against B. */
export function evaluate(c: DuelConstants, a: Policy, b: Policy): number {
  return evaluatePerSeen(c, a, b).reduce((total, x) => total + x, 0);
}
