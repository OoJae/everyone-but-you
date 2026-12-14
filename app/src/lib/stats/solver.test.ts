import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { bolts, NUMBER_COUNT, ROOM_COUNT } from "@rules";
import { exactBoltOdds } from "./compute.ts";
import {
  BLIND_CALL,
  SOLVER_BOLT_RATE,
  SOLVER_BOLT_RATE_ALL,
  SOLVER_CALL,
  SOLVER_CALL_CHIPS,
  SOLVER_ROOMS,
  SOLVER_STRATEGIES,
} from "./solver.ts";

const RESULTS = readFileSync(new URL("../../../../packages/solver/RESULTS.md", import.meta.url), "utf8");
const lines = RESULTS.split("\n");

/**
 * The cells of the first table row of RESULTS.md whose first cell is `first` (bold or not), searching
 * from the first line that contains `after`.
 */
function row(first: string, after = ""): string[] {
  const start = lines.findIndex((line) => line.includes(after));
  assert.ok(start >= 0, `RESULTS.md has no line containing "${after}"`);
  const found = lines.slice(start).find((line) => {
    const cells = line.split("|").map((cell) => cell.trim());
    return cells[1] === first || cells[1] === `**${first}**`;
  });
  assert.ok(found, `RESULTS.md has no row starting with "${first}"`);
  return found
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim().replaceAll("**", ""));
}

const pct = (cell: string | undefined) => Number(cell?.replace("%", "")) / 100;

describe("the solver's figures", () => {
  it("are the ones in packages/solver/RESULTS.md", () => {
    for (const strategy of SOLVER_STRATEGIES) {
      assert.equal(Number(row(strategy.name)[1]), strategy.chips, strategy.name);
    }
    const optimal = row("optimal");
    assert.deepEqual(
      optimal.slice(2, 6).map(Number),
      [...SOLVER_ROOMS.map((room) => room.chips), SOLVER_CALL_CHIPS],
      "optimal rooms and call",
    );
    for (let room = 0; room < ROOM_COUNT; room += 1) {
      const cells = row(String(room), "The optimal player's rooms:");
      assert.equal(pct(cells[1]), SOLVER_BOLT_RATE[room as 0 | 1 | 2], `room ${room} bolts`);
      assert.equal(pct(cells[2]), SOLVER_ROOMS[room as 0 | 1 | 2].stays, `room ${room} stays`);
    }
    assert.equal(pct(row("6", "## Targets")[2]), SOLVER_BOLT_RATE_ALL, "target 6");
    assert.equal(pct(row("5a", "## Targets")[2]), SOLVER_CALL.exact, "target 5a");
    assert.equal(pct(row("5b", "## Targets")[2]), SOLVER_CALL.withinNear, "target 5b");
  });

  it("give the blind call's chances, which match the solver's blind call of -5.313", () => {
    assert.equal(BLIND_CALL.exact, 1 / 64);
    assert.equal(BLIND_CALL.withinNear, 9 / 64);
    // Exact pays 12, near pays 4, the fee is 6.
    const chips = 12 * BLIND_CALL.exact + 4 * (BLIND_CALL.withinNear - BLIND_CALL.exact) - 6;
    assert.equal(chips.toFixed(3), "-5.313");
  });
});

describe("exactBoltOdds", () => {
  it("agrees with the rules engine over every number, ghost and coin class", () => {
    const odds = exactBoltOdds();
    for (let room = 0; room < ROOM_COUNT; room += 1) {
      // A coin of 0 (one value in 4) is steady; any other (three in 4) is skittish.
      let a = 0;
      let b = 0;
      let any = 0;
      let total = 0;
      for (let own = 0; own < NUMBER_COUNT; own += 1) {
        for (let ghostA = 0; ghostA < NUMBER_COUNT; ghostA += 1) {
          for (let ghostB = 0; ghostB < NUMBER_COUNT; ghostB += 1) {
            for (const [coinA, weightA] of [[0, 1], [1, 3]] as const) {
              for (const [coinB, weightB] of [[0, 1], [1, 3]] as const) {
                const weight = weightA * weightB;
                const flags = bolts(room, own, { ghostA, ghostB, coinA, coinB });
                total += weight;
                if (flags.boltA) a += weight;
                if (flags.boltB) b += weight;
                if (flags.boltA || flags.boltB) any += weight;
              }
            }
          }
        }
      }
      const exact = odds[room];
      assert.ok(exact);
      assert.ok(Math.abs(exact.a - a / total) < 1e-12, `room ${room} ghost A`);
      assert.ok(Math.abs(exact.b - b / total) < 1e-12, `room ${room} ghost B`);
      assert.ok(Math.abs(exact.any - any / total) < 1e-12, `room ${room} any`);
    }
  });

  it("rounds to the solver's published bolt rates", () => {
    const odds = exactBoltOdds();
    odds.forEach((room, index) => assert.equal(room.any.toFixed(3), SOLVER_BOLT_RATE[index as 0 | 1 | 2].toFixed(3)));
    const all = odds.reduce((total, room) => total + room.any, 0) / odds.length;
    assert.equal(all.toFixed(3), SOLVER_BOLT_RATE_ALL.toFixed(3));
  });
});
