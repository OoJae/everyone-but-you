/**
 * A whole night: the carry between rooms, expiry at each room, settlement,
 * replay, the escrow and its bounds, and the order of draws.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ESCROW,
  MAX_OWED,
  NUMBER_COUNT,
  ROOM_COUNT,
  RULES,
  drawNight,
  escrow,
  maxOwed,
  replayNight,
  resolveRoom,
  scoreCall,
  settleNight,
  type Deal,
  type HiddenNight,
  type Move,
  type NightRules,
} from "../src/index.ts";
import { ODD_RULES, deal, seeded } from "./helpers.ts";

const RULE_SETS: readonly [string, NightRules][] = [
  ["the frozen rules", RULES],
  ["a rule set with distinct values", ODD_RULES],
];

// The player wears 63 in these nights, so skittish ghosts always bolt.
const BOTH_BOLT = deal(5, 9, 1, 1);
const BOTH_HOLD = deal(7, 12, 0, 0);
const TIE_AT_63 = deal(63, 2, 0, 0);
const LOSE_AT_10 = deal(40, 2, 0, 0);

const stay = (call = 0): Move => ({ choice: "stay", call });
const pass = (call = 0): Move => ({ choice: "pass", call });

function night(number: number, deals: readonly Deal[]): HiddenNight {
  return { number, deals };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

describe("escrow and bounds", () => {
  it("ESCROW is every ante, every stay and the call fee", () => {
    assert.equal(ESCROW, sum(RULES.ante) + sum(RULES.stay) + RULES.callFee);
    assert.equal(escrow(ODD_RULES), 3 + 5 + 7 + 11 + 13 + 17 + 3);
  });

  it("MAX_OWED is the escrow plus every room won against two holders plus an exact call", () => {
    assert.equal(MAX_OWED, maxOwed(RULES));
    assert.equal(maxOwed(ODD_RULES), escrow(ODD_RULES) + 2 * (15 + 41) + 19 - 3);
  });

  for (const [label, rules] of RULE_SETS) {
    it(`${label}: the best night pays exactly MAX_OWED and the worst exactly 0`, () => {
      const best = settleNight(night(63, [BOTH_HOLD, BOTH_HOLD, BOTH_HOLD]), [stay(), stay(), stay(63)], rules);
      assert.equal(best.owed, maxOwed(rules));
      const worst = settleNight(night(10, [LOSE_AT_10, LOSE_AT_10, LOSE_AT_10]), [stay(), stay(), stay(63)], rules);
      assert.equal(worst.owed, 0);
    });

    it(`${label}: owed stays within 0 and MAX_OWED over many random nights`, () => {
      const draw = seeded(7);
      for (let i = 0; i < 20000; i++) {
        const hidden = drawNight(draw, rules);
        const acted = draw(ROOM_COUNT + 1);
        const moves: Move[] = [];
        for (let room = 0; room < acted; room++) {
          moves.push({ choice: draw(2) === 0 ? "stay" : "pass", call: draw(NUMBER_COUNT) });
        }
        const replay = settleNight(hidden, moves, rules);
        assert.ok(replay.owed >= 0 && replay.owed <= maxOwed(rules), `owed ${replay.owed} out of bounds`);
        assert.equal(replay.owed, escrow(rules) + replay.net);
      }
    });
  }
});

describe("the carry", () => {
  for (const [label, rules] of RULE_SETS) {
    describe(label, () => {
      const [a0, a1, a2] = rules.ante;
      const [s0, s1, s2] = rules.stay;

      it("rolls over from passes against nobody and is collected by the next win", () => {
        const replay = settleNight(night(63, [BOTH_BOLT, BOTH_BOLT, BOTH_HOLD]), [pass(), pass(), stay(5)], rules);
        assert.deepEqual(
          replay.rooms.map((room) => [room.carryIn, room.delta, room.carry]),
          [
            [0, -a0, 3 * a0],
            [3 * a0, -a1, 3 * a0 + 3 * a1],
            [3 * a0 + 3 * a1, 2 * a2 + 2 * s2 + 3 * a0 + 3 * a1, 0],
          ],
        );
      });

      it("is kept through a tie and paid by a later win against nobody", () => {
        const replay = settleNight(night(63, [BOTH_BOLT, TIE_AT_63, BOTH_BOLT]), [pass(), stay(), stay(5)], rules);
        assert.deepEqual(
          replay.rooms.map((room) => [room.result, room.carryIn, room.delta, room.carry]),
          [
            ["passed", 0, -a0, 3 * a0],
            ["tied", 3 * a0, 0, 3 * a0],
            ["won", 3 * a0, 2 * a2 + 3 * a0, 0],
          ],
        );
      });

      it("is dropped by a loss", () => {
        // Room 0: each ghost sees the other's 63, so both bolt whatever the player wears.
        const replay = settleNight(night(10, [deal(63, 63, 1, 1), LOSE_AT_10, BOTH_HOLD]), [pass(), stay(), stay(5)], rules);
        assert.equal(replay.rooms[1].carryIn, 3 * a0);
        assert.equal(replay.rooms[1].result, "lost");
        assert.equal(replay.rooms[1].delta, -(a1 + s1));
        assert.equal(replay.rooms[1].carry, 0);
        assert.equal(replay.rooms[2].carryIn, 0);
      });

      it("is dropped by a pass while a ghost holds", () => {
        const replay = settleNight(night(63, [BOTH_BOLT, BOTH_HOLD, BOTH_BOLT]), [pass(), pass(), stay(5)], rules);
        assert.equal(replay.rooms[1].carryIn, 3 * a0);
        assert.equal(replay.rooms[1].carry, 0);
        assert.equal(replay.rooms[2].delta, 2 * a2);
      });

      it("is lost when it is still on the table after the last room", () => {
        const replay = settleNight(night(63, [BOTH_BOLT, BOTH_BOLT, BOTH_BOLT]), [pass(), pass(), pass(63)], rules);
        assert.equal(replay.rooms[2].carry, 3 * (a0 + a1 + a2));
        assert.equal(replay.net, -(a0 + a1 + a2) + rules.callExact - rules.callFee);
        assert.equal(replay.owed, escrow(rules) + replay.net);
      });

      it("a first-room win collects nothing extra", () => {
        const replay = settleNight(night(63, [BOTH_HOLD, BOTH_HOLD, BOTH_HOLD]), [stay(), pass(), pass(0)], rules);
        assert.equal(replay.rooms[0].delta, 2 * a0 + 2 * s0);
        assert.equal(replay.rooms[0].carryIn, 0);
      });
    });
  }
});

describe("expiry", () => {
  for (const [label, rules] of RULE_SETS) {
    describe(label, () => {
      const [a0, a1, a2] = rules.ante;
      const deals = [BOTH_HOLD, BOTH_BOLT, BOTH_HOLD];

      it("in room 0: every room is a PASS, rooms never dealt cost their ante, the missing call is a miss", () => {
        const replay = settleNight(night(63, deals.slice(0, 1)), [], rules);
        assert.equal(replay.expired, true);
        assert.deepEqual(
          replay.rooms.map((room) => [room.dealt, room.expired, room.choice, room.result, room.delta]),
          [
            [true, true, "pass", "passed", -a0],
            [false, true, "pass", "passed", -a1],
            [false, true, "pass", "passed", -a2],
          ],
        );
        assert.deepEqual(replay.call, { call: null, result: "none", delta: -rules.callFee });
        assert.equal(replay.owed, escrow(rules) - (a0 + a1 + a2) - rules.callFee);
      });

      it("in room 1: the first move counts, the rest are PASS, the missing call is a miss", () => {
        const replay = settleNight(night(63, deals.slice(0, 2)), [stay(63)], rules);
        assert.equal(replay.expired, true);
        assert.deepEqual(
          replay.rooms.map((room) => [room.dealt, room.expired, room.choice]),
          [
            [true, false, "stay"],
            [true, true, "pass"],
            [false, true, "pass"],
          ],
        );
        assert.equal(replay.rooms[0].delta, 2 * a0 + 2 * rules.stay[0]);
        // Room 1 had both ghosts bolt, so the expired pass rolls its antes over, and room 2 drops them.
        assert.equal(replay.rooms[1].carry, 3 * a1);
        assert.equal(replay.rooms[2].delta, -a2);
        assert.equal(replay.call.result, "none");
        assert.equal(replay.call.delta, -rules.callFee);
        assert.equal(replay.owed, escrow(rules) + 2 * a0 + 2 * rules.stay[0] - a1 - a2 - rules.callFee);
      });

      it("in room 2: the first two moves count, the last is a PASS, the missing call is a miss", () => {
        const replay = settleNight(night(63, deals), [pass(), stay()], rules);
        assert.equal(replay.expired, true);
        assert.deepEqual(
          replay.rooms.map((room) => [room.dealt, room.expired, room.choice, room.result]),
          [
            [true, false, "pass", "passed"],
            [true, false, "stay", "won"],
            [true, true, "pass", "passed"],
          ],
        );
        assert.equal(replay.call.result, "none");
        assert.equal(replay.owed, escrow(rules) - a0 + 2 * a1 - a2 - rules.callFee);
      });

      it("walking away never beats playing on with a PASS and the worst call", () => {
        // An expired room 2 costs exactly a PASS and a missed call: the same chips as acting badly.
        const expired = settleNight(night(63, deals), [pass(), stay()], rules);
        const worst = Array.from({ length: NUMBER_COUNT }, (_, call) =>
          settleNight(night(63, deals), [pass(), stay(), { choice: "pass", call }], rules),
        ).reduce((low, replay) => Math.min(low, replay.owed), Infinity);
        assert.equal(expired.owed, worst);
      });

      it("a room acted in but whose next room was never dealt still settles", () => {
        const replay = settleNight(night(63, deals.slice(0, 1)), [stay()], rules);
        assert.deepEqual(
          replay.rooms.map((room) => [room.dealt, room.expired]),
          [
            [true, false],
            [false, true],
            [false, true],
          ],
        );
        assert.equal(replay.owed, escrow(rules) + 2 * a0 + 2 * rules.stay[0] - a1 - a2 - rules.callFee);
      });

      it("a night with all three moves is not expired and scores the call", () => {
        const replay = settleNight(night(63, deals), [pass(), stay(), stay(63)], rules);
        assert.equal(replay.expired, false);
        assert.equal(replay.call.result, "exact");
      });
    });
  }
});

describe("settlement and replay", () => {
  it("settleNight is the rooms in order plus the call", () => {
    const draw = seeded(11);
    for (let i = 0; i < 2000; i++) {
      const hidden = drawNight(draw);
      const moves: Move[] = [0, 1, 2].map(() => ({ choice: draw(2) ? "stay" : "pass", call: draw(NUMBER_COUNT) }));
      const replay = settleNight(hidden, moves);
      let carry = 0;
      let net = 0;
      hidden.deals.forEach((d, room) => {
        const outcome = resolveRoom(room, hidden.number, d, moves[room].choice, carry);
        assert.equal(replay.rooms[room].delta, outcome.delta);
        assert.equal(replay.rooms[room].carryIn, carry);
        carry = outcome.carry;
        net += outcome.delta;
      });
      net += scoreCall(hidden.number, moves[2].call).delta;
      assert.equal(replay.net, net);
      assert.equal(replay.owed, ESCROW + net);
    }
  });

  it("replayNight settles the opened values with the opened moves", () => {
    const draw = seeded(12);
    for (let i = 0; i < 200; i++) {
      const hidden = drawNight(draw);
      const moves: Move[] = [0, 1, 2].map(() => ({ choice: draw(2) ? "stay" : "pass", call: draw(NUMBER_COUNT) }));
      assert.deepEqual(replayNight({ ...hidden, moves }), settleNight(hidden, moves));
      const partial = moves.slice(0, draw(3));
      const opened = { number: hidden.number, deals: hidden.deals.slice(0, partial.length + 1), moves: partial };
      assert.deepEqual(replayNight(opened), settleNight(opened, partial));
    }
  });

  it("only the last room's call scores", () => {
    const hidden = night(40, [BOTH_HOLD, BOTH_HOLD, BOTH_HOLD]);
    const a = settleNight(hidden, [stay(40), stay(40), stay(0)]);
    const b = settleNight(hidden, [stay(0), stay(0), stay(0)]);
    assert.deepEqual(a.call, b.call);
    assert.equal(a.owed, b.owed);
  });
});

describe("drawNight", () => {
  for (const [label, rules] of RULE_SETS) {
    it(`${label}: draws the number, then each room's two ghosts and two coins, in that order`, () => {
      const ranges: number[] = [];
      let next = 0;
      const hidden = drawNight((range) => {
        ranges.push(range);
        return next++ % range;
      }, rules);
      const room = [NUMBER_COUNT, NUMBER_COUNT, rules.coinCount, rules.coinCount];
      assert.deepEqual(ranges, [NUMBER_COUNT, ...room, ...room, ...room]);
      assert.equal(hidden.number, 0);
      assert.equal(hidden.deals.length, ROOM_COUNT);
      assert.deepEqual(hidden.deals[0], deal(1, 2, 3 % rules.coinCount, 4 % rules.coinCount));
    });
  }
});
