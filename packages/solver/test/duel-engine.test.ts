/**
 * Cross-check: the rules engine's settlement (packages/rules/src/duel.ts,
 * written by someone else) against this package's brute force, written
 * separately from docs/DUEL.md. Random tables of 2 to 4 seats in which every
 * seat plays every lap, under the engine's own constants and under a set
 * whose constants all differ. The solver itself never imports the engine.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DUEL, settleDuel, type DuelRules } from "../../rules/src/duel.ts";
import { settleTable, type TinyRules } from "./duel-brute.ts";

function random(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const OTHER: DuelRules = {
  ...DUEL,
  ante: [2, 3, 5],
  stay: [3, 1, 6],
  glanceCost: 3,
  glanceLine: 20,
  callAnte: 2,
  escrow: 2 + 3 + 5 + 3 + 1 + 6 + 3 + 2,
};

describe("the engine's settlement against brute force", () => {
  for (const [label, rules] of [
    ["the engine's constants", DUEL as DuelRules],
    ["constants that all differ", OTHER],
  ] as const) {
    it(`agrees on random tables under ${label}`, () => {
      const next = random(5);
      const tiny: TinyRules = rules;
      for (let trial = 0; trial < 4000; trial++) {
        const seats = 2 + Math.floor(next() * 3);
        const pick = () => Math.floor(next() * rules.numberCount);
        const numbers = Array.from({ length: seats }, pick);
        const stays = Array.from({ length: rules.lapCount }, () => Array.from({ length: seats }, () => next() < 0.5));
        const calls = Array.from({ length: seats }, pick);
        const glanceLap = Array.from({ length: seats }, () => (next() < 0.6 ? null : Math.floor(next() * rules.lapCount)));
        const engine = settleDuel(
          {
            seats,
            numbers,
            plays: stays.map((row, lap) =>
              row.map((stay, seat) => ({ stay, call: lap === rules.lapCount - 1 ? calls[seat] : 0 })),
            ),
            glanceLap,
          },
          rules,
        );
        assert.deepEqual(engine.owed, settleTable(tiny, numbers, stays, calls, glanceLap), `trial ${trial}`);
      }
    });
  }
});
