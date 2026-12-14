/**
 * A seat's strategy without the glance: a STAY probability at every decision
 * (lap, history from its own side, the number it sees) and a call for every
 * history of the laps before the last.
 *
 * The call is sent with the last lap's STAY or PASS, so it can use the first
 * L - 1 laps only. The model's call is the median of the seat's posterior over
 * its own number given the opponent's choices under the opponent's strategy
 * (see `medianCalls`). Without a glance that posterior does not depend on the
 * number the seat sees: the opponent cannot see its own number, so its choices
 * say nothing about it.
 */

import { blindCall, type DuelConstants } from "./rules.ts";
import { nodeCount, nodeOf, nodeOffset, PASS, STAY, swapHistory } from "./tree.ts";

export interface Policy {
  readonly name: string;
  /** P(STAY) at [node * numberCount + seen]; the node's history is from this seat's side. */
  readonly stay: Float64Array;
  /** The call (raw) at [history * numberCount + seen], for every history of the first lapCount - 1 laps. */
  readonly call: Int16Array;
}

/** Histories a seat can call after: every history of the first lapCount - 1 laps. */
export function callHistories(c: DuelConstants): number {
  return 4 ** (c.lapCount - 1);
}

/** A policy from a STAY rule and a call table. */
export function makePolicy(
  c: DuelConstants,
  name: string,
  stay: (lap: number, history: number, seen: number) => number,
  call: Int16Array,
): Policy {
  const n = c.numberCount;
  const table = new Float64Array(nodeCount(c.lapCount) * n);
  for (let lap = 0; lap < c.lapCount; lap++) {
    for (let history = 0; history < 4 ** lap; history++) {
      const node = nodeOf(lap, history);
      for (let seen = 0; seen < n; seen++) table[node * n + seen] = stay(lap, history, seen);
    }
  }
  return { name, stay: table, call };
}

/** The same call after every history. */
export function constantCalls(c: DuelConstants, call: number): Int16Array {
  return new Int16Array(callHistories(c) * c.numberCount).fill(call);
}

/** The blind call (raw 31 with 64 numbers) after every history. */
export function blindCalls(c: DuelConstants): Int16Array {
  return constantCalls(c, blindCall(c));
}

/**
 * The opponent's reach over the number it sees (our number), at lap `lap`
 * after `history` (our side): the product of its probabilities of what it did.
 * Up to the uniform prior, this is our posterior over our own number.
 */
export function opponentReach(c: DuelConstants, opponent: Policy, lap: number, history: number): Float64Array {
  const n = c.numberCount;
  const reach = new Float64Array(n).fill(1);
  const theirs = swapHistory(history, lap);
  for (let k = 0; k < lap; k++) {
    const digit = Math.floor(theirs / 4 ** k) % 4;
    const prefix = theirs % 4 ** k;
    const node = nodeOf(k, prefix);
    const choice = digit >> 1; // the opponent's own bit, from its side
    for (let a = 0; a < n; a++) {
      const p = opponent.stay[node * n + a];
      reach[a] *= choice === STAY ? p : 1 - p;
    }
  }
  return reach;
}

/**
 * The lower weighted median of a posterior given as unnormalised weights: the
 * smallest x with P(own <= x) >= 1/2. It minimises the expected distance. With
 * no weight at all (a history the opponent's strategy never plays) the call is
 * blind.
 */
export function medianOf(weights: ArrayLike<number>, fallback: number): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i];
  if (!(total > 0)) return fallback;
  let running = 0;
  for (let i = 0; i < weights.length; i++) {
    running += weights[i];
    if (running >= total / 2 - 1e-12 * total) return i;
  }
  return weights.length - 1;
}

/** The model's call table against `opponent`: the median of the posterior after every history. */
export function medianCalls(c: DuelConstants, opponent: Policy): Int16Array {
  const n = c.numberCount;
  const last = c.lapCount - 1;
  const calls = new Int16Array(callHistories(c) * n);
  for (let history = 0; history < callHistories(c); history++) {
    const call = medianOf(opponentReach(c, opponent, last, history), blindCall(c));
    calls.fill(call, history * n, (history + 1) * n);
  }
  return calls;
}

/** The policy with another call table. */
export function withCalls(policy: Policy, call: Int16Array, name = policy.name): Policy {
  return { name, stay: policy.stay, call };
}

/** The STAY probability of `policy` at lap `lap`, history `history` (its side), seeing `seen`. */
export function stayProbability(c: DuelConstants, policy: Policy, lap: number, history: number, seen: number): number {
  return policy.stay[(nodeOffset(lap) + history) * c.numberCount + seen];
}

/** A rule that stays iff the number seen is at or below `atOrBelow[lap]` (-1: never), whatever happened. */
export function thresholdRule(atOrBelow: readonly number[]) {
  return (lap: number, _history: number, seen: number) => (seen <= atOrBelow[lap] ? STAY : PASS);
}
