/**
 * Range checks: a malformed night can never settle, so a malformed reveal can
 * never pass as a valid night.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NUMBER_COUNT, RULES, replayNight, settleNight, type HiddenNight, type Move } from "../src/index.ts";
import { ODD_RULES, deal } from "./helpers.ts";

const GOOD: HiddenNight = { number: 20, deals: [deal(1, 2, 0, 1), deal(3, 4, 1, 0), deal(5, 6, 1, 1)] };
const MOVES: Move[] = [
  { choice: "stay", call: 0 },
  { choice: "pass", call: 1 },
  { choice: "stay", call: 63 },
];

function rejects(hidden: HiddenNight, moves: readonly Move[], pattern: RegExp, rules = RULES): void {
  assert.throws(() => settleNight(hidden, moves, rules), (error: unknown) => {
    assert.ok(error instanceof RangeError, `expected a RangeError, got ${String(error)}`);
    assert.match(error.message, pattern);
    return true;
  });
}

describe("range checks", () => {
  it("accepts a well-formed night", () => {
    assert.doesNotThrow(() => settleNight(GOOD, MOVES));
  });

  it("rejects a number that is not a whole number from 0 to 63", () => {
    for (const number of [-1, NUMBER_COUNT, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      rejects({ ...GOOD, number }, MOVES, /^number must be a whole number from 0 to 63/);
    }
  });

  it("rejects a ghost number out of range, naming the room and the ghost", () => {
    rejects({ ...GOOD, deals: [deal(64, 2, 0, 1), ...GOOD.deals.slice(1)] }, MOVES, /^room 0 ghostA/);
    rejects({ ...GOOD, deals: [GOOD.deals[0], deal(3, -1, 2, 3), GOOD.deals[2]] }, MOVES, /^room 1 ghostB/);
  });

  it("rejects a coin out of the rule set's coin range", () => {
    rejects({ ...GOOD, deals: [...GOOD.deals.slice(0, 2), deal(5, 6, RULES.coinCount, 1)] }, MOVES, /^room 2 coinA/);
    rejects({ ...GOOD, deals: [...GOOD.deals.slice(0, 2), deal(5, 6, 1, 0.5)] }, MOVES, /^room 2 coinB/);
    const twoCoins = { ...ODD_RULES, coinCount: 2 };
    const coinTwo = { ...GOOD, deals: [GOOD.deals[0], deal(3, 4, 2, 0), GOOD.deals[2]] };
    assert.doesNotThrow(() => settleNight(coinTwo, MOVES, ODD_RULES));
    rejects(coinTwo, MOVES, /^room 1 coinA must be a whole number from 0 to 1/, twoCoins);
  });

  it("rejects more than three deals or moves", () => {
    rejects({ ...GOOD, deals: [...GOOD.deals, deal(0, 0, 0, 0)] }, MOVES, /at most 3 deals/);
    rejects(GOOD, [...MOVES, MOVES[0]], /at most 3 moves/);
  });

  it("rejects a move in a room that was never dealt", () => {
    rejects({ ...GOOD, deals: GOOD.deals.slice(0, 1) }, MOVES.slice(0, 2), /never dealt/);
  });

  it("rejects a choice that is neither stay nor pass", () => {
    const moves = [MOVES[0], { choice: "press", call: 0 } as unknown as Move, MOVES[2]];
    rejects(GOOD, moves, /^room 1 choice must be "stay" or "pass"/);
  });

  it("rejects a call out of range, even in a room where the call does not score", () => {
    rejects(GOOD, [{ choice: "stay", call: 64 }, ...MOVES.slice(1)], /^room 0 call/);
    rejects(GOOD, [...MOVES.slice(0, 2), { choice: "stay", call: -1 }], /^room 2 call/);
  });

  it("replayNight applies the same checks", () => {
    assert.throws(() => replayNight({ ...GOOD, number: 64, moves: MOVES }), RangeError);
  });

  it("replayNight takes exactly the rooms the contract dealt: one more than the moves, at most three", () => {
    // An expired night handed every deal slot would show rooms never dealt as dealt.
    assert.throws(() => replayNight({ ...GOOD, moves: MOVES.slice(0, 1) }), /1 moves has 2 deals, got 3/);
    assert.throws(() => replayNight({ ...GOOD, deals: GOOD.deals.slice(0, 1), moves: MOVES.slice(0, 1) }), RangeError);
    assert.throws(() => replayNight({ ...GOOD, deals: GOOD.deals.slice(0, 2), moves: MOVES }), RangeError);
    assert.equal(replayNight({ ...GOOD, deals: GOOD.deals.slice(0, 2), moves: MOVES.slice(0, 1) }).rooms[1].dealt, true);
    assert.equal(replayNight({ ...GOOD, deals: GOOD.deals.slice(0, 1), moves: [] }).rooms[1].dealt, false);
  });
});
