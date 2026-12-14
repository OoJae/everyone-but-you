// node --test "packages/solver/check/*.test.ts"
//
// The independent checker's own tests: the simulator against rows worked out
// by hand from docs/RULES.md, a short differential run against the rules
// engine, and the independent optimum against the figures RESULTS.md publishes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as spec from "./spec-night.ts";
import { Optimum, STAT } from "./optimal.ts";

const here = dirname(fileURLToPath(import.meta.url));

const deal = (gA: number, gB: number, cA: number, cB: number): spec.Deal => ({ gA, gB, cA, cB });
const quiet = deal(0, 1, 0, 0); // two steady low ghosts: both hold, best 1

test("derived constants", () => {
  assert.equal(spec.ESCROW, 20);
  assert.equal(spec.MAX_OWED, 54);
});

test("bolts: raw >= nerve and a skittish coin; a ghost never sees its own number", () => {
  // Room 0, nerve A 24: ghost A sees max(N, gB).
  assert.deepEqual(spec.boltsOf(0, 24, deal(0, 0, 1, 0)), { boltA: true, boltB: false });
  assert.deepEqual(spec.boltsOf(0, 23, deal(0, 0, 1, 0)), { boltA: false, boltB: false });
  assert.deepEqual(spec.boltsOf(0, 24, deal(0, 0, 0, 0)), { boltA: false, boltB: false }, "steady coin holds");
  assert.deepEqual(spec.boltsOf(0, 0, deal(63, 0, 1, 1)), { boltA: false, boltB: true }, "A's own 63 does not scare A");
  assert.deepEqual(spec.boltsOf(0, 0, deal(0, 30, 3, 1)), { boltA: true, boltB: false }, "B's 30 scares A");
  // Nerve B is 56 in every room.
  assert.deepEqual(spec.boltsOf(2, 56, deal(0, 0, 0, 2)), { boltA: false, boltB: true });
  assert.deepEqual(spec.boltsOf(2, 55, deal(0, 0, 0, 2)), { boltA: false, boltB: false });
});

test("every row of the Act table", () => {
  // PASS, both bolted: -ANTE, carry + 3 ANTE.
  assert.deepEqual(spec.resolveRoom(2, 0, true, true, 0, -1, false, 3), { result: "passed", delta: -8, carry: 27 });
  // PASS, someone holds: -ANTE, carry 0.
  assert.deepEqual(spec.resolveRoom(1, 0, true, false, 1, 5, false, 3), { result: "passed", delta: -1, carry: 0 });
  // STAY, nobody holds: won 2 ANTE + carry.
  assert.deepEqual(spec.resolveRoom(2, 0, true, true, 0, -1, true, 6), { result: "won", delta: 22, carry: 0 });
  // STAY, N > best with two holders: 2 ANTE + 2 STAY + carry.
  assert.deepEqual(spec.resolveRoom(2, 40, false, false, 2, 39, true, 3), { result: "won", delta: 23, carry: 0 });
  // STAY, tie: 0, carry unchanged.
  assert.deepEqual(spec.resolveRoom(0, 39, false, false, 2, 39, true, 3), { result: "tied", delta: 0, carry: 3 });
  // STAY, N < best: -(ANTE + STAY).
  assert.deepEqual(spec.resolveRoom(2, 38, false, false, 2, 39, true, 3), { result: "lost", delta: -10, carry: 0 });
});

test("the call table", () => {
  assert.equal(spec.scoreCall(20, 20), 6);
  assert.equal(spec.scoreCall(16, 20), -2);
  assert.equal(spec.scoreCall(24, 20), -2);
  assert.equal(spec.scoreCall(15, 20), -6);
  assert.equal(spec.scoreCall(25, 20), -6);
});

test("a whole night, and expiry under both readings", () => {
  const hidden: spec.Hidden = { n: 10, deals: [quiet, quiet, quiet] };
  // Three STAYs against two steady holders with best 1: won 4, 4, 20; exact call +6.
  const full = spec.settle(hidden, { stays: [true, true, true], calls: [0, 0, 10] });
  assert.equal(full.owed, 20 + 4 + 4 + 20 + 6);
  // Expired after one act: room 0 won 4, rooms 1 and 2 PASS (-1, -8).
  const asWritten = spec.settle(hidden, { stays: [true], calls: [0] }, { expiry: "no call" });
  assert.equal(asWritten.owed, 20 + 4 - 1 - 8);
  assert.equal(asWritten.dealt, 2);
  assert.equal(asWritten.rooms[2].dealt, false);
  const miss = spec.settle(hidden, { stays: [true], calls: [0] }, { expiry: "miss" });
  assert.equal(miss.owed, asWritten.owed - 6);
  // An unfunded night pays nothing whatever it owes.
  assert.equal(spec.settle(hidden, { stays: [true, true, true], calls: [0, 0, 10] }, { funded: false }).paid, 0);
});

test("owed stays within 0 and MAX_OWED over random nights, and both ends are reached", () => {
  const rng = spec.makeRng(99);
  let lo = Infinity;
  let hi = -Infinity;
  // Losing everything and winning everything need specific draws; force some.
  const worst: spec.Hidden = { n: 0, deals: [deal(63, 63, 0, 0), deal(63, 63, 0, 0), deal(63, 63, 0, 0)] };
  const best: spec.Hidden = { n: 63, deals: [deal(0, 1, 0, 0), deal(0, 1, 0, 0), deal(0, 1, 0, 0)] };
  assert.equal(spec.settle(worst, { stays: [true, true, true], calls: [0, 0, 40] }).owed, 0);
  assert.equal(spec.settle(best, { stays: [true, true, true], calls: [0, 0, 63] }).owed, spec.MAX_OWED);
  for (let i = 0; i < 50_000; i++) {
    const h = spec.drawHidden(rng);
    const acted = rng() % 4;
    const stays = Array.from({ length: acted }, () => (rng() & 1) === 1);
    const calls = Array.from({ length: acted }, () => spec.draw(rng, spec.NUMBERS));
    for (const expiry of ["no call", "miss"] as const) {
      const owed = spec.settle(h, { stays, calls }, { expiry }).owed;
      lo = Math.min(lo, owed);
      hi = Math.max(hi, owed);
    }
  }
  assert.ok(lo >= 0 && hi <= spec.MAX_OWED);
});

test("differential run against the rules engine (30,000 nights, every room field, belief, mutants)", () => {
  const run = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(here, "diff.ts"), "--nights", "30000", "--no-exhaustive"],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /AGREE: 0 mismatches/);
});

test("the independent optimum reproduces RESULTS.md", () => {
  const acting = new Optimum("never").value(0, Optimum.start());
  const walkingMiss = new Optimum("miss").value(0, Optimum.start());
  const walkingAsWritten = new Optimum("no call").value(0, Optimum.start());
  const close = (x: number, published: number): boolean => Math.abs(x - published) <= 0.0005;
  assert.ok(close(acting[STAT.value], -0.382), `acting ${acting[STAT.value]}`);
  assert.ok(close(walkingMiss[STAT.value], -0.382), `walking, miss ${walkingMiss[STAT.value]}`);
  assert.equal(walkingMiss[STAT.walk], 0, "with a missing call scored as a miss, walking never pays");
  assert.ok(close(walkingAsWritten[STAT.value], 1.581), `walking, as written ${walkingAsWritten[STAT.value]}`);
  // Targets 5a and 5b, published to a tenth of a percent.
  assert.ok(close(walkingMiss[STAT.exact], 0.084), `exact ${walkingMiss[STAT.exact]}`);
  assert.ok(close(walkingMiss[STAT.near], 0.529), `near ${walkingMiss[STAT.near]}`);
});
