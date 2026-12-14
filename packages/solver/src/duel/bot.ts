/**
 * The practice bot: per lap, stay iff the number it sees is at or below a
 * threshold, whatever happened before, and always the blind call (raw 31).
 * That is `botPlay` in packages/rules/src/duel.ts. The solver picks the
 * thresholds that do best against the equilibrium.
 */

import { evaluatePerSeen } from "./evaluate.ts";
import { constantCalls, makePolicy, thresholdRule, type Policy } from "./policy.ts";
import { blindCall, type DuelConstants } from "./rules.ts";

export interface BotChoice {
  /** Per lap: stay iff the number seen is at or below this (raw); -1 never stays. */
  readonly atOrBelow: number[];
  /** The bot's expected chips per match against the opponent it was fitted to. */
  readonly value: number;
}

/** The bot as a policy. */
export function botPolicy(c: DuelConstants, atOrBelow: readonly number[], name = "bot"): Policy {
  return makePolicy(c, name, thresholdRule(atOrBelow), constantCalls(c, blindCall(c)));
}

/**
 * The best history-free thresholds against `opponent`, exactly. A history-free
 * seat that sees b plays the same lap-by-lap choices whatever happens, so its
 * value is a sum over b of the value of one of 2^laps fixed sequences. The
 * solver values every sequence for every b once and then tries every set of
 * thresholds.
 */
export function bestBot(c: DuelConstants, opponent: Policy): BotChoice {
  const n = c.numberCount;
  const laps = c.lapCount;
  const calls = constantCalls(c, blindCall(c));
  const bySequence: Float64Array[] = [];
  for (let sequence = 0; sequence < 2 ** laps; sequence++) {
    const fixed = makePolicy(c, "sequence", (lap) => (sequence >> lap) & 1, calls);
    bySequence.push(evaluatePerSeen(c, fixed, opponent));
  }
  let best: BotChoice = { atOrBelow: [], value: -Infinity };
  const thresholds = new Array<number>(laps).fill(-1);
  const tryAll = (lap: number): void => {
    if (lap === laps) {
      let value = 0;
      for (let b = 0; b < n; b++) {
        let sequence = 0;
        for (let k = 0; k < laps; k++) if (b <= thresholds[k]) sequence |= 1 << k;
        value += bySequence[sequence][b];
      }
      if (value > best.value + 1e-12) best = { atOrBelow: thresholds.slice(), value };
      return;
    }
    for (let t = -1; t < n; t++) {
      thresholds[lap] = t;
      tryAll(lap + 1);
    }
  };
  tryAll(0);
  return best;
}
