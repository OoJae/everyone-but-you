import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  closedLaps,
  factsFromInfo,
  inMask,
  isLive,
  lapExpired,
  maskCount,
  NONE,
  seatOf,
  seatsIn,
  waitingSeats,
  type RawTableInfo,
} from "./facts.ts";

const A = "0xAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAa";
const B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const ZERO = "0x0000000000000000000000000000000000000000";

function info(overrides: Partial<RawTableInfo> = {}): RawTableInfo {
  return {
    players: [A, B, ZERO, ZERO],
    seats: 2,
    filled: 2,
    staked: true,
    status: 1,
    lap: 1,
    openedAt: 1_700_000_000,
    deadline: 1_700_000_600,
    playedMask: 0b01,
    actedMasks: [0b11, 0, 0],
    glanceLap: [0, NONE, NONE, NONE],
    showTarget: [NONE, 0, NONE, NONE],
    proven: false,
    owed: [0, 0, 0, 0],
    allFunded: false,
    ...overrides,
  };
}

describe("factsFromInfo", () => {
  it("keeps only the seats that exist and turns 255 into null", () => {
    const facts = factsFromInfo(5n, info());
    assert.equal(facts.id, 5n);
    assert.deepEqual(facts.players, [A, B]);
    assert.equal(facts.status, "playing");
    assert.deepEqual(facts.glanceLap, [0, null]);
    assert.deepEqual(facts.showTarget, [null, 0]);
    assert.deepEqual(facts.owed, [0, 0]);
    assert.deepEqual(facts.actedMasks, [3, 0, 0]);
  });

  it("marks seats nobody has taken", () => {
    const facts = factsFromInfo(1n, info({ seats: 4, filled: 2, status: 0 }));
    assert.deepEqual(facts.players, [A, B, null, null]);
    assert.equal(facts.status, "filling");
  });

  it("refuses a status the interface does not have", () => {
    assert.throws(() => factsFromInfo(1n, info({ status: 9 })), RangeError);
  });
});

describe("masks and seats", () => {
  it("reads bits as seats", () => {
    assert.equal(inMask(0b101, 0), true);
    assert.equal(inMask(0b101, 1), false);
    assert.deepEqual(seatsIn(0b1011, 4), [0, 1, 3]);
    assert.equal(maskCount(0b1011), 3);
    assert.equal(maskCount(0), 0);
  });

  it("finds a guest's seat whatever the address case", () => {
    const facts = factsFromInfo(1n, info());
    assert.equal(seatOf(facts, B.toLowerCase()), 1);
    assert.equal(seatOf(facts, "0x1111111111111111111111111111111111111111"), null);
    assert.equal(seatOf(facts, null), null);
  });

  it("lists closed laps and the seats still to play", () => {
    const playing = factsFromInfo(1n, info());
    assert.deepEqual(closedLaps(playing), [0]);
    assert.deepEqual(waitingSeats(playing), [1]);
    assert.deepEqual(closedLaps(factsFromInfo(1n, info({ status: 2, lap: 3 }))), [0, 1, 2]);
    assert.deepEqual(closedLaps(factsFromInfo(1n, info({ status: 0, lap: 0 }))), []);
    assert.deepEqual(waitingSeats(factsFromInfo(1n, info({ status: 3 }))), []);
  });

  it("knows when the lap clock has run out and when a table is still live", () => {
    const facts = factsFromInfo(1n, info());
    assert.equal(lapExpired(facts, 1_700_000_599), false);
    assert.equal(lapExpired(facts, 1_700_000_600), true);
    assert.equal(isLive(facts), true);
    assert.equal(isLive(factsFromInfo(1n, info({ status: 3 }))), false);
    assert.equal(isLive(factsFromInfo(1n, info({ status: 4 }))), false);
    assert.equal(isLive(null), false);
  });
});
