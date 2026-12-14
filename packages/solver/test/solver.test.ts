/**
 * The solver against brute force on tiny Nights.
 *
 * Each tiny game has 3 or 4 numbers, 2 or 3 rooms and 2- or 4-sided coins,
 * small enough to list every hidden world. Brute force (brute.ts) plays them by
 * backward induction over information sets; the solver plays them with its
 * dynamic program over beliefs. Every value and every measure must agree.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { nightGame, PASS, STAY } from "../src/game.ts";
import { measure } from "../src/measure.ts";
import { Solver, type Strategy } from "../src/solve.ts";
import { bestVisibleOnly, naiveVisible, optimal, optimalWalking, simpleReader, stayUnlessAbove } from "../src/strategies.ts";
import { bruteForce, worlds, type BrutePolicy, type TinyGame } from "./brute.ts";

const TINY: readonly [string, TinyGame][] = [
  [
    "4 numbers, 2 rooms, 2-sided coins",
    {
      numbers: 4,
      rooms: 2,
      rules: {
        ante: [1, 2],
        stay: [2, 3],
        nerve: [
          { A: 1, B: 3 },
          { A: 2, B: 3 },
        ],
        coinCount: 2,
        callFee: 2,
        callExact: 7,
        callNear: 1,
        callNearRange: 1,
      },
    },
  ],
  [
    "4 numbers, 2 rooms, 4-sided coins, a free call",
    {
      numbers: 4,
      rooms: 2,
      rules: {
        ante: [2, 1],
        stay: [1, 4],
        nerve: [
          { A: 2, B: 2 },
          { A: 1, B: 3 },
        ],
        coinCount: 4,
        callFee: 0,
        callExact: 3,
        callNear: 1,
        callNearRange: 2,
      },
    },
  ],
  [
    "3 numbers, 3 rooms, 2-sided coins",
    {
      numbers: 3,
      rooms: 3,
      rules: {
        ante: [1, 1, 2],
        stay: [1, 2, 3],
        nerve: [
          { A: 1, B: 2 },
          { A: 1, B: 2 },
          { A: 2, B: 2 },
        ],
        coinCount: 2,
        callFee: 3,
        callExact: 5,
        callNear: 2,
        callNearRange: 1,
      },
    },
  ],
];

const close = (actual: number, expected: number, what: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: solver ${actual}, brute force ${expected}`);

function solverFor(game: TinyGame): Solver {
  return new Solver(nightGame(game.rules, game.numbers, game.rooms));
}

/** A fixed strategy the brute force can also play: the same choice in every room and the same call. */
function fixed(choice: number, call: number): Strategy {
  return { name: `always ${choice === STAY ? "stay" : "pass"}, call ${call}`, choose: () => choice, call: () => call };
}

describe("the solver matches brute force on tiny Nights", () => {
  for (const [label, game] of TINY) {
    describe(label, () => {
      const solver = solverFor(game);
      const rule = stayUnlessAbove(game.numbers - 1);

      it("the tables account for every hidden world", () => {
        // Each room's sight classes carry a total chance of 1 for every own number (checked in tabulate),
        // and the brute force lists numbers * (numbers^2 * coins^2)^rooms worlds.
        const perRoom = game.numbers ** 2 * game.rules.coinCount ** 2;
        assert.equal(worlds(game).length, game.numbers * perRoom ** game.rooms);
      });

      for (const [policy, strategy] of [
        [{ kind: "optimal" }, optimal],
        [{ kind: "walking" }, optimalWalking],
        [{ kind: "fixed", choice: "stay", call: 1 }, fixed(STAY, 1)],
        [{ kind: "fixed", choice: "pass", call: 0 }, fixed(PASS, 0)],
      ] as [BrutePolicy, Strategy][]) {
        it(`${strategy.name}: the value and every measure`, () => {
          const brute = bruteForce(game, policy);
          const measures = measure(solver.evaluate(strategy), rule);
          close(measures.value, brute.value, "chips a night");
          close(measures.callExact, brute.callExact, "exact call");
          close(measures.callClose, brute.callClose, "close call");
          for (let room = 0; room < game.rooms; room++) {
            close(measures.rooms[room].bolt, brute.bolt[room], `room ${room} bolts`);
            close(measures.rooms[room].choices[STAY], brute.stays[room], `room ${room} stays`);
            close(measures.rooms[room].walked, brute.walked[room], `room ${room} walk-aways`);
            if (policy.kind !== "fixed") close(measures.rooms[room].close, brute.close[room], `room ${room} close calls`);
          }
        });
      }

      it("the optimal player is at least as good as every other strategy, and walking away only adds", () => {
        const best = solver.evaluate(optimal).value;
        const walking = solver.evaluate(optimalWalking).value;
        assert.ok(walking >= best - 1e-12);
        const others = [simpleReader, naiveVisible(game.rules, game.numbers), bestVisibleOnly(solver), fixed(STAY, 0), fixed(PASS, 0)];
        for (let shown = 0; shown <= game.numbers; shown++) others.push(stayUnlessAbove(shown));
        for (const other of others) {
          assert.ok(solver.evaluate(other).value <= best + 1e-12, `${other.name} beat the optimal player`);
        }
      });

      it("the best visible-only player is the best of every threshold rule", () => {
        const visible = solver.evaluate(bestVisibleOnly(solver)).value;
        // Threshold rules are visible-only players who call blind, as the best visible-only player does.
        for (let shown = 0; shown <= game.numbers; shown++) {
          assert.ok(solver.evaluate(stayUnlessAbove(shown)).value <= visible + 1e-12, `threshold ${shown} beat it`);
        }
      });
    });
  }
});

describe("the expiry rule: a missing call scores as a miss", () => {
  for (const [label, game] of TINY) {
    it(`${label}: walking away never pays, and the solver agrees with brute force`, () => {
      const solver = solverFor(game);
      const walking = solver.evaluate(optimalWalking).value;
      close(walking, bruteForce(game, { kind: "walking" }).value, "chips a night, walking");
      close(walking, solver.evaluate(optimal).value, "walking against acting");
    });

    it(`${label}: under the earlier rule (a missing call scored nothing) the solver still agrees with brute force`, () => {
      const earlier = { ...game, expiry: "no call" as const };
      const solver = new Solver(nightGame(game.rules, game.numbers, game.rooms, "no call"));
      const walking = solver.evaluate(optimalWalking).value;
      close(walking, bruteForce(earlier, { kind: "walking" }).value, "chips a night, walking");
      assert.ok(walking >= solver.evaluate(optimal).value - 1e-12, "walking away only adds");
    });
  }
});

describe("the solver on the real Night", () => {
  it("decide and update replay the dynamic program on a real night", async () => {
    const { RULES, drawNight, observe, settleNight } = await import("../../rules/src/index.ts");
    const solver = new Solver(nightGame(RULES));
    const evaluation = solver.evaluate(optimal);
    const value = evaluation.value;
    assert.ok(Number.isFinite(value));
    // Play a seeded night move by move with decide/update and settle it with the engine.
    let state = 7;
    const draw = (range: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % range;
    };
    const hidden = drawNight(draw, RULES);
    let belief = solver.prior;
    let carry = 0;
    const moves: { choice: "stay" | "pass"; call: number }[] = [];
    for (let room = 0; room < 3; room++) {
      const seen = observe(hidden, moves, RULES)[room];
      const table = solver.tables[room];
      const view = (seen.boltA ? 1 : 0) + (seen.boltB ? 2 : 0);
      const sight = table.classes[table.classAt[(seen.ghostA * 64 + seen.ghostB) * 4 + view]];
      const { choice, call } = evaluation.decide(room, belief, carry, sight);
      moves.push({ choice: choice === STAY ? "stay" : "pass", call });
      const after = observe(hidden, moves, RULES)[room];
      const signal = ["won", "tied", "lost", "passed"].indexOf(after.result!);
      belief = evaluation.update(room, belief, sight, choice, signal);
      carry = settleNight(hidden, moves, RULES).rooms[room].carry;
      assert.ok(belief.lo <= hidden.number && hidden.number <= belief.hi, "the true number stays possible");
    }
  });
});
