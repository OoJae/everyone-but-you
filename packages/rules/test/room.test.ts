/**
 * The deal and the room table of docs/RULES.md, row by row, and the whole
 * room checked against the encrypted formulas of docs/ARCHITECTURE.md over
 * every number, ghost and coin.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NUMBER_COUNT, ROOM_COUNT, RULES, bolts, resolveRoom, type NightRules } from "../src/index.ts";
import { ODD_RULES, RESULT_CODE, deal, roomByFormula } from "./helpers.ts";

const RULE_SETS: readonly [string, NightRules][] = [
  ["the frozen rules", RULES],
  ["a rule set with distinct values", ODD_RULES],
];

describe("bolts", () => {
  for (const [label, rules] of RULE_SETS) {
    describe(label, () => {
      for (let room = 0; room < ROOM_COUNT; room++) {
        const { A, B } = rules.nerve[room];

        it(`room ${room}: a nerve is on the shown scale (raw ${A} beats nerve ${A}, raw ${A - 1} does not)`, () => {
          // Ghost A sees max(own, ghostB). Keep ghostB at 0 so only own matters.
          assert.equal(bolts(room, A, deal(0, 0, 1, 0), rules).boltA, true);
          assert.equal(bolts(room, A - 1, deal(0, 0, 1, 0), rules).boltA, false);
          assert.equal(bolts(room, B, deal(0, 0, 0, 1), rules).boltB, true);
          assert.equal(bolts(room, B - 1, deal(0, 0, 0, 1), rules).boltB, false);
        });

        it(`room ${room}: a ghost sees the other ghost's number and the player's, never its own`, () => {
          // Ghost A wears 63 but sees only 0 and 0: it holds. Ghost B sees ghost A's 63: it bolts.
          assert.deepEqual(bolts(room, 0, deal(63, 0, 1, 1), rules), { boltA: false, boltB: true });
          // Ghost B wears 63 but sees only 0 and 0: it holds. Ghost A sees ghost B's 63: it bolts.
          assert.deepEqual(bolts(room, 0, deal(0, 63, 1, 1), rules), { boltA: true, boltB: false });
          // The other ghost's number counts exactly like the player's.
          assert.equal(bolts(room, 0, deal(0, A, 1, 0), rules).boltA, true);
          assert.equal(bolts(room, 0, deal(B, 0, 0, 1), rules).boltB, true);
        });

        it(`room ${room}: coin 0 is steady and every other coin is skittish`, () => {
          assert.deepEqual(bolts(room, 63, deal(0, 0, 0, 0), rules), { boltA: false, boltB: false });
          for (let coin = 1; coin < rules.coinCount; coin++) {
            assert.deepEqual(bolts(room, 63, deal(0, 0, coin, coin), rules), { boltA: true, boltB: true });
          }
        });
      }
    });
  }
});

describe("the room table", () => {
  for (const [label, rules] of RULE_SETS) {
    describe(label, () => {
      for (let room = 0; room < ROOM_COUNT; room++) {
        const ante = rules.ante[room];
        const stay = rules.stay[room];
        // The player wears 63, so every skittish ghost bolts and every ghost that holds is beaten or tied.
        const bothBolt = deal(5, 9, 1, 1);
        const onlyAHolds = deal(7, 9, 0, 1);
        const bothHold = deal(7, 12, 0, 0);

        it(`room ${room}: PASS when both ghosts bolted costs the ante and rolls 3 antes over`, () => {
          for (const carry of [0, 4, 21]) {
            const out = resolveRoom(room, 63, bothBolt, "pass", carry, rules);
            assert.equal(out.result, "passed");
            assert.equal(out.holders, 0);
            assert.equal(out.best, null);
            assert.equal(out.delta, -ante);
            assert.equal(out.carry, carry + 3 * ante);
          }
        });

        it(`room ${room}: PASS when at least one ghost holds costs the ante and drops the carry`, () => {
          for (const d of [onlyAHolds, bothHold]) {
            for (const carry of [0, 4]) {
              const out = resolveRoom(room, 63, d, "pass", carry, rules);
              assert.equal(out.result, "passed");
              assert.equal(out.delta, -ante);
              assert.equal(out.carry, 0);
            }
          }
          // The result is "passed" whatever the player wears, so a pass says nothing.
          assert.equal(resolveRoom(room, 0, bothHold, "pass", 0, rules).result, "passed");
        });

        it(`room ${room}: STAY when no ghost holds wins 2 antes and the carry`, () => {
          const out = resolveRoom(room, 63, bothBolt, "stay", 6, rules);
          assert.equal(out.result, "won");
          assert.equal(out.holders, 0);
          assert.equal(out.delta, 2 * ante + 6);
          assert.equal(out.carry, 0);
        });

        it(`room ${room}: STAY above the best holder wins 2 antes, one stay per holder and the carry`, () => {
          const one = resolveRoom(room, 63, onlyAHolds, "stay", 0, rules);
          assert.equal(one.result, "won");
          assert.equal(one.holders, 1);
          assert.equal(one.best, 7);
          assert.equal(one.delta, 2 * ante + stay);
          assert.equal(one.carry, 0);

          const two = resolveRoom(room, 63, bothHold, "stay", 5, rules);
          assert.equal(two.result, "won");
          assert.equal(two.holders, 2);
          assert.equal(two.best, 12);
          assert.equal(two.delta, 2 * ante + 2 * stay + 5);
          assert.equal(two.carry, 0);

          // Shown 2 beats shown 1 against two steady ghosts.
          assert.equal(resolveRoom(room, 1, deal(0, 0, 0, 0), "stay", 0, rules).result, "won");
        });

        it(`room ${room}: STAY level with the best holder ties, pays nothing and keeps the carry`, () => {
          const out = resolveRoom(room, 40, deal(40, 3, 0, 0), "stay", 9, rules);
          assert.equal(out.result, "tied");
          assert.equal(out.delta, 0);
          assert.equal(out.carry, 9);
          // A tie with ghost B, and against a single holder.
          assert.equal(resolveRoom(room, 2, deal(0, 2, 0, 0), "stay", 0, rules).result, "tied");
          assert.equal(resolveRoom(room, 63, deal(63, 0, 0, 1), "stay", 0, rules).result, "tied");
        });

        it(`room ${room}: STAY below the best holder loses the ante and the stay and drops the carry`, () => {
          const out = resolveRoom(room, 5, deal(50, 0, 0, 0), "stay", 9, rules);
          assert.equal(out.result, "lost");
          assert.equal(out.delta, -(ante + stay));
          assert.equal(out.carry, 0);
          // Beating one holder is not enough when the other is higher.
          assert.equal(resolveRoom(room, 30, deal(10, 31, 0, 0), "stay", 0, rules).result, "lost");
          // Ghosts that bolted cannot beat the player, however high they are.
          assert.equal(resolveRoom(room, 30, deal(62, 63, 1, 1), "stay", 0, rules).result, "won");
        });
      }
    });
  }
});

describe("a room agrees with the encrypted formulas of docs/ARCHITECTURE.md", () => {
  for (const [label, rules] of RULE_SETS) {
    it(`${label}: every room, number, pair of ghosts, pair of coins and choice`, () => {
      let checked = 0;
      for (let room = 0; room < ROOM_COUNT; room++) {
        for (let own = 0; own < NUMBER_COUNT; own++) {
          for (let ghostA = 0; ghostA < NUMBER_COUNT; ghostA++) {
            for (let ghostB = 0; ghostB < NUMBER_COUNT; ghostB++) {
              for (let coinA = 0; coinA < rules.coinCount; coinA++) {
                for (let coinB = 0; coinB < rules.coinCount; coinB++) {
                  const d = deal(ghostA, ghostB, coinA, coinB);
                  const carry = (own + ghostA + coinB) % 4 === 0 ? 3 * rules.ante[0] : 0;
                  for (const stay of [true, false]) {
                    const engine = resolveRoom(room, own, d, stay ? "stay" : "pass", carry, rules);
                    const formula = roomByFormula(room, own, d, stay, carry, rules);
                    if (
                      engine.delta !== formula.delta ||
                      engine.carry !== formula.carry ||
                      RESULT_CODE[engine.result] !== formula.result ||
                      engine.boltA !== formula.boltA ||
                      engine.boltB !== formula.boltB
                    ) {
                      assert.fail(
                        `room ${room}, own ${own}, ghosts ${ghostA}/${ghostB}, coins ${coinA}/${coinB}, ` +
                          `${stay ? "stay" : "pass"}, carry ${carry}: engine ${JSON.stringify(engine)} ` +
                          `formula ${JSON.stringify(formula)}`,
                      );
                    }
                    checked++;
                  }
                }
              }
            }
          }
        }
      }
      assert.equal(checked, ROOM_COUNT * NUMBER_COUNT ** 3 * rules.coinCount ** 2 * 2);
    });
  }
});
