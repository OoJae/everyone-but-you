/**
 * What the player sees (observe) and what it says about their number (belief).
 * belief() is checked against brute force: for every number the player could
 * wear, count the coin draws of every room seen that would have shown exactly
 * the same thing. The brute force replays whole nights through observe(), so
 * it shares nothing with belief() but the rules themselves.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  NUMBER_COUNT,
  RULES,
  belief,
  bolts,
  drawNight,
  normalize,
  observe,
  resolveRoom,
  type Deal,
  type HiddenNight,
  type Move,
  type NightRules,
  type RoomObservation,
} from "../src/index.ts";
import { ODD_RULES, deal, seeded } from "./helpers.ts";

/** Every way to fill in the coins of `rooms` rooms, as one flat list per way. */
function coinDraws(rooms: number, coinCount: number): number[][] {
  let draws: number[][] = [[]];
  for (let i = 0; i < 2 * rooms; i++) {
    draws = draws.flatMap((draw) => Array.from({ length: coinCount }, (_, coin) => [...draw, coin]));
  }
  return draws;
}

/** The weights belief() should return, by enumerating whole nights. */
function bruteForceBelief(seen: readonly RoomObservation[], moves: readonly Move[], rules: NightRules): number[] {
  const draws = coinDraws(seen.length, rules.coinCount);
  const target = JSON.stringify(seen);
  const weights: number[] = [];
  for (let own = 0; own < NUMBER_COUNT; own++) {
    let count = 0;
    for (const coins of draws) {
      const deals: Deal[] = seen.map((room, i) => deal(room.ghostA, room.ghostB, coins[2 * i], coins[2 * i + 1]));
      const replayed = observe({ number: own, deals }, moves, rules);
      if (JSON.stringify(replayed) === target) count++;
    }
    weights.push(count);
  }
  return weights;
}

function randomMoves(draw: (range: number) => number, count: number): Move[] {
  return Array.from({ length: count }, () => ({ choice: draw(3) === 0 ? "pass" : "stay", call: draw(NUMBER_COUNT) }));
}

describe("observe", () => {
  const hidden: HiddenNight = {
    number: 40,
    deals: [deal(10, 50, 0, 1), deal(63, 63, 1, 1), deal(41, 2, 0, 0)],
  };
  const moves: Move[] = [
    { choice: "stay", call: 0 },
    { choice: "pass", call: 0 },
    { choice: "stay", call: 0 },
  ];

  it("before any move shows room 0's ghosts and bolt flags, and nothing else", () => {
    const seen = observe(hidden, []);
    assert.equal(seen.length, 1);
    assert.deepEqual(Object.keys(seen[0]).sort(), ["boltA", "boltB", "ghostA", "ghostB"]);
    assert.deepEqual(seen[0], { ghostA: 10, ghostB: 50, ...bolts(0, 40, hidden.deals[0]) });
  });

  it("after each move adds the choice and the room result, then the next room's deal", () => {
    for (let acted = 1; acted <= 3; acted++) {
      const seen = observe(hidden, moves.slice(0, acted));
      assert.equal(seen.length, Math.min(acted + 1, 3));
      let carry = 0;
      for (let room = 0; room < acted; room++) {
        const outcome = resolveRoom(room, 40, hidden.deals[room], moves[room].choice, carry);
        assert.equal(seen[room].choice, moves[room].choice);
        assert.equal(seen[room].result, outcome.result);
        carry = outcome.carry;
      }
      if (acted < 3) assert.equal(seen[acted].result, undefined);
    }
  });

  it("never shows the number, the coins or the calls", () => {
    const text = JSON.stringify(observe(hidden, moves));
    assert.doesNotMatch(text, /number|coin|call/);
  });

  it("stops at the last room dealt", () => {
    assert.equal(observe({ number: 40, deals: hidden.deals.slice(0, 1) }, moves.slice(0, 1)).length, 1);
  });

  it("is the same for every number that would show the same thing", () => {
    // Both ghosts steady: nothing at the deal depends on the number.
    const quiet: HiddenNight = { number: 5, deals: [deal(20, 30, 0, 0)] };
    assert.deepEqual(observe(quiet, []), observe({ ...quiet, number: 60 }, []));
  });
});

describe("belief", () => {
  it("before anything is seen gives every number weight 1", () => {
    assert.deepEqual(belief([]), new Array(NUMBER_COUNT).fill(1));
  });

  it("is all zeros for observations that cannot happen", () => {
    // Two steady ghosts, one wearing 64, and a win: nobody can beat 64.
    const impossible: RoomObservation[] = [
      { ghostA: 63, ghostB: 0, boltA: false, boltB: false, choice: "stay", result: "won" },
    ];
    assert.deepEqual(belief(impossible), new Array(NUMBER_COUNT).fill(0));
    assert.deepEqual(normalize(belief(impossible)), new Array(NUMBER_COUNT).fill(0));
  });

  it("a bolt that only the player's number can explain rules out every number below the nerve", () => {
    // Ghost A sees ghost B's 0 and the player's number. It bolted, so the player is at or above the nerve.
    const { A } = RULES.nerve[0];
    const weights = belief([{ ghostA: 0, ghostB: 0, boltA: true, boltB: false }]);
    for (let own = 0; own < NUMBER_COUNT; own++) assert.equal(weights[own] > 0, own >= A, `own ${own}`);
  });

  it("normalize turns weights into probabilities", () => {
    const probabilities = normalize([1, 3, 0, 4]);
    assert.deepEqual(probabilities, [0.125, 0.375, 0, 0.5]);
  });

  // Brute force lists every coin of every room seen, coinCount^(2 * rooms) draws per number, so a stage
  // is checked only when that fits this budget. The frozen nerves and stakes are also checked over whole
  // nights with 4-sided coins, whatever the frozen coin count.
  const DRAW_BUDGET = 4096;
  for (const [label, rules, nights] of [
    ["the frozen rules", RULES, 8],
    ["the frozen nerves and stakes with 4-sided coins", { ...RULES, coinCount: 4 }, 6],
    ["a rule set with distinct values", ODD_RULES, 4],
    ["two-sided coins", { ...ODD_RULES, coinCount: 2 }, 20],
  ] as const) {
    it(`${label}: matches brute-force enumeration over whole nights`, () => {
      const draw = seeded(label.length * 1000 + 3);
      let compared = 0;
      for (let i = 0; i < nights; i++) {
        const hidden = drawNight(draw, rules);
        const moves = randomMoves(draw, 3);
        // Every stage of the night: before any move, then after each move.
        for (let acted = 0; acted <= 3; acted++) {
          const played = moves.slice(0, acted);
          const seen = observe(hidden, played, rules);
          if (rules.coinCount ** (2 * seen.length) > DRAW_BUDGET) continue;
          const weights = belief(seen, rules);
          assert.ok(weights[hidden.number] > 0, "the true number must stay possible");
          assert.deepEqual(weights, bruteForceBelief(seen, played, rules), `night ${i}, after ${acted} moves`);
          compared++;
        }
      }
      // Every rule set checks at least the first room of every night.
      assert.ok(compared >= nights, `only ${compared} stages fit the budget`);
    });
  }

  it("matches brute force on nights chosen to make the ghosts talk", () => {
    // Low nerves are crossed often; ties and wins narrow the range.
    const rules: NightRules = { ...ODD_RULES, nerve: [{ A: 5, B: 8 }, { A: 30, B: 33 }, { A: 60, B: 61 }] };
    const hidden: HiddenNight = { number: 31, deals: [deal(3, 4, 1, 2), deal(31, 12, 0, 3), deal(62, 63, 1, 1)] };
    const moves: Move[] = [
      { choice: "stay", call: 0 },
      { choice: "stay", call: 0 },
      { choice: "pass", call: 0 },
    ];
    for (let acted = 0; acted <= 3; acted++) {
      const seen = observe(hidden, moves.slice(0, acted), rules);
      assert.deepEqual(belief(seen, rules), bruteForceBelief(seen, moves.slice(0, acted), rules));
    }
  });
});
