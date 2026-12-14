/**
 * What a seat knows, derived from its snapshot. On chain a seat's own number never enters its
 * snapshot's `numbers` (it is refused), so after the flip the laps must be resolved from the opened table.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NO_DUEL_PACING, PracticeDuelDriver } from "./practice.ts";
import { seeded } from "./testTables.ts";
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
