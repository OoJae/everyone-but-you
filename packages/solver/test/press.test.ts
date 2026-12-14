/**
 * PRESS as the solver plays it (src/press.ts): hand-checked rooms, and a tiny
 * Night where a press can only help.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { NightRules } from "../../rules/src/index.ts";
import { nightGame, PASS, STAY } from "../src/game.ts";
import { PRESS, pressEscrow, pressGame } from "../src/press.ts";
import { Solver } from "../src/solve.ts";
import { optimal } from "../src/strategies.ts";

const RULES: NightRules = {
  ante: [3, 5, 7],
  stay: [11, 13, 17],
  nerve: [
    { A: 30, B: 40 },
    { A: 30, B: 40 },
    { A: 30, B: 40 },
  ],
  coinCount: 4,
  callFee: 2,
  callExact: 10,
  callNear: 2,
  callNearRange: 4,
};

const game = pressGame(RULES, 16);
const signal = (index: number) => game.signals[index];
const deal = (ghostA: number, ghostB: number, coinA: number, coinB: number, pressA: number, pressB: number) => ({
  ghostA,
  ghostB,
  coinA,
  coinB,
  pressA,
  pressB,
});

describe("a press, by hand", () => {
  it("re-tests holding ghosts with the nerve lowered: both bolt, the player takes two antes and two stays", () => {
    // Steady at the deal (coin 0), so both hold. Ghost A sees 20 and ghost B sees 25, both above the lowered nerves 14 and 24.
    const play = game.play(0, 20, deal(25, 10, 0, 0, 1, 1), PRESS, 4);
    assert.equal(play.holders, 2);
    assert.equal(signal(play.signal), "pressed, won, bolts 3");
    assert.equal(play.delta, 2 * 3 + 2 * 11 + 4);
    assert.equal(play.carry, 0);
  });

  it("a ghost still holding after the press has matched it: a win takes its double stay", () => {
    // Ghost B's press coin is 0, so it holds; the player's 50 beats its 10.
    const play = game.play(0, 50, deal(25, 10, 0, 0, 1, 0), PRESS, 0);
    assert.equal(signal(play.signal), "pressed, won, bolts 1");
    assert.equal(play.delta, 2 * 3 + 11 + 2 * 11);
  });

  it("a loss costs the ante and the double stay", () => {
    // Ghost A sees max(5, 2) = 5, below its lowered nerve 14, so it holds with 60 and beats the player's 5.
    const play = game.play(1, 5, deal(60, 2, 0, 0, 1, 1), PRESS, 9);
    assert.equal(signal(play.signal).startsWith("pressed, lost"), true);
    assert.equal(play.delta, -(5 + 2 * 13));
    assert.equal(play.carry, 0);
  });

  it("a tie pays nothing and keeps the carry", () => {
    const play = game.play(2, 12, deal(12, 3, 0, 0, 0, 0), PRESS, 6);
    assert.equal(signal(play.signal), "pressed, tied, bolts 0");
    assert.equal(play.delta, 0);
    assert.equal(play.carry, 6);
  });

  it("a ghost that bolted at the deal is not tested again", () => {
    // Ghost B bolts at the deal (sees 63 >= 40, coin 2); the press tests only ghost A.
    const play = game.play(0, 63, deal(5, 9, 0, 2, 0, 1), PRESS, 0);
    assert.equal(play.holders, 1);
    assert.equal(signal(play.signal), "pressed, won, bolts 0");
    assert.equal(play.delta, 2 * 3 + 2 * 11);
  });

  it("STAY and PASS are the rules engine's, unchanged", () => {
    const base = nightGame(RULES);
    for (const choice of [STAY, PASS]) {
      const d = deal(30, 12, 1, 0, 1, 1);
      const pressed = game.play(1, 20, d, choice, 3);
      const plain = base.play(1, 20, d, choice, 3);
      assert.deepEqual({ ...pressed }, { ...plain });
    }
  });

  it("ESCROW with PRESS counts every stay twice", () => {
    assert.equal(pressEscrow(RULES), 3 + 5 + 7 + 2 * (11 + 13 + 17) + 2);
  });
});

describe("a press on a tiny Night", () => {
  const tiny: NightRules = {
    ante: [1, 2],
    stay: [2, 3],
    nerve: [
      { A: 2, B: 4 },
      { A: 3, B: 4 },
    ],
    coinCount: 2,
    callFee: 1,
    callExact: 4,
    callNear: 1,
    callNearRange: 1,
  };

  it("having a third choice never lowers the optimal value", () => {
    const without = new Solver(nightGame(tiny, 5, 2)).evaluate(optimal).value;
    const withPress = new Solver(pressGame(tiny, 2, 5, 2)).evaluate(optimal).value;
    assert.ok(withPress >= without - 1e-12, `${withPress} < ${without}`);
  });

  it("a press that can bolt nobody is a STAY at double stakes, and the solver values it as such", () => {
    // With the nerve raised far above every number, no ghost ever bolts from a press.
    const solver = new Solver(pressGame(tiny, -100, 5, 2));
    const alwaysPress = { name: "always press", choose: () => PRESS, call: () => 2 };
    const doubled = { ...tiny, stay: tiny.stay.map((s) => 2 * s) };
    const alwaysStay = { name: "always stay", choose: () => STAY, call: () => 2 };
    const pressed = solver.evaluate(alwaysPress).value;
    const stayed = new Solver(nightGame(doubled, 5, 2)).evaluate(alwaysStay).value;
    assert.ok(Math.abs(pressed - stayed) < 1e-9, `${pressed} != ${stayed}`);
  });
});
