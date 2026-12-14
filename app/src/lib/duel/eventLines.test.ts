import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duelEventLine } from "./eventLines.ts";

describe("event lines", () => {
  it("shows seats and laps from 1", () => {
    assert.equal(duelEventLine({ name: "Played", args: { id: 3n, lap: 2, seat: 0 } }), "Seat 1 sealed a play in lap 3");
    assert.equal(duelEventLine({ name: "Shown", args: { id: 3n, seat: 1, target: 0 } }), "Seat 2 showed seat 1 its own number");
    assert.equal(duelEventLine({ name: "Glanced", args: { id: 3n, seat: 3, lap: 0 } }), "Seat 4 glanced in lap 1");
  });

  it("names the seats that played in a closed lap", () => {
    assert.equal(duelEventLine({ name: "LapClosed", args: { lap: 0, actedMask: 0b101 } }), "Lap 1 closed; played: seats 1, 3");
    assert.equal(duelEventLine({ name: "LapClosed", args: { lap: 1, actedMask: 0 } }), "Lap 2 closed; played: nobody");
    assert.equal(duelEventLine({ name: "LapClosed", args: { lap: 2, actedMask: 2 } }), "Lap 3 closed; played: seat 2");
  });

  it("says what kind of table was opened", () => {
    assert.equal(duelEventLine({ name: "TableOpened", args: { seats: 2, staked: true } }), "Opened: 2 seats, staked in chips");
    assert.equal(duelEventLine({ name: "TableOpened", args: { seats: 4, staked: false } }), "Opened: 4 seats, for points");
  });
});
