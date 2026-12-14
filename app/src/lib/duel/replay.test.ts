/**
 * The replay check: the engine's `owed` against the contract's opened and recorded values.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DUEL, settleDuel, type DuelTable } from "@rules/duel";
import { checkReplay } from "./replay.ts";

const TABLE: DuelTable = {
  seats: 2,
  numbers: [40, 12],
  plays: [
    [{ stay: true, call: 0 }, { stay: true, call: 0 }],
    [{ stay: false, call: 0 }, { stay: true, call: 0 }],
    [{ stay: true, call: 39 }, null],
  ],
  glanceLap: [null, 1],
};

describe("checkReplay", () => {
  const settled = settleDuel(TABLE);

  it("matches when the contract opened what the engine computes", () => {
    const check = checkReplay(TABLE, settled.owed, [true, true], null);
    assert.equal(check.ok, true);
    assert.equal(check.conserved, true);
    assert.deepEqual(check.paid, settled.owed);
    assert.ok(check.seats.every((seat) => seat.matches && seat.recorded === null));
    assert.equal(settled.owed.reduce((a, b) => a + b, 0), 2 * DUEL.escrow);
  });

  it("names the seat whose opened amount differs", () => {
    const tampered = [settled.owed[0]! + 1, settled.owed[1]! - 1];
    const check = checkReplay(TABLE, tampered, [true, true], null);
    assert.equal(check.ok, false);
    assert.equal(check.conserved, true);
    assert.deepEqual(check.seats.map((seat) => seat.matches), [false, false]);
  });

  it("compares what proveDuel recorded too", () => {
    const recorded = { owed: [settled.owed[1]!, settled.owed[0]!], allFunded: true };
    const check = checkReplay(TABLE, settled.owed, [true, true], recorded);
    assert.equal(check.ok, settled.owed[0] === settled.owed[1]);
    const agreeing = checkReplay(TABLE, settled.owed, [true, true], { owed: settled.owed, allFunded: true });
    assert.equal(agreeing.ok, true);
    const fundedDisagrees = checkReplay(TABLE, settled.owed, [true, true], { owed: settled.owed, allFunded: false });
    assert.equal(fundedDisagrees.ok, false);
  });

  it("voids a duel whose escrow did not move: each seat gets back what it put in", () => {
    const check = checkReplay(TABLE, settled.owed, [true, false], null);
    assert.equal(check.ok, true);
    assert.deepEqual(check.paid, [DUEL.escrow, 0]);
  });

  it("reports a malformed table instead of throwing", () => {
    const check = checkReplay({ ...TABLE, numbers: [64, 12] }, settled.owed, [true, true], null);
    assert.equal(check.ok, false);
    assert.equal(check.settlement, null);
    assert.ok(check.error !== null);
  });
});
