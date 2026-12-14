/**
 * Pricing call constants quickly.
 *
 * The call is sent with the last choice and scored against the number alone,
 * so for a fixed way of playing the rooms it adds the same amount whatever the
 * rooms paid. The search exploits that: it solves a room structure once,
 * collects every belief the optimal player can hold when calling, and then
 * prices any call fee, prize and near band against those beliefs directly.
 * The final candidates are always re-solved exactly (report.ts), because the
 * call's prizes also move, a little, how much a room result is worth knowing.
 */

import { WALK_AWAY, type Evaluation } from "./solve.ts";

/**
 * A belief at the call, as probabilities, with the chance of holding it.
 *
 * Under the expiry rule a player may also walk away in the last room: the room
 * counts as a PASS and no call is scored. That pays when the call is worth
 * less than nothing and the chosen choice is worth little more than a PASS.
 * `margins` holds, for the spots with this belief, how much the chosen choice
 * is worth above walking away (ascending, only those below the largest fee the
 * book will price), and `marginChances` their chances.
 */
export interface CallBelief {
  readonly chance: number;
  readonly probabilities: Float64Array;
  readonly margins: Float64Array;
  readonly marginChances: Float64Array;
}

/** Call constants, as in `NightRules`. */
export interface CallConstants {
  readonly callFee: number;
  readonly callExact: number;
  readonly callNear: number;
  readonly callNearRange: number;
}

/** How a call constant set plays against a set of beliefs. */
export interface CallPrice {
  /** Expected chips the best call adds, fee included. */
  readonly value: number;
  /** Chance the best call is exact, and within `within` of the number. */
  readonly exact: number;
  readonly close: number;
  /** Expected chips a player gains by also walking away when that pays (see `CallBelief`). */
  readonly walkGain: number;
}

/**
 * Every belief the strategy of `evaluation` can hold at the call, merged when
 * equal, with the walk-away margins of its spots below `maxFee`.
 */
export function callBeliefs(evaluation: Evaluation, maxFee: number): CallBelief[] {
  const { shapes, game } = evaluation.solver;
  const last = game.rooms - 1;
  const merged = new Map<string, { chance: number; probabilities: Float64Array; margins: Map<number, number> }>();
  evaluation.walk({
    decision(spot, picked, chance) {
      if (spot.room !== last || picked === WALK_AWAY) return;
      const key = `${shapes.clamp(spot.shape, spot.lo, spot.hi)}/${spot.lo}/${spot.hi}`;
      let entry = merged.get(key);
      if (entry === undefined) {
        const vector = shapes.vectors[spot.shape];
        const mass = shapes.mass(spot.shape, spot.lo, spot.hi);
        const probabilities = new Float64Array(game.numbers);
        for (let n = spot.lo; n <= spot.hi; n++) probabilities[n] = vector[n] / mass;
        merged.set(key, (entry = { chance: 0, probabilities, margins: new Map() }));
      }
      entry.chance += chance;
      const margin = spot.values[picked] - spot.walkValue;
      if (margin < maxFee) entry.margins.set(margin, (entry.margins.get(margin) ?? 0) + chance);
    },
  });
  return [...merged.values()].map(({ chance, probabilities, margins }) => {
    const sorted = [...margins].sort((a, b) => a[0] - b[0]);
    return {
      chance,
      probabilities,
      margins: Float64Array.from(sorted, ([margin]) => margin),
      marginChances: Float64Array.from(sorted, ([, c]) => c),
    };
  });
}

/**
 * Beliefs at the call, ready to price many call constant sets: for each belief
 * the chance of every number and, for each near band up to `maxRange`, the
 * chance of landing near each call.
 */
export class CallBook {
  readonly beliefs: readonly CallBelief[];
  readonly numbers: number;
  readonly maxRange: number;
  /** near[range - 1][belief][call]: chance of a near miss (not exact) for each call. */
  private readonly near: Float64Array[][];
  /** Running sums of each belief's margin chances, and of margin times chance. */
  private readonly cumChance: Float64Array[];
  private readonly cumMargin: Float64Array[];

  constructor(beliefs: readonly CallBelief[], maxRange = 4) {
    this.beliefs = beliefs;
    this.numbers = beliefs.length > 0 ? beliefs[0].probabilities.length : 0;
    this.maxRange = maxRange;
    this.near = [];
    for (let range = 1; range <= maxRange; range++) {
      this.near.push(beliefs.map(({ probabilities }) => window(probabilities, range)));
    }
    this.cumChance = beliefs.map(({ marginChances }) => running(marginChances, () => 1));
    this.cumMargin = beliefs.map(({ margins, marginChances }) => running(marginChances, (i) => margins[i]));
  }

  /**
   * Prices call constants: each belief calls the number that maximises its
   * expected prize (ties to the lowest), exactly as the solver's optimal
   * strategy does. `within` is the miss the targets count as close, whatever
   * the near band.
   */
  price(call: CallConstants, within = 4): CallPrice {
    const prizes = this.prizes(call.callExact, call.callNear, call.callNearRange, within);
    return { ...prizes, ...this.atFee(prizes, call.callFee) };
  }

  /** The best call's prize for each belief, and how often it is exact and close. The fee plays no part. */
  prizes(callExact: number, callNear: number, callNearRange: number, within = 4): Prizes {
    if (callNearRange < 1 || callNearRange > this.maxRange) throw new RangeError("near band out of the book's range");
    const nearTable = this.near[callNearRange - 1];
    const size = this.numbers;
    const best = new Float64Array(this.beliefs.length);
    let prize = 0;
    let exact = 0;
    let close = 0;
    this.beliefs.forEach(({ chance, probabilities: p }, i) => {
      const near = nearTable[i];
      let bestCall = 0;
      let bestPrize = -Infinity;
      for (let c = 0; c < size; c++) {
        const value = callExact * p[c] + callNear * near[c];
        if (value > bestPrize + 1e-12) {
          bestPrize = value;
          bestCall = c;
        }
      }
      best[i] = bestPrize;
      prize += chance * bestPrize;
      exact += chance * p[bestCall];
      const from = Math.max(0, bestCall - within);
      const to = Math.min(size - 1, bestCall + within);
      for (let n = from; n <= to; n++) close += chance * p[n];
    });
    return { best, prize, exact, close };
  }

  /** The call's value and the walk-away gain once a fee is charged. */
  atFee(prizes: Prizes, fee: number): { value: number; walkGain: number } {
    let walkGain = 0;
    this.beliefs.forEach(({ margins }, i) => {
      // Walking away saves the call's loss, less what the chosen choice was worth above a PASS.
      const loss = fee - prizes.best[i];
      if (loss <= 0) return;
      const k = countBelow(margins, loss);
      walkGain += loss * this.cumChance[i][k] - this.cumMargin[i][k];
    });
    let reached = 0;
    for (const { chance } of this.beliefs) reached += chance;
    return { value: prizes.prize - fee * reached, walkGain };
  }
}

/** The best call's prize per belief, before the fee. */
export interface Prizes {
  readonly best: Float64Array;
  /** Expected prize, and the chance the best call is exact and close. */
  readonly prize: number;
  readonly exact: number;
  readonly close: number;
}

/** Running sums: out[k] is the sum over i < k of weights[i] * factor(i). */
function running(weights: Float64Array, factor: (i: number) => number): Float64Array {
  const out = new Float64Array(weights.length + 1);
  for (let i = 0; i < weights.length; i++) out[i + 1] = out[i] + weights[i] * factor(i);
  return out;
}

/** How many of the ascending values are below `x`. */
function countBelow(values: Float64Array, x: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** For each call, the chance of a miss of 1 to `range`. */
function window(p: Float64Array, range: number): Float64Array {
  const size = p.length;
  const near = new Float64Array(size);
  for (let c = 0; c < size; c++) {
    let total = 0;
    for (let n = Math.max(0, c - range); n <= Math.min(size - 1, c + range); n++) if (n !== c) total += p[n];
    near[c] = total;
  }
  return near;
}

/** The expected chips of a blind call, the same number every night, when the number is uniform. */
export function blindCallValue(call: CallConstants, blind: number, numbers: number): number {
  let total = 0;
  for (let own = 0; own < numbers; own++) {
    const miss = Math.abs(blind - own);
    total += miss === 0 ? call.callExact : miss <= call.callNearRange ? call.callNear : 0;
  }
  return total / numbers - call.callFee;
}
