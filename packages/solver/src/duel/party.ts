/**
 * Party tables (3 or 4 seats, points): are always stay or always pass
 * dominant against threshold players?
 *
 * Seats 1.. play history-free thresholds: stay in lap k iff the highest number
 * they see is at or below T[k] (the practice bot's rule). Seat 0 plays a fixed
 * sequence of choices for each highest number it sees, so its value is a sum
 * of the values of 2^laps sequences, one per highest number seen; that covers
 * always stay, always pass and every threshold rule. Every seat calls the
 * lower middle of the own numbers consistent with what the others did in the
 * laps before the last, read as threshold players; when nothing is consistent
 * (someone did what a threshold player could not), the blind call.
 *
 * Exact: every tuple of numbers. The other seats are interchangeable, so the
 * solver lists their numbers as sorted tuples with multiplicities.
 */

import { blindCall, type DuelConstants } from "./rules.ts";

export interface PartyRow {
  readonly name: string;
  /** Seat 0's expected points per table against the threshold players. */
  readonly value: number;
}

export interface PartyCheck {
  readonly seats: number;
  /** The other seats' thresholds. */
  readonly others: readonly number[];
  readonly rows: PartyRow[];
  /** The best history-free thresholds for seat 0 against them. */
  readonly best: { atOrBelow: number[]; value: number };
}

/** Seat 0's points for every highest-number-seen and sequence: [maxSeen * 2^laps + sequence]. */
export function sequenceValues(c: DuelConstants, seats: number, thresholds: readonly number[]): Float64Array {
  const n = c.numberCount;
  const laps = c.lapCount;
  const sequences = 2 ** laps;
  const prefixes = 2 ** (laps - 1);
  const table = new Float64Array(n * sequences);
  const others = seats - 1;
  const fallback = blindCall(c);
  const numbers = new Array<number>(seats).fill(0);
  // Seats 1.. do not react to anything, so their choices depend on the numbers only.
  const stays: boolean[][] = Array.from({ length: laps }, () => new Array<boolean>(seats).fill(false));
  // Calls depend on seat 0's choices before the last lap: one row per prefix of its sequence.
  const calls: number[][] = Array.from({ length: prefixes }, () => new Array<number>(seats).fill(0));
  const owed = new Array<number>(seats).fill(0);
  let total = 1;
  for (let i = 0; i < seats; i++) total *= n;
  const factorial = (k: number): number => (k <= 1 ? 1 : k * factorial(k - 1));

  /** The highest number seat i sees, other than seat j's (-1 if none). */
  const maxExcept = (i: number, j: number) => {
    let m = -1;
    for (let s = 0; s < seats; s++) if (s !== i && s !== j && numbers[s] > m) m = numbers[s];
    return m;
  };

  /** Seat i's call when seat 0 played `prefix` before the last lap. */
  const callOf = (i: number, prefix: number) => {
    let lo = 0;
    let hi = n - 1;
    for (let j = 0; j < seats; j++) {
      if (j === i) continue;
      const rest = maxExcept(i, j);
      for (let lap = 0; lap < laps - 1; lap++) {
        const stayed = j === 0 ? ((prefix >> lap) & 1) === 1 : stays[lap][j];
        if (rest > thresholds[lap]) {
          if (stayed) return fallback;
        } else if (stayed) hi = Math.min(hi, thresholds[lap]);
        else lo = Math.max(lo, thresholds[lap] + 1);
      }
    }
    return lo <= hi ? Math.floor((lo + hi) / 2) : fallback;
  };

  const settle = (sequence: number) => {
    owed.fill(0);
    let carry = 0;
    for (let lap = 0; lap < laps; lap++) {
      stays[lap][0] = ((sequence >> lap) & 1) === 1;
      let pot = carry + seats * c.ante[lap];
      let best = -1;
      for (let s = 0; s < seats; s++) {
        owed[s] -= c.ante[lap];
        if (stays[lap][s]) {
          owed[s] -= c.stay[lap];
          pot += c.stay[lap];
          if (numbers[s] > best) best = numbers[s];
        }
      }
      if (best < 0) {
        carry = pot;
        continue;
      }
      let winners = 0;
      for (let s = 0; s < seats; s++) if (stays[lap][s] && numbers[s] === best) winners++;
      for (let s = 0; s < seats; s++) if (stays[lap][s] && numbers[s] === best) owed[s] += pot / winners;
      carry = 0;
    }
    const call = calls[sequence % prefixes];
    const pot = carry + seats * c.callAnte;
    let bestDistance = Infinity;
    for (let s = 0; s < seats; s++) {
      owed[s] -= c.callAnte;
      bestDistance = Math.min(bestDistance, Math.abs(call[s] - numbers[s]));
    }
    let winners = 0;
    for (let s = 0; s < seats; s++) if (Math.abs(call[s] - numbers[s]) === bestDistance) winners++;
    if (Math.abs(call[0] - numbers[0]) === bestDistance) owed[0] += pot / winners;
    return owed[0];
  };

  const counts = new Array<number>(n).fill(0);
  const fill = (index: number, from: number) => {
    if (index === seats) {
      let multiplicity = factorial(others);
      for (const k of counts) multiplicity /= factorial(k);
      const weight = multiplicity / total;
      let maxSeen = -1;
      for (let s = 1; s < seats; s++) maxSeen = Math.max(maxSeen, numbers[s]);
      for (let own = 0; own < n; own++) {
        numbers[0] = own;
        for (let lap = 0; lap < laps; lap++) {
          for (let j = 1; j < seats; j++) {
            let seen = -1;
            for (let s = 0; s < seats; s++) if (s !== j && numbers[s] > seen) seen = numbers[s];
            stays[lap][j] = seen <= thresholds[lap];
          }
        }
        const own0 = callOf(0, 0);
        for (let prefix = 0; prefix < prefixes; prefix++) {
          calls[prefix][0] = own0;
          for (let i = 1; i < seats; i++) calls[prefix][i] = callOf(i, prefix);
        }
        for (let sequence = 0; sequence < sequences; sequence++) {
          table[maxSeen * sequences + sequence] += weight * settle(sequence);
        }
      }
      return;
    }
    for (let v = from; v < n; v++) {
      numbers[index] = v;
      counts[v]++;
      fill(index + 1, v);
      counts[v]--;
    }
  };
  fill(1, 0);
  return table;
}

/** The value of history-free thresholds for seat 0, from the sequence table. */
export function thresholdValue(c: DuelConstants, table: Float64Array, atOrBelow: readonly number[]): number {
  const sequences = 2 ** c.lapCount;
  let value = 0;
  for (let maxSeen = 0; maxSeen < c.numberCount; maxSeen++) {
    let sequence = 0;
    for (let lap = 0; lap < c.lapCount; lap++) if (maxSeen <= atOrBelow[lap]) sequence |= 1 << lap;
    value += table[maxSeen * sequences + sequence];
  }
  return value;
}

/** The best history-free thresholds for seat 0, by trying every set. */
export function bestThresholds(c: DuelConstants, table: Float64Array): { atOrBelow: number[]; value: number } {
  let best = { atOrBelow: [] as number[], value: -Infinity };
  const t = new Array<number>(c.lapCount).fill(-1);
  const tryAll = (lap: number): void => {
    if (lap === c.lapCount) {
      const value = thresholdValue(c, table, t);
      if (value > best.value + 1e-12) best = { atOrBelow: t.slice(), value };
      return;
    }
    for (let x = -1; x < c.numberCount; x++) {
      t[lap] = x;
      tryAll(lap + 1);
    }
  };
  tryAll(0);
  return best;
}

/** Seat 0's options against `seats - 1` threshold players. */
export function partyCheck(c: DuelConstants, seats: number, others: readonly number[]): PartyCheck {
  const table = sequenceValues(c, seats, others);
  const n = c.numberCount;
  const rows: PartyRow[] = [
    { name: "always stay", value: thresholdValue(c, table, new Array(c.lapCount).fill(n - 1)) },
    { name: "always pass", value: thresholdValue(c, table, new Array(c.lapCount).fill(-1)) },
    { name: `the same thresholds (${others.join(", ")})`, value: thresholdValue(c, table, others) },
  ];
  return { seats, others, rows, best: bestThresholds(c, table) };
}
