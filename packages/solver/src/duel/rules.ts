/**
 * The Duel's rules as the solver models them, written from docs/DUEL.md
 * ("Settlement, exactly"). Nothing here is imported from packages/rules, so
 * the solver is an independent check on the engine rather than a copy of it.
 *
 * Two seats, A and B. A sees B's number b and never its own a; B sees a. The
 * solver values everything from A's side: A's chips at the end of a match,
 * owed - ESCROW. The game is zero-sum, so B's chips are the negative.
 *
 * Splits: DUEL.md gives the odd chip of a split pot to the lowest-numbered
 * seat. The solver splits pots exactly in half instead. That is the exact
 * expectation for a player who is seat 0 or seat 1 with equal chance, which
 * keeps the game symmetric; the tests check it against the integer rule.
 */

export interface DuelConstants {
  /** Numbers are raw 0 .. numberCount - 1. */
  readonly numberCount: number;
  readonly lapCount: number;
  /** Per lap: paid by every seat when the lap opens. */
  readonly ante: readonly number[];
  /** Per lap: paid by a seat that stays. */
  readonly stay: readonly number[];
  /** Paid once, into the pot of the open lap. */
  readonly glanceCost: number;
  /** The glance tells a seat whether its raw number is >= this. */
  readonly glanceLine: number;
  /** Paid by every seat into the call pot after the last lap. */
  readonly callAnte: number;
}

/** The v1 constants of docs/DUEL.md. */
export const V1: DuelConstants = {
  numberCount: 64,
  lapCount: 3,
  ante: [1, 2, 4],
  stay: [1, 2, 4],
  glanceCost: 1,
  glanceLine: 32,
  callAnte: 1,
};

const sum = (xs: readonly number[]) => xs.reduce((total, x) => total + x, 0);

/** The most a seat can put in: sum(ANTE) + sum(STAY) + GLANCE_COST + CALL_ANTE. */
export function escrowOf(c: DuelConstants): number {
  return sum(c.ante) + sum(c.stay) + c.glanceCost + c.callAnte;
}

/** The call of a seat with no idea: the lower middle, raw 31 with 64 numbers (the bot's call). */
export function blindCall(c: DuelConstants): number {
  return Math.floor((c.numberCount - 1) / 2);
}

/**
 * Everything about a match that does not depend on the two numbers, from A's
 * side. A's chips are then
 *
 *   fixed + showdown * beats(a, b) + callPot * callShare(|callA - a|, |callB - b|)
 *
 * where beats is 1, 1/2 or 0 and callShare is 1, 1/2 or 0. Both stayed laps
 * are settled by the same comparison (the numbers never change), so their pots
 * add up into one `showdown`.
 */
export interface PathSummary {
  /** A's chips that do not depend on the numbers: stakes paid, and pots A took because B passed. */
  readonly fixed: number;
  /** The pots of the laps both seats stayed in. */
  readonly showdown: number;
  /** The call pot: the carry out of the last lap plus both call antes. */
  readonly callPot: number;
}

/**
 * Summarises a match from both seats' STAY bits per lap and the lap each seat
 * glanced in (null if it never did). A glance is bought while its lap is open,
 * so its chip is in that lap's pot.
 */
export function summarizePath(
  c: DuelConstants,
  staysA: readonly boolean[],
  staysB: readonly boolean[],
  glanceA: number | null,
  glanceB: number | null,
): PathSummary {
  let fixed = 0;
  let showdown = 0;
  let carry = 0;
  for (let lap = 0; lap < c.lapCount; lap++) {
    let pot = carry + 2 * c.ante[lap];
    fixed -= c.ante[lap];
    if (glanceA === lap) {
      pot += c.glanceCost;
      fixed -= c.glanceCost;
    }
    if (glanceB === lap) pot += c.glanceCost;
    if (staysA[lap]) {
      pot += c.stay[lap];
      fixed -= c.stay[lap];
    }
    if (staysB[lap]) pot += c.stay[lap];
    if (staysA[lap] && staysB[lap]) showdown += pot;
    else if (staysA[lap]) fixed += pot;
    carry = staysA[lap] || staysB[lap] ? 0 : pot;
  }
  fixed -= c.callAnte;
  return { fixed, showdown, callPot: carry + 2 * c.callAnte };
}

/** A's share of a pot both seats stayed for: 1 if a is higher, 1/2 on a tie, 0 if lower. */
export function beats(a: number, b: number): number {
  return a > b ? 1 : a === b ? 0.5 : 0;
}

/** A's share of the call pot from the two distances: the lower distance wins, a tie splits. */
export function callShare(distanceA: number, distanceB: number): number {
  return distanceA < distanceB ? 1 : distanceA === distanceB ? 0.5 : 0;
}

/** A's chips for one match. */
export function matchChips(summary: PathSummary, a: number, b: number, callA: number, callB: number): number {
  return (
    summary.fixed + summary.showdown * beats(a, b) + summary.callPot * callShare(Math.abs(callA - a), Math.abs(callB - b))
  );
}

/**
 * The constants this package recommends (DUEL-RESULTS.md): the v1 structure
 * misses five of the seven targets; this set meets all of them.
 */
export const RECOMMENDED: DuelConstants = {
  numberCount: 64,
  lapCount: 3,
  ante: [1, 1, 5],
  stay: [2, 2, 8],
  glanceCost: 4,
  glanceLine: 32,
  callAnte: 1,
};
