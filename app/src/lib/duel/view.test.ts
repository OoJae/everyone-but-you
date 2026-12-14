/**
 * What a seat knows, derived from its snapshot. On chain a seat's own number never enters its
 * snapshot's `numbers` (it is refused), so after the flip the laps must be resolved from the opened table.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NO_DUEL_PACING, PracticeDuelDriver } from "./practice.ts";
import { seeded } from "./testTables.ts";
import { rememberHouse } from "./house.ts";
import { seatKnowledge } from "./view.ts";

describe("seatKnowledge after the flip", () => {
  it("resolves every lap from the opened numbers, even when the seat's own number was never decrypted", async () => {
    const source = seeded(7);
    for (let round = 0; round < 40; round += 1) {
      const driver = new PracticeDuelDriver({ draw: source, pacing: NO_DUEL_PACING });
      await driver.open(2 + (round % 3));
      for (let lap = 0; lap < 3; lap += 1) await driver.play(true, lap === 2 ? source(64) : 0);
      await driver.settle();
      await driver.flip();
      const snapshot = driver.snapshot();
      // As the chain driver publishes it: the seat's own number stays null.
      const chainLike = { ...snapshot, numbers: snapshot.numbers.map((value, seat) => (seat === snapshot.me ? null : value)) };
      const knowledge = seatKnowledge(chainLike);
      assert.equal(knowledge.laps.length, 3);
      for (const lap of knowledge.laps) {
        assert.notEqual(lap.outcome?.kind, "sealed", `lap ${lap.lap} should be resolved after the flip`);
      }
      assert.ok(knowledge.replay?.ok);
    }
  });
});

describe("seatKnowledge on chain against the house", () => {
  const HOUSE = "0x00000000000000000000000000000000000000Aa";
  const PERSON = "0x00000000000000000000000000000000000000Bb";
  const ME = "0x00000000000000000000000000000000000000Cc";

  async function stayedOnce(opponent: string) {
    const driver = new PracticeDuelDriver({ draw: seeded(3), pacing: NO_DUEL_PACING });
    await driver.open(2);
    await driver.play(true, 0);
    const snapshot = driver.snapshot();
    const facts = snapshot.facts!;
    // As the chain driver would publish it: real addresses, and the other seat stayed in lap 1.
    const stays = snapshot.stays.map((row, lap) => row.map((value, seat) => (lap === 0 && seat !== snapshot.me ? true : value)));
    const players = facts.players.map((_, seat) => (seat === snapshot.me ? ME : opponent));
    return seatKnowledge({ ...snapshot, mode: "chain", stays, facts: { ...facts, players } } as typeof snapshot);
  }

  it("narrows the seat's number with the house's public rule", async () => {
    rememberHouse([HOUSE]);
    const knowledge = await stayedOnce(HOUSE);
    assert.deepEqual(knowledge.bounds, [{ lap: 0, atMost: 58 }]);
    assert.equal(knowledge.mask.filter(Boolean).length, 59);
  });

  it("reads nothing into a person's stay", async () => {
    const knowledge = await stayedOnce(PERSON);
    assert.deepEqual(knowledge.bounds, []);
    assert.equal(knowledge.mask.filter(Boolean).length, 64);
  });
});
