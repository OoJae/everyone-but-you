/**
 * Shared test helpers: a second, independent statement of one room, a rule
 * set with values that cannot collide, and a seeded random source.
 */

import type { Deal, NightRules } from "../src/index.ts";

/**
 * A rule set whose every constant differs from every other, so a test that
 * passes with it cannot have read the wrong constant by luck.
 */
export const ODD_RULES: NightRules = {
  ante: [3, 5, 7],
  stay: [11, 13, 17],
  nerve: [
    { A: 10, B: 30 },
    { A: 20, B: 40 },
    { A: 30, B: 50 },
  ],
  coinCount: 4,
  callFee: 3,
  callExact: 19,
  callNear: 5,
  callNearRange: 2,
};

/** Builds a deal. */
export function deal(ghostA: number, ghostB: number, coinA: number, coinB: number): Deal {
  return { ghostA, ghostB, coinA, coinB };
}

/**
 * One room exactly as docs/ARCHITECTURE.md writes it in encrypted operations,
 * transcribed line by line. The tests compare the rules engine against it.
 */
export function roomByFormula(
  room: number,
  own: number,
  d: Deal,
  stay: boolean,
  carry: number,
  rules: NightRules,
): { delta: number; carry: number; result: number; boltA: boolean; boltB: boolean } {
  const ante = rules.ante[room];
  const stayCost = rules.stay[room];
  const nerve = rules.nerve[room];
  const boltA = Math.max(own, d.ghostB) >= nerve.A && d.coinA !== 0;
  const boltB = Math.max(own, d.ghostA) >= nerve.B && d.coinB !== 0;
  const holdA = !boltA;
  const holdB = !boltB;
  const lost = (holdA && d.ghostA > own) || (holdB && d.ghostB > own);
  const won = (boltA || own > d.ghostA) && (boltB || own > d.ghostB);
  const tied = !won && !lost;
  const gain = carry + 2 * ante + (holdA ? stayCost : 0) + (holdB ? stayCost : 0);
  let owed = 0;
  owed += stay && won ? gain : 0;
  owed -= stay ? (lost ? ante + stayCost : 0) : ante;
  const carryAfter = stay ? (tied ? carry : 0) : boltA && boltB ? carry + 3 * ante : 0;
  const result = stay ? (won ? 3 : tied ? 2 : 1) : 0;
  return { delta: owed, carry: carryAfter, result, boltA, boltB };
}

/** The contract's result codes. */
export const RESULT_CODE = { passed: 0, lost: 1, tied: 2, won: 3 } as const;

/** A small seeded generator (mulberry32), so failures can be replayed. */
export function seeded(seed: number): (range: number) => number {
  let state = seed >>> 0;
  return (range: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const unit = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(unit * range);
  };
}
