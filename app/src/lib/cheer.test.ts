import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALL_EXACT, CALL_NEAR, CALL_NEAR_RANGE } from "@rules";
import { duelCheer, nightCheer } from "./cheer.ts";

describe("nightCheer", () => {
  it("stamps an exact call with the exact prize", () => {
    const cheer = nightCheer({ call: 42, result: "exact", delta: 6 }, 42);
    assert.equal(cheer?.kind, "exact");
    assert.equal(cheer?.title, "Exact!");
    assert.equal(cheer?.pays, `pays ${CALL_EXACT}`);
    assert.match(cheer?.detail ?? "", /43/);
  });

  it("stamps a near call with how far off it was, in shown numbers", () => {
    const cheer = nightCheer({ call: 40, result: "near", delta: -2 }, 42);
    assert.equal(cheer?.kind, "near");
    assert.equal(cheer?.title, `Within ${CALL_NEAR_RANGE}`);
    assert.equal(cheer?.pays, `pays ${CALL_NEAR}`);
    assert.equal(cheer?.detail, "You called 41 and wore 43: 2 off.");
  });

  it("stays quiet for a miss or a missing call", () => {
    assert.equal(nightCheer({ call: 10, result: "miss", delta: -6 }, 42), null);
    assert.equal(nightCheer({ call: null, result: "none", delta: -6 }, 42), null);
  });
});

describe("duelCheer", () => {
  const base = { winners: [0], shares: [2, 0], seat: 0, unit: "chips", others: [] as string[] };

  it("says exact when the winning call hit the number", () => {
    const cheer = duelCheer({ ...base, number: 60, call: 60 });
    assert.equal(cheer?.kind, "exact");
    assert.equal(cheer?.title, "Exact!");
    assert.equal(cheer?.pays, "takes 2 chips");
    assert.match(cheer?.detail ?? "", /called 61 and wore 61/);
  });

  it("names the closest call and a shared pot", () => {
    const cheer = duelCheer({ ...base, winners: [0, 1], shares: [1, 1], unit: "chip", number: 30, call: 33, others: ["The house"] });
    assert.equal(cheer?.kind, "closest");
    assert.equal(cheer?.pays, "takes 1 chip");
    assert.match(cheer?.detail ?? "", /3 off/);
    assert.match(cheer?.detail ?? "", /shared with The house/);
  });

  it("stays quiet when another seat's call was closer, or no call was sent", () => {
    assert.equal(duelCheer({ ...base, winners: [1], number: 30, call: 50 }), null);
    assert.equal(duelCheer({ ...base, number: 30, call: null }), null);
  });
});
