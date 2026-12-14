/**
 * The Duel and the party table (docs/DUEL.md): hand-worked tables, the split,
 * payouts, the glance, what a seat knows of its own number, the practice bot,
 * properties over seeded random tables, and every range check.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DUEL,
  DUEL_BOT,
  botPlay,
  drawDuel,
  glanceBit,
  ownCandidates,
  payouts,
  settleDuel,
  split,
  type DuelPlay,
  type DuelRules,
  type DuelSettlement,
  type DuelTable,
} from "../src/duel.ts";

/**
 * A rule set whose every chip constant differs from every other, so a test
 * that passes with it cannot have read the wrong constant by luck. (The fixed
 * rules use the same values for ANTE and STAY.)
 */
const ODD_DUEL: DuelRules = {
  numberCount: 64,
  lapCount: 3,
  minSeats: 2,
  maxSeats: 4,
  ante: [3, 5, 7],
  stay: [11, 13, 17],
  glanceCost: 2,
  glanceLine: 20,
  callAnte: 19,
  escrow: 3 + 5 + 7 + 11 + 13 + 17 + 2 + 19, // 77
  lapSeconds: 1,
  fillSeconds: 2,
  missingCall: 200,
};

/**
 * The draft constants (antes and stays 1, 2, 4; glance 1; escrow 16). The
 * hand-worked tables below were worked out with these; they test the
 * formulas, which do not depend on the values. The fixed rules (DUEL) are
 * covered by every property test.
 */
const WORKED: DuelRules = {
  ...DUEL,
  ante: [1, 2, 4],
  stay: [1, 2, 4],
  glanceCost: 1,
  escrow: 16,
};

const RULE_SETS: readonly [string, DuelRules][] = [
  ["the fixed rules", DUEL],
  ["a rule set with distinct values", ODD_DUEL],
];

/** Random tables per rule set in each property test. */
const TABLES = 4000;

const S = (call = 0): DuelPlay => ({ stay: true, call });
const P = (call = 0): DuelPlay => ({ stay: false, call });

function table(
  numbers: readonly number[],
  plays: readonly (readonly (DuelPlay | null)[])[],
  glanceLap: readonly (number | null)[] = numbers.map(() => null),
): DuelTable {
  return { seats: numbers.length, numbers, plays, glanceLap };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function rejects(run: () => unknown, pattern: RegExp): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof RangeError, `expected a RangeError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  });
}

// ---------------------------------------------------------------------------
// A second, independent statement of "Settlement, exactly", line by line
// ---------------------------------------------------------------------------

function owedByFormula(t: DuelTable, r: DuelRules): number[] {
  const n = t.numbers;
  const owed = n.map(() => r.escrow);
  const splitInto = (pot: number, W: number[]): void => {
    const each = Math.floor(pot / W.length);
    for (const i of W) owed[i] += each;
    owed[Math.min(...W)] += pot - W.length * each;
  };
  let carry = 0;
  for (let k = 0; k < r.lapCount; k++) {
    let pot = carry;
    for (let i = 0; i < t.seats; i++) {
      if (t.glanceLap[i] === k) {
        owed[i] -= r.glanceCost;
        pot += r.glanceCost;
      }
    }
    for (let i = 0; i < t.seats; i++) {
      owed[i] -= r.ante[k];
      pot += r.ante[k];
    }
    const s = t.plays[k].map((play) => play !== null && play.stay);
    for (let i = 0; i < t.seats; i++) {
      if (s[i]) {
        owed[i] -= r.stay[k];
        pot += r.stay[k];
      }
    }
    let best: number | null = null;
    for (let i = 0; i < t.seats; i++) if (s[i] && (best === null || n[i] > best)) best = n[i];
    const W: number[] = [];
    for (let i = 0; i < t.seats; i++) if (s[i] && n[i] === best) W.push(i);
    if (W.length === 0) {
      carry = pot;
    } else {
      splitInto(pot, W);
      carry = 0;
    }
  }
  let pot = carry;
  for (let i = 0; i < t.seats; i++) {
    owed[i] -= r.callAnte;
    pot += r.callAnte;
  }
  const last = t.plays[r.lapCount - 1];
  const d = n.map((number, i) => {
    const play = last[i];
    return play !== null ? Math.abs(play.call - number) : r.missingCall;
  });
  const best = Math.min(...d);
  const W: number[] = [];
  for (let i = 0; i < t.seats; i++) if (d[i] === best) W.push(i);
  splitInto(pot, W);
  return owed;
}

// ---------------------------------------------------------------------------
// Seeded random tables
// ---------------------------------------------------------------------------

/** A tiny seeded generator (xorshift32), so a failing table can be replayed from its seed. */
function xorshift(seed: number): (range: number) => number {
  let state = Math.imul(seed, 0x9e3779b1) | 0 || 1;
  return (range: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return Math.floor(((state >>> 0) / 4294967296) * range);
  };
}

/**
 * A random well-formed table. Half the tables draw their numbers from a band
 * of four, so ties are common; half the calls land within two of the number,
 * so tied distances are common too. One play in five is missing.
 */
function randomTable(rand: (range: number) => number, r: DuelRules): DuelTable {
  const seats = r.minSeats + rand(r.maxSeats - r.minSeats + 1);
  const band = rand(2) === 0 ? 4 : r.numberCount;
  const base = rand(r.numberCount - band + 1);
  const numbers = Array.from({ length: seats }, () => base + rand(band));
  const callFor = (number: number): number =>
    rand(2) === 0 ? Math.min(r.numberCount - 1, Math.max(0, number + rand(5) - 2)) : rand(r.numberCount);
  const plays = Array.from({ length: r.lapCount }, () =>
    numbers.map((number): DuelPlay | null => {
      const roll = rand(5);
      return roll === 0 ? null : { stay: roll >= 3, call: callFor(number) };
    }),
  );
  const glanceLap = numbers.map(() => (rand(2) === 0 ? null : rand(r.lapCount)));
  return { seats, numbers, plays, glanceLap };
}

/** Runs `check` on TABLES seeded tables, naming the seed of any table that fails. */
function forEachTable(r: DuelRules, check: (t: DuelTable, rand: (range: number) => number) => void): void {
  for (let seed = 1; seed <= TABLES; seed++) {
    const rand = xorshift(seed);
    const t = randomTable(rand, r);
    try {
      check(t, rand);
    } catch (error) {
      throw new Error(`table from seed ${seed}: ${JSON.stringify(t)}\n${String(error)}`, { cause: error });
    }
  }
}

/** Chips seat `seat` puts into lap `lap`: a glance bought in it, the ante, and the stay if it stayed. */
function lapCost(t: DuelTable, lap: number, seat: number, r: DuelRules): number {
  const play = t.plays[lap][seat];
  const glance = t.glanceLap[seat] === lap ? r.glanceCost : 0;
  return glance + r.ante[lap] + (play !== null && play.stay ? r.stay[lap] : 0);
}

// ---------------------------------------------------------------------------
// The constants
// ---------------------------------------------------------------------------

describe("the Duel's constants", () => {
  it("are the values of the table in docs/DUEL.md", () => {
    assert.deepEqual(DUEL, {
      numberCount: 64,
      lapCount: 3,
      minSeats: 2,
      maxSeats: 4,
      ante: [1, 1, 5],
      stay: [2, 2, 8],
      glanceCost: 4,
      glanceLine: 32,
      callAnte: 1,
      escrow: 24,
      lapSeconds: 600,
      fillSeconds: 3600,
      missingCall: 255,
    });
  });

  it("ESCROW is the most a seat can put in: every ante, every stay, the glance and the call ante", () => {
    assert.equal(DUEL.ante.length, DUEL.lapCount);
    assert.equal(DUEL.stay.length, DUEL.lapCount);
    // 1 + 2 + 4 + 1 + 2 + 4 + 1 + 1 = 16
    assert.equal(DUEL.escrow, sum(DUEL.ante) + sum(DUEL.stay) + DUEL.glanceCost + DUEL.callAnte);
  });

  it("every amount fits in a euint8, and a missing call is worse than any call sent", () => {
    assert.equal(DUEL.maxSeats * DUEL.escrow, 96);
    assert.ok(DUEL.maxSeats * DUEL.escrow <= 255);
    assert.ok(DUEL.missingCall > DUEL.numberCount - 1);
    assert.ok(DUEL.missingCall <= 255);
  });

  it("the practice bot has one threshold per lap, each a raw number", () => {
    assert.equal(DUEL_BOT.stayAtOrBelow.length, DUEL.lapCount);
    for (const line of DUEL_BOT.stayAtOrBelow) assert.ok(Number.isInteger(line) && line >= 0 && line < DUEL.numberCount);
  });
});

// ---------------------------------------------------------------------------
// Hand-worked tables, fixed rules: ANTE 1,2,4  STAY 1,2,4  GLANCE 1  CALL_ANTE 1  ESCROW 16
// ---------------------------------------------------------------------------

describe("hand-worked tables", () => {
  const settle = (t: DuelTable): DuelSettlement => settleDuel(t, WORKED);

  it("one seat staying takes the pot outright, even with the lower number", () => {
    // Numbers 10 and 50.
    // Lap 0: seat 0 stays, seat 1 passes. pot = 1 + 1 (antes) + 1 (stay) = 3. Only seat 0 stayed: it takes 3.
    // Lap 1: seat 0 passes, seat 1 stays.  pot = 2 + 2 + 2 = 6. Seat 1 takes 6.
    // Lap 2: both pass.                    pot = 4 + 4 = 8. Nobody stayed: carry 8.
    // Call:  pot = 8 + 1 + 1 = 10. Distances |12 - 10| = 2 and |20 - 50| = 30. Seat 0 takes 10.
    // owed[0] = 16 - (1 + 1) - 2 - 4 - 1 + 3 + 10 = 20
    // owed[1] = 16 - 1 - (2 + 2) - 4 - 1 + 6      = 12      (20 + 12 = 32 = 2 * 16)
    const result = settle(table([10, 50], [[S(), P()], [P(), S()], [P(12), P(20)]]));
    assert.deepEqual(result.laps, [
      { lap: 0, pot: 3, stayed: [true, false], winners: [0], shares: [3, 0], carryOut: 0 },
      { lap: 1, pot: 6, stayed: [false, true], winners: [1], shares: [0, 6], carryOut: 0 },
      { lap: 2, pot: 8, stayed: [false, false], winners: [], shares: [0, 0], carryOut: 8 },
    ]);
    assert.deepEqual(result.call, { pot: 10, distances: [2, 30], winners: [0], shares: [10, 0] });
    assert.deepEqual(result.owed, [20, 12]);
  });

  it("when both stay, the higher number takes the pot", () => {
    // Numbers 40 and 20; both stay in every lap.
    // Lap 0: pot = 1 + 1 + 1 + 1 = 4.  40 > 20: seat 0 takes 4.
    // Lap 1: pot = 2 + 2 + 2 + 2 = 8.  Seat 0 takes 8.
    // Lap 2: pot = 4 + 4 + 4 + 4 = 16. Seat 0 takes 16.
    // Call:  pot = 0 + 1 + 1 = 2. Distances |41 - 40| = 1 and |25 - 20| = 5. Seat 0 takes 2.
    // owed[0] = 16 - 2 - 4 - 8 - 1 + 4 + 8 + 16 + 2 = 31
    // owed[1] = 16 - 2 - 4 - 8 - 1                  = 1       (31 + 1 = 32)
    const result = settle(table([40, 20], [[S(), S()], [S(), S()], [S(41), S(25)]]));
    assert.deepEqual(
      result.laps.map((lap) => [lap.pot, lap.winners, lap.shares]),
      [
        [4, [0], [4, 0]],
        [8, [0], [8, 0]],
        [16, [0], [16, 0]],
      ],
    );
    assert.deepEqual(result.call, { pot: 2, distances: [1, 5], winners: [0], shares: [2, 0] });
    assert.deepEqual(result.owed, [31, 1]);
  });

  it("a tie splits the pot, and an odd chip goes to the lower seat", () => {
    // Numbers 30 and 30; seat 1 glances in lap 0.
    // Lap 0: both stay. pot = 1 (glance) + 1 + 1 + 1 + 1 = 5. Tie at 30: floor(5 / 2) = 2 each,
    //        remainder 5 - 4 = 1 to seat 0. Shares 3 and 2.
    // Lap 1: both pass. pot = 2 + 2 = 4, carry 4.
    // Lap 2: both pass. pot = 4 + 4 + 4 = 12, carry 12.
    // Call:  pot = 12 + 1 + 1 = 14. Distances |31 - 30| = 1 and |30 - 30| = 0. Seat 1 takes 14.
    // owed[0] = 16 - (1 + 1) - 2 - 4 - 1 + 3            = 10
    // owed[1] = 16 - (1 + 1 + 1) - 2 - 4 - 1 + 2 + 14   = 22      (10 + 22 = 32)
    const result = settle(table([30, 30], [[S(), S()], [P(), P()], [P(31), P(30)]], [null, 0]));
    assert.deepEqual(result.laps[0], {
      lap: 0,
      pot: 5,
      stayed: [true, true],
      winners: [0, 1],
      shares: [3, 2],
      carryOut: 0,
    });
    assert.deepEqual(
      result.laps.map((lap) => lap.carryOut),
      [0, 4, 12],
    );
    assert.deepEqual(result.call, { pot: 14, distances: [1, 0], winners: [1], shares: [0, 14] });
    assert.deepEqual(result.owed, [10, 22]);
  });

  it("a tied call splits the call pot, and an odd chip goes to the lower seat", () => {
    // Numbers 10 and 20; both pass every lap; seat 1 glances in lap 0.
    // Lap 0: pot = 1 (glance) + 1 + 1 = 3, carry 3. Lap 1: pot = 3 + 2 + 2 = 7, carry 7.
    // Lap 2: pot = 7 + 4 + 4 = 15, carry 15.
    // Call:  pot = 15 + 1 + 1 = 17. Distances |12 - 10| = 2 and |18 - 20| = 2: a tie.
    //        floor(17 / 2) = 8 each, remainder 1 to seat 0. Shares 9 and 8.
    // owed[0] = 16 - 1 - 2 - 4 - 1 + 9     = 17
    // owed[1] = 16 - 1 - 1 - 2 - 4 - 1 + 8 = 15      (17 + 15 = 32)
    const result = settle(table([10, 20], [[P(), P()], [P(), P()], [P(12), P(18)]], [null, 0]));
    assert.deepEqual(result.call, { pot: 17, distances: [2, 2], winners: [0, 1], shares: [9, 8] });
    assert.deepEqual(result.owed, [17, 15]);
  });

  it("when everyone passes in all three laps, the whole carry goes to the call pot", () => {
    // Numbers 5 and 60; both pass every lap.
    // Lap 0: pot = 1 + 1 = 2, carry 2. Lap 1: pot = 2 + 2 + 2 = 6, carry 6.
    // Lap 2: pot = 6 + 4 + 4 = 14, carry 14.
    // Call:  pot = 14 + 1 + 1 = 16 (every chip put in). Distances |5 - 5| = 0 and |0 - 60| = 60. Seat 0 takes 16.
    // owed[0] = 16 - 1 - 2 - 4 - 1 + 16 = 24
    // owed[1] = 16 - 1 - 2 - 4 - 1      = 8       (24 + 8 = 32)
    const result = settle(table([5, 60], [[P(), P()], [P(), P()], [P(5), P(0)]]));
    assert.deepEqual(
      result.laps.map((lap) => [lap.pot, lap.winners, lap.carryOut]),
      [
        [2, [], 2],
        [6, [], 6],
        [14, [], 14],
      ],
    );
    assert.deepEqual(result.call, { pot: 16, distances: [0, 60], winners: [0], shares: [16, 0] });
    assert.deepEqual(result.owed, [24, 8]);
  });

  it("glance chips land in the pot of the lap that was open", () => {
    // Numbers 10 and 20; seat 0 glances in lap 1, seat 1 in lap 2.
    // Lap 0: seat 0 stays.  pot = 1 + 1 + 1 = 3. Seat 0 takes 3.
    // Lap 1: seat 1 stays.  pot = 1 (seat 0's glance) + 2 + 2 + 2 = 7. Seat 1 takes 7.
    // Lap 2: both pass.     pot = 1 (seat 1's glance) + 4 + 4 = 9, carry 9.
    // Call:  pot = 9 + 1 + 1 = 11. Distances 0 and |30 - 20| = 10. Seat 0 takes 11.
    // owed[0] = 16 - (1 + 1) - (1 + 2) - 4 - 1 + 3 + 11 = 20
    // owed[1] = 16 - 1 - (2 + 2) - (1 + 4) - 1 + 7      = 12      (20 + 12 = 32)
    const plays = [[S(), P()], [P(), S()], [P(10), P(30)]];
    const result = settle(table([10, 20], plays, [1, 2]));
    assert.deepEqual(
      result.laps.map((lap) => [lap.pot, lap.shares, lap.carryOut]),
      [
        [3, [3, 0], 0],
        [7, [0, 7], 0],
        [9, [0, 0], 9],
      ],
    );
    assert.equal(result.call.pot, 11);
    assert.deepEqual(result.owed, [20, 12]);

    // The same glance bought in lap 0 instead goes to seat 0, which takes lap 0:
    // Lap 0: pot = 1 + 1 + 1 + 1 = 4 (seat 0 takes 4). Lap 1: pot = 2 + 2 + 2 = 6 (seat 1 takes 6).
    // owed[0] = 16 - (1 + 1 + 1) - 2 - 4 - 1 + 4 + 11 = 21
    // owed[1] = 16 - 1 - (2 + 2) - (1 + 4) - 1 + 6    = 11      (21 + 11 = 32)
    const early = settle(table([10, 20], plays, [0, 2]));
    assert.deepEqual(
      early.laps.map((lap) => lap.pot),
      [4, 6, 9],
    );
    assert.deepEqual(early.owed, [21, 11]);
  });

  it("a missing play counts as a PASS, whatever the number", () => {
    // Numbers 10 and 50. Seat 1 never plays in laps 0 and 1; seat 0 skips lap 1.
    // Lap 0: seat 0 stays. pot = 1 + 1 + 1 = 3. Seat 1's 50 is higher but it did not stay: seat 0 takes 3.
    // Lap 1: nobody played. pot = 2 + 2 = 4, carry 4.  (Antes are paid whether a seat plays or not.)
    // Lap 2: both pass.     pot = 4 + 4 + 4 = 12, carry 12.
    // Call:  pot = 12 + 1 + 1 = 14. Distances 0 and |49 - 50| = 1. Seat 0 takes 14.
    // owed[0] = 16 - (1 + 1) - 2 - 4 - 1 + 3 + 14 = 24
    // owed[1] = 16 - 1 - 2 - 4 - 1                = 8       (24 + 8 = 32)
    const missing = table([10, 50], [[S(), null], [null, null], [P(10), P(49)]]);
    const result = settle(missing);
    assert.deepEqual(result.laps[0].stayed, [true, false]);
    assert.deepEqual(result.laps[0].winners, [0]);
    assert.deepEqual(result.owed, [24, 8]);
    assert.deepEqual(result, settle(table([10, 50], [[S(), P()], [P(), P()], [P(10), P(49)]])));
  });

  it("a missing call never beats a sent call, even the worst one", () => {
    // Numbers 20 and 0. Both pass laps 0 and 1; in lap 2 seat 0 does not play and seat 1 calls 63.
    // Pots 2, 6 and 14 all roll over. Call pot = 14 + 1 + 1 = 16.
    // Distances: seat 0 sent no call, MISSING_CALL = 255; seat 1 |63 - 0| = 63. Seat 1 takes 16.
    // owed[0] = 16 - 1 - 2 - 4 - 1      = 8
    // owed[1] = 16 - 1 - 2 - 4 - 1 + 16 = 24
    const result = settle(table([20, 0], [[P(), P()], [P(), P()], [null, P(63)]]));
    assert.deepEqual(result.call, { pot: 16, distances: [255, 63], winners: [1], shares: [0, 16] });
    assert.deepEqual(result.owed, [8, 24]);
    for (let number = 0; number < DUEL.numberCount; number++) {
      for (let call = 0; call < DUEL.numberCount; call++) assert.ok(Math.abs(call - number) < DUEL.missingCall);
    }
  });

  it("when nobody calls, everyone splits the call pot", () => {
    // Four seats, nobody plays at all; seat 2 glances in lap 1.
    // Lap 0: pot = 4 * 1 = 4, carry 4. Lap 1: pot = 4 + 1 (glance) + 4 * 2 = 13, carry 13.
    // Lap 2: pot = 13 + 4 * 4 = 29, carry 29.
    // Call:  pot = 29 + 4 * 1 = 33. Every distance is 255: all four tie.
    //        floor(33 / 4) = 8 each, remainder 33 - 32 = 1 to seat 0. Shares 9, 8, 8, 8.
    // Each seat paid 1 + 2 + 4 + 1 = 8; seat 2 paid 1 more for its glance.
    // owed = [16 - 8 + 9, 16 - 8 + 8, 16 - 9 + 8, 16 - 8 + 8] = [17, 16, 15, 16]   (sum 64 = 4 * 16)
    const nobody = [null, null, null, null];
    const result = settle(table([1, 2, 3, 4], [nobody, nobody, nobody], [null, null, 1, null]));
    assert.deepEqual(result.call, {
      pot: 33,
      distances: [255, 255, 255, 255],
      winners: [0, 1, 2, 3],
      shares: [9, 8, 8, 8],
    });
    assert.deepEqual(result.owed, [17, 16, 15, 16]);

    // Two seats that never play: pot 2 + 4 + 8 + 2 = 16 splits 8 and 8, and each paid 8. Nobody gains.
    assert.deepEqual(settle(table([0, 63], [[null, null], [null, null], [null, null]])).owed, [16, 16]);
  });

  it("a three-seat table: the highest stayer wins, and stayers tied at the top split", () => {
    // Numbers 12, 45, 45.
    // Lap 0: seats 0 and 1 stay. pot = 3 * 1 + 2 * 1 = 5. Best stayer 45 (seat 1): seat 1 takes 5.
    // Lap 1: all stay.          pot = 3 * 2 + 3 * 2 = 12. Seats 1 and 2 tie at 45: 6 each.
    // Lap 2: seat 0 stays.      pot = 3 * 4 + 4 = 16. Seat 0 takes 16.
    // Call:  pot = 0 + 3 * 1 = 3. Distances |12 - 12| = 0, |44 - 45| = 1, |50 - 45| = 5. Seat 0 takes 3.
    // owed[0] = 16 - (1 + 1) - (2 + 2) - (4 + 4) - 1 + 16 + 3 = 20
    // owed[1] = 16 - (1 + 1) - (2 + 2) - 4 - 1 + 5 + 6       = 16
    // owed[2] = 16 - 1 - (2 + 2) - 4 - 1 + 6                 = 12      (sum 48 = 3 * 16)
    const result = settle(
      table([12, 45, 45], [[S(), S(), P()], [S(), S(), S()], [S(12), P(44), P(50)]]),
    );
    assert.deepEqual(
      result.laps.map((lap) => [lap.pot, lap.winners, lap.shares]),
      [
        [5, [1], [0, 5, 0]],
        [12, [1, 2], [0, 6, 6]],
        [16, [0], [16, 0, 0]],
      ],
    );
    assert.deepEqual(result.call, { pot: 3, distances: [0, 1, 5], winners: [0], shares: [3, 0, 0] });
    assert.deepEqual(result.owed, [20, 16, 12]);
  });

  it("a four-seat table with three-way splits and remainders", () => {
    // Numbers 33, 33, 7, 33.
    // Lap 0: all stay. pot = 4 * 1 + 4 * 1 = 8. Seats 0, 1, 3 tie at 33: floor(8 / 3) = 2 each,
    //        remainder 8 - 6 = 2 to seat 0. Shares 4, 2, 0, 2.
    // Lap 1: all pass. pot = 4 * 2 = 8, carry 8. Lap 2: all pass. pot = 8 + 4 * 4 = 24, carry 24.
    // Call:  pot = 24 + 4 * 1 = 28. Distances |30 - 33| = 3, |36 - 33| = 3, |10 - 7| = 3, |40 - 33| = 7.
    //        Seats 0, 1, 2 tie: floor(28 / 3) = 9 each, remainder 1 to seat 0. Shares 10, 9, 9, 0.
    // Each seat paid 1 + 1 + 2 + 4 + 1 = 9.
    // owed = [16 - 9 + 4 + 10, 16 - 9 + 2 + 9, 16 - 9 + 0 + 9, 16 - 9 + 2 + 0] = [21, 18, 16, 9]   (sum 64)
    const result = settle(
      table([33, 33, 7, 33], [[S(), S(), S(), S()], [P(), P(), P(), P()], [P(30), P(36), P(10), P(40)]]),
    );
    assert.deepEqual(result.laps[0], {
      lap: 0,
      pot: 8,
      stayed: [true, true, true, true],
      winners: [0, 1, 3],
      shares: [4, 2, 0, 2],
      carryOut: 0,
    });
    assert.deepEqual(result.call, { pot: 28, distances: [3, 3, 3, 7], winners: [0, 1, 2], shares: [10, 9, 9, 0] });
    assert.deepEqual(result.owed, [21, 18, 16, 9]);
  });

  it("each hand-worked table agrees with the formulas transcribed independently", () => {
    const tables = [
      table([10, 50], [[S(), P()], [P(), S()], [P(12), P(20)]]),
      table([30, 30], [[S(), S()], [P(), P()], [P(31), P(30)]], [null, 0]),
      table([33, 33, 7, 33], [[S(), S(), S(), S()], [P(), P(), P(), P()], [P(30), P(36), P(10), P(40)]]),
    ];
    for (const t of tables) assert.deepEqual(settle(t).owed, owedByFormula(t, WORKED));
  });
});

// ---------------------------------------------------------------------------
// split
// ---------------------------------------------------------------------------

describe("split", () => {
  it("gives a lone winner the whole pot", () => {
    assert.deepEqual(split(7, [0], 2), [7, 0]);
    assert.deepEqual(split(7, [3], 4), [0, 0, 0, 7]);
  });

  it("gives each winner the floor and the remainder to the lowest-numbered winner, in any order", () => {
    // 7 / 2 = 3 rem 1: seat 0 gets 4.
    assert.deepEqual(split(7, [0, 1], 2), [4, 3]);
    assert.deepEqual(split(7, [1, 0], 2), [4, 3]);
    // 10 / 3 = 3 rem 1: seat 1, the lowest winner, gets 4.
    assert.deepEqual(split(10, [3, 1, 2], 4), [0, 4, 3, 3]);
    // 2 / 3 = 0 rem 2: seat 0 gets both chips.
    assert.deepEqual(split(2, [0, 1, 2], 3), [2, 0, 0]);
    assert.deepEqual(split(0, [0, 1], 2), [0, 0]);
  });

  it("pays out every chip, for every pot up to 64 and every set of winners at four seats", () => {
    for (let pot = 0; pot <= 64; pot++) {
      for (let mask = 1; mask < 16; mask++) {
        const winners = [0, 1, 2, 3].filter((seat) => (mask >> seat) & 1);
        const shares = split(pot, winners, 4);
        const floor = Math.floor(pot / winners.length);
        assert.equal(sum(shares), pot);
        shares.forEach((share, seat) => {
          if (!winners.includes(seat)) assert.equal(share, 0);
          else if (seat === winners[0]) assert.equal(share, pot - floor * (winners.length - 1));
          else assert.equal(share, floor);
        });
      }
    }
  });
});

// ---------------------------------------------------------------------------
// payouts
// ---------------------------------------------------------------------------

describe("payouts", () => {
  it("pays a two-seat table what is owed when both escrows moved", () => {
    assert.deepEqual(payouts([20, 12], [true, true]), [20, 12]);
    assert.deepEqual(payouts([32, 0], [true, true]), [32, 0]);
  });

  it("voids the result when an escrow did not move: each seat gets back exactly what it put in", () => {
    assert.deepEqual(payouts([20, 12], [true, false], WORKED), [16, 0]);
    assert.deepEqual(payouts([30, 18], [true, false]), [DUEL.escrow, 0]);
    assert.deepEqual(payouts([20, 12], [false, true], WORKED), [0, 16]);
    assert.deepEqual(payouts([20, 12], [false, false]), [0, 0]);
    assert.deepEqual(payouts([90, 64], [false, true], ODD_DUEL), [0, 77]);
  });

  it("pays nothing at a party table, whatever is owed or funded", () => {
    assert.deepEqual(payouts([20, 16, 12], [true, true, true]), [0, 0, 0]);
    assert.deepEqual(payouts([21, 18, 16, 9], []), [0, 0, 0, 0]);
    assert.deepEqual(payouts([64, 0, 0, 0], [false, false, false, false]), [0, 0, 0, 0]);
  });
});

// ---------------------------------------------------------------------------
// The deal, the glance and a seat's own candidates
// ---------------------------------------------------------------------------

describe("drawDuel", () => {
  it("draws one number from 64 per seat, in seat order", () => {
    for (let seats = DUEL.minSeats; seats <= DUEL.maxSeats; seats++) {
      const ranges: number[] = [];
      let next = 60;
      const numbers = drawDuel(seats, (range) => {
        ranges.push(range);
        return next++;
      });
      assert.deepEqual(ranges, new Array<number>(seats).fill(64));
      assert.deepEqual(numbers, [60, 61, 62, 63].slice(0, seats));
    }
  });

  it("is reproducible from a seeded source", () => {
    assert.deepEqual(drawDuel(4, xorshift(7)), drawDuel(4, xorshift(7)));
  });
});

describe("glanceBit", () => {
  it("is true from the glance line up (raw 32, shown 33 or higher)", () => {
    assert.equal(glanceBit(0), false);
    assert.equal(glanceBit(31), false);
    assert.equal(glanceBit(32), true);
    assert.equal(glanceBit(63), true);
    assert.equal(glanceBit(19, ODD_DUEL), false);
    assert.equal(glanceBit(20, ODD_DUEL), true);
  });
});

describe("ownCandidates", () => {
  const indices = (mask: readonly boolean[]): number[] => mask.flatMap((open, number) => (open ? [number] : []));

  it("with no glance and no Show, every number is possible", () => {
    const mask = ownCandidates(null, null);
    assert.equal(mask.length, 64);
    assert.ok(mask.every((open) => open));
  });

  it("a glance keeps the half it names", () => {
    assert.deepEqual(indices(ownCandidates(true, null)), Array.from({ length: 32 }, (_, i) => 32 + i));
    assert.deepEqual(indices(ownCandidates(false, null)), Array.from({ length: 32 }, (_, i) => i));
    assert.deepEqual(indices(ownCandidates(false, null, ODD_DUEL)), Array.from({ length: 20 }, (_, i) => i));
  });

  it("a shown number is the number, and wins over the glance", () => {
    assert.deepEqual(indices(ownCandidates(null, 5)), [5]);
    assert.deepEqual(indices(ownCandidates(false, 5)), [5]);
    assert.deepEqual(indices(ownCandidates(true, 5)), [5]);
    assert.deepEqual(indices(ownCandidates(true, 63)), [63]);
  });

  it("agrees with glanceBit for every number", () => {
    for (let number = 0; number < 64; number++) {
      assert.equal(ownCandidates(glanceBit(number), null)[number], true);
      assert.equal(ownCandidates(!glanceBit(number), null)[number], false);
    }
  });
});

// ---------------------------------------------------------------------------
// The practice bot
// ---------------------------------------------------------------------------

describe("botPlay", () => {
  it("stays iff the highest number it sees is at or below the lap's line", () => {
    DUEL_BOT.stayAtOrBelow.forEach((line, lap) => {
      assert.equal(botPlay(lap, [line]).stay, true);
      assert.equal(botPlay(lap, [line + 1]).stay, false);
      assert.equal(botPlay(lap, [0, line, 3]).stay, true);
      assert.equal(botPlay(lap, [0, line + 1, 3]).stay, false);
    });
    // The solver's lines (packages/solver/DUEL-RESULTS.md) are 58, 61 and 34.
    assert.equal(botPlay(0, [58]).stay, true);
    assert.equal(botPlay(1, [62]).stay, false);
    assert.equal(botPlay(2, [34, 5]).stay, true);
  });

  it("calls the median guess, 31, in every lap", () => {
    for (let lap = 0; lap < DUEL.lapCount; lap++) {
      assert.equal(botPlay(lap, [0]).call, 31);
      assert.equal(botPlay(lap, [63, 63, 63]).call, 31);
    }
  });
});

// ---------------------------------------------------------------------------
// Properties over seeded random tables
// ---------------------------------------------------------------------------

describe("properties of settlement", () => {
  for (const [label, r] of RULE_SETS) {
    describe(label, () => {
      it(`every chip put in comes back out, and 0 <= owed <= seats * escrow (${TABLES} tables)`, () => {
        forEachTable(r, (t) => {
          const { owed } = settleDuel(t, r);
          assert.equal(owed.length, t.seats);
          assert.equal(sum(owed), t.seats * r.escrow);
          for (const amount of owed) assert.ok(Number.isInteger(amount) && amount >= 0 && amount <= t.seats * r.escrow);
        });
      });

      it("agrees with the formulas of docs/DUEL.md transcribed independently", () => {
        forEachTable(r, (t) => assert.deepEqual(settleDuel(t, r).owed, owedByFormula(t, r)));
      });

      it("the books balance lap by lap: pots, carries, shares and owed", () => {
        forEachTable(r, (t) => {
          const result = settleDuel(t, r);
          let carry = 0;
          const paidIn = new Array<number>(t.seats).fill(0);
          const paidOut = new Array<number>(t.seats).fill(0);
          result.laps.forEach((lap, k) => {
            const costs = t.numbers.map((_, seat) => lapCost(t, k, seat, r));
            assert.equal(lap.pot, carry + sum(costs));
            assert.equal(sum(lap.shares) + lap.carryOut, lap.pot);
            assert.equal(lap.carryOut, lap.winners.length === 0 ? lap.pot : 0);
            if (lap.winners.length > 0) {
              const best = Math.max(...t.numbers.filter((_, seat) => lap.stayed[seat]));
              assert.ok(lap.winners.every((seat) => lap.stayed[seat] && t.numbers[seat] === best));
            } else {
              assert.ok(lap.stayed.every((stayed) => !stayed));
            }
            costs.forEach((cost, seat) => {
              paidIn[seat] += cost;
              paidOut[seat] += lap.shares[seat];
            });
            carry = lap.carryOut;
          });
          assert.equal(result.call.pot, carry + t.seats * r.callAnte);
          assert.equal(sum(result.call.shares), result.call.pot);
          assert.ok(result.call.winners.length > 0);
          result.owed.forEach((amount, seat) => {
            const total = paidIn[seat] + r.callAnte;
            assert.ok(total <= r.escrow, "a seat never puts in more than its escrow");
            assert.equal(amount, r.escrow - total + paidOut[seat] + result.call.shares[seat]);
          });
        });
      });

      it("is deterministic and leaves its input alone", () => {
        forEachTable(r, (t) => {
          const copy = structuredClone(t);
          const first = settleDuel(t, r);
          assert.deepEqual(settleDuel(copy, r), first);
          assert.deepEqual(settleDuel(t, r), first);
          assert.deepEqual(t, copy);
        });
      });

      it("a missing play in lap 0 or 1 settles exactly like a PASS", () => {
        forEachTable(r, (t) => {
          const plays = t.plays.map((lap, k) =>
            k === r.lapCount - 1 ? lap : lap.map((play) => play ?? { stay: false, call: 0 }),
          );
          assert.deepEqual(settleDuel({ ...t, plays }, r), settleDuel(t, r));
        });
      });

      it("a seat that sent no call never wins the call pot while any seat sent one", () => {
        forEachTable(r, (t) => {
          const last = t.plays[r.lapCount - 1];
          if (last.every((play) => play === null)) return;
          const { call } = settleDuel(t, r);
          for (const seat of call.winners) assert.notEqual(last[seat], null);
        });
      });

      it("a seat that switches a PASS to a STAY changes only what the formulas say", () => {
        const cases = { alone: 0, lower: 0, tied: 0, higher: 0 };
        forEachTable(r, (t, rand) => {
          const passes: [number, number][] = [];
          t.plays.forEach((lap, k) =>
            lap.forEach((play, seat) => {
              if (play !== null && !play.stay) passes.push([k, seat]);
            }),
          );
          if (passes.length === 0) return;
          const [k, i] = passes[rand(passes.length)];
          const plays = t.plays.map((lap, l) =>
            lap.map((play, seat) => (l === k && seat === i && play !== null ? { stay: true, call: play.call } : play)),
          );
          const before = settleDuel(t, r);
          const after = settleDuel({ ...t, plays }, r);
          checkSwitch(t, r, k, i, before, after, cases);
        });
        // Every branch of the rule was exercised.
        for (const [name, count] of Object.entries(cases)) assert.ok(count > 50, `${name}: only ${count} cases`);
      });
    });
  }
});

/**
 * What switching seat i's PASS in lap k to a STAY must do, and nothing else:
 * earlier laps are untouched; lap k's pot grows by STAY[k] and its winners
 * follow the highest-stayer rule; later laps keep their stayers and winners
 * and their pots move only by the change in carry; seat i pays one more stay,
 * and every seat's amount moves only by its change in shares.
 */
function checkSwitch(
  t: DuelTable,
  r: DuelRules,
  k: number,
  i: number,
  before: DuelSettlement,
  after: DuelSettlement,
  cases: Record<"alone" | "lower" | "tied" | "higher", number>,
): void {
  for (let l = 0; l < k; l++) assert.deepEqual(after.laps[l], before.laps[l]);

  const was = before.laps[k];
  const now = after.laps[k];
  assert.equal(now.pot, was.pot + r.stay[k]);
  assert.deepEqual(
    now.stayed,
    was.stayed.map((stayed, seat) => stayed || seat === i),
  );
  const rivals = t.numbers.filter((_, seat) => was.stayed[seat]);
  const rival = rivals.length === 0 ? -1 : Math.max(...rivals);
  const mine = t.numbers[i];
  let winners: number[];
  if (rivals.length === 0) {
    cases.alone++;
    winners = [i];
  } else if (mine > rival) {
    cases.higher++;
    winners = [i];
  } else if (mine === rival) {
    cases.tied++;
    winners = [...was.winners, i].sort((a, b) => a - b);
  } else {
    cases.lower++;
    winners = was.winners;
  }
  assert.deepEqual(now.winners, winners);
  assert.deepEqual(now.shares, split(now.pot, winners, t.seats));
  assert.equal(now.carryOut, 0);

  for (let l = k + 1; l < r.lapCount; l++) {
    const shift = after.laps[l - 1].carryOut - before.laps[l - 1].carryOut;
    const a = after.laps[l];
    const b = before.laps[l];
    assert.deepEqual(a.stayed, b.stayed);
    assert.deepEqual(a.winners, b.winners);
    assert.equal(a.pot - b.pot, shift);
    if (a.winners.length === 0) {
      assert.deepEqual(a.shares, new Array<number>(t.seats).fill(0));
      assert.equal(a.carryOut, a.pot);
    } else {
      assert.deepEqual(a.shares, split(a.pot, a.winners, t.seats));
      assert.equal(a.carryOut, 0);
    }
  }
  const shift = after.laps[r.lapCount - 1].carryOut - before.laps[r.lapCount - 1].carryOut;
  assert.deepEqual(after.call.distances, before.call.distances);
  assert.deepEqual(after.call.winners, before.call.winners);
  assert.equal(after.call.pot - before.call.pot, shift);
  assert.deepEqual(after.call.shares, split(after.call.pot, after.call.winners, t.seats));

  // A lap that already had a winner carried nothing, so nothing after it moves.
  if (was.winners.length > 0) {
    assert.deepEqual(after.laps.slice(k + 1), before.laps.slice(k + 1));
    assert.deepEqual(after.call, before.call);
  }

  for (let seat = 0; seat < t.seats; seat++) {
    let moved = after.call.shares[seat] - before.call.shares[seat];
    for (let l = 0; l < r.lapCount; l++) moved += after.laps[l].shares[seat] - before.laps[l].shares[seat];
    assert.equal(after.owed[seat], before.owed[seat] + moved - (seat === i ? r.stay[k] : 0));
  }
}

// ---------------------------------------------------------------------------
// Range checks
// ---------------------------------------------------------------------------

describe("range checks", () => {
  const GOOD = table([10, 50], [[S(), P()], [P(), S()], [P(12), P(20)]], [null, 1]);
  const withPlay = (lap: number, seat: number, play: DuelPlay | null): DuelTable => ({
    ...GOOD,
    plays: GOOD.plays.map((row, l) => row.map((old, s) => (l === lap && s === seat ? play : old))),
  });

  it("accepts a well-formed table at every seat count", () => {
    assert.doesNotThrow(() => settleDuel(GOOD));
    for (let seats = 2; seats <= 4; seats++) {
      const numbers = new Array<number>(seats).fill(0);
      const row = numbers.map(() => S(63));
      assert.doesNotThrow(() => settleDuel(table(numbers, [row, row, row], numbers.map(() => 2))));
    }
  });

  it("rejects a seat count outside 2..4", () => {
    for (const seats of [0, 1, 5, 2.5, Number.NaN]) {
      rejects(() => settleDuel({ ...GOOD, seats }), /^seats must be a whole number from 2 to 4/);
    }
    rejects(() => settleDuel(GOOD, { ...ODD_DUEL, minSeats: 3 }), /^seats must be a whole number from 3 to 4/);
  });

  it("rejects numbers that are not one per seat", () => {
    rejects(() => settleDuel({ ...GOOD, numbers: [10] }), /^numbers needs one entry per seat \(2\), got 1/);
    rejects(() => settleDuel({ ...GOOD, numbers: [10, 50, 3] }), /^numbers needs one entry per seat/);
  });

  it("rejects a number outside 0..63, naming the seat", () => {
    for (const number of [-1, 64, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      rejects(() => settleDuel({ ...GOOD, numbers: [10, number] }), /^seat 1 number must be a whole number from 0 to 63/);
    }
  });

  it("rejects plays that are not exactly three laps", () => {
    rejects(() => settleDuel({ ...GOOD, plays: GOOD.plays.slice(0, 2) }), /exactly 3 laps of plays, got 2/);
    rejects(() => settleDuel({ ...GOOD, plays: [...GOOD.plays, GOOD.plays[0]] }), /exactly 3 laps of plays, got 4/);
    rejects(() => settleDuel({ ...GOOD, plays: [] }), /exactly 3 laps of plays, got 0/);
  });

  it("rejects a lap of plays that is not one per seat", () => {
    rejects(
      () => settleDuel({ ...GOOD, plays: [GOOD.plays[0], [S()], GOOD.plays[2]] }),
      /^lap 1 plays needs one entry per seat \(2\), got 1/,
    );
    rejects(
      () => settleDuel({ ...GOOD, plays: [GOOD.plays[0], GOOD.plays[1], [P(), P(), P()]] }),
      /^lap 2 plays needs one entry per seat/,
    );
  });

  it("rejects a call outside 0..63 in any lap, naming the lap and the seat", () => {
    for (const call of [-1, 64, 0.5, Number.NaN]) {
      rejects(() => settleDuel(withPlay(0, 1, P(call))), /^lap 0 seat 1 call must be a whole number from 0 to 63/);
      rejects(() => settleDuel(withPlay(2, 0, S(call))), /^lap 2 seat 0 call must be/);
    }
  });

  it("rejects a STAY or PASS that is not a boolean", () => {
    const bad = { stay: "yes", call: 0 } as unknown as DuelPlay;
    rejects(() => settleDuel(withPlay(1, 0, bad)), /^lap 1 seat 0 stay must be true or false/);
  });

  it("rejects glance laps that are not one per seat, or outside 0..2", () => {
    rejects(() => settleDuel({ ...GOOD, glanceLap: [null] }), /^glanceLap needs one entry per seat \(2\), got 1/);
    rejects(() => settleDuel({ ...GOOD, glanceLap: [null, null, null] }), /^glanceLap needs one entry per seat/);
    for (const lap of [-1, 3, 0.5, Number.NaN]) {
      rejects(() => settleDuel({ ...GOOD, glanceLap: [lap, null] }), /^seat 0 glance lap must be a whole number from 0 to 2/);
    }
  });

  it("split rejects a bad pot, seat count or set of winners", () => {
    for (const pot of [-1, 1.5, Number.NaN]) rejects(() => split(pot, [0], 2), /^pot must be a whole number/);
    for (const seats of [0, 1.5]) rejects(() => split(4, [0], seats), /^seats must be a positive whole number/);
    rejects(() => split(4, [], 2), /at least one winner/);
    rejects(() => split(4, [0, 0], 2), /only once/);
    for (const winner of [-1, 2, 0.5]) rejects(() => split(4, [winner], 2), /^winner must be a whole number from 0 to 1/);
  });

  it("payouts rejects a seat count outside 2..4, an amount out of range, or bad funded bits", () => {
    rejects(() => payouts([16], [true]), /^seats must be a whole number from 2 to 4, got 1/);
    rejects(() => payouts([16, 16, 16, 16, 16], []), /^seats must be a whole number from 2 to 4, got 5/);
    for (const amount of [-1, 49, 1.5]) {
      rejects(() => payouts([16, amount], [true, true]), /^seat 1 owed must be a whole number from 0 to 48/);
    }
    assert.doesNotThrow(() => payouts([96, 0, 0, 0], []));
    rejects(() => payouts([97, 0, 0, 0], []), /^seat 0 owed must be a whole number from 0 to 96/);
    rejects(() => payouts([16, 16], [true]), /^funded needs one entry per seat \(2\), got 1/);
    rejects(() => payouts([16, 16], [true, true, true]), /^funded needs one entry per seat/);
    rejects(() => payouts([16, 16], [true, 1 as unknown as boolean]), /^seat 1 funded must be true or false/);
  });

  it("drawDuel, glanceBit, ownCandidates and botPlay reject values out of range", () => {
    for (const seats of [1, 5, 2.5]) rejects(() => drawDuel(seats, () => 0), /^seats must be a whole number from 2 to 4/);
    for (const number of [-1, 64, 0.5]) rejects(() => glanceBit(number), /^number must be a whole number from 0 to 63/);
    for (const shown of [-1, 64, 0.5]) rejects(() => ownCandidates(null, shown), /^shown must be a whole number from 0 to 63/);
    for (const lap of [-1, 3, 0.5]) rejects(() => botPlay(lap, [10]), /^lap must be a whole number from 0 to 2/);
    rejects(() => botPlay(0, []), /^the bot sees 1 to 3 numbers, got 0/);
    rejects(() => botPlay(0, [1, 2, 3, 4]), /^the bot sees 1 to 3 numbers, got 4/);
    rejects(() => botPlay(0, [10, 64]), /^seen 1 must be a whole number from 0 to 63/);
  });
});
