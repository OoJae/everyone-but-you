/**
 * The practice table against the house bot: full games settle exactly as the rules engine says, and the
 * seat is never handed anything the access list would refuse it.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DUEL, botPlay, glanceBit, settleDuel } from "@rules/duel";
import { NO_DUEL_PACING, PracticeDuelDriver, type Draw } from "./practice.ts";
import { seeded } from "./testTables.ts";
import type { DuelStage } from "./types.ts";
import { seatKnowledge } from "./view.ts";

/** A draw that records every value it hands out, so a test can see the numbers that were dealt. */
function recording(draw: Draw): { draw: Draw; values: number[] } {
  const values: number[] = [];
  return {
    values,
    draw: (range) => {
      const value = draw(range);
      values.push(value);
      return value;
    },
  };
}

describe("PracticeDuelDriver", () => {
  it("plays whole tables against the house and settles them like the engine, for every seat count", async () => {
    const source = seeded(21);
    for (let round = 0; round < 120; round += 1) {
      const seats = 2 + (round % 3);
      const dealt = recording(source);
      const driver = new PracticeDuelDriver({ draw: dealt.draw, pacing: NO_DUEL_PACING });
      assert.equal(await driver.open(seats), 0n);
      const numbers = dealt.values.slice(0, seats);
      const plays: { stay: boolean; call: number }[] = [];
      const glanceIn = source(4); // 3 means never

      for (let lap = 0; lap < DUEL.lapCount; lap += 1) {
        const before = driver.snapshot();
        assert.equal(before.facts?.status, "playing");
        assert.equal(before.facts?.lap, lap);
        // The house has already sealed: only seat 0 is still to play.
        assert.deepEqual(seatKnowledge(before).waiting, [0]);
        // Seat 0 sees every number but its own, and nothing of this lap's choices.
        assert.equal(before.numbers[0], null);
        for (let seat = 1; seat < seats; seat += 1) assert.equal(before.numbers[seat], numbers[seat]);
        assert.ok(before.stays[lap]!.every((stay) => stay === null));

        if (glanceIn === lap) {
          await driver.glance();
          assert.equal(driver.snapshot().glance, glanceBit(numbers[0]!));
        }
        const play = { stay: source(2) === 0, call: lap === DUEL.lapCount - 1 ? source(64) : 0 };
        plays.push(play);
        await driver.play(play.stay, play.call);

        // The lap closed: every seat's choice is now known to seat 0, the house's from `botPlay`.
        const after = driver.snapshot();
        assert.equal(after.stays[lap]![0], play.stay);
        for (let seat = 1; seat < seats; seat += 1) {
          const seen = numbers.filter((_, other) => other !== seat);
          assert.equal(after.stays[lap]![seat], botPlay(lap, seen).stay);
        }
      }

      assert.equal(driver.snapshot().facts?.status, "settling");
      await driver.settle();
      const flip = await driver.flip();
      const expected = settleDuel({
        seats,
        numbers,
        plays: [0, 1, 2].map((lap) =>
          Array.from({ length: seats }, (_, seat) => {
            if (seat === 0) return plays[lap]!;
            const play = botPlay(lap, numbers.filter((_, other) => other !== seat));
            return { stay: play.stay, call: lap === 2 ? play.call : 0 };
          }),
        ),
        glanceLap: Array.from({ length: seats }, (_, seat) => (seat === 0 && glanceIn < 3 ? glanceIn : null)),
      });
      assert.deepEqual(flip.table.numbers, numbers);
      assert.deepEqual(flip.owed, expected.owed, `round ${round}`);
      assert.equal(flip.funded === null, seats !== 2);

      const knowledge = seatKnowledge(driver.snapshot());
      assert.equal(knowledge.replay?.ok, true);
      // The lap views agree with the engine on every pot, and the true number was never ruled out.
      knowledge.laps.forEach((view, lap) => assert.equal(view.pot, expected.laps[lap]!.pot));
      assert.equal(knowledge.mask[numbers[0]!], true, `round ${round}: the read ruled out the truth`);
    }
  });

  it("passes the stages a chain table goes through", async () => {
    const stages: DuelStage["kind"][] = [];
    const driver = new PracticeDuelDriver({ draw: seeded(1), sleep: async () => undefined });
    await driver.open(2, (stage) => stages.push(stage.kind));
    await driver.play(true, 0, (stage) => stages.push(stage.kind));
    assert.deepEqual(stages, ["sending", "decrypting", "sealing", "sending", "decrypting"]);
  });

  it("uses the glance and the Show once each, and refuses what the rules refuse", async () => {
    const driver = new PracticeDuelDriver({ draw: seeded(5), pacing: NO_DUEL_PACING });
    await assert.rejects(driver.play(true, 0), /not being played/);
    await assert.rejects(driver.open(5), RangeError);
    await driver.open(3);
    await assert.rejects(driver.open(2), /already open/);
    await assert.rejects(driver.sit(), /full/);
    await assert.rejects(driver.show(0), RangeError);
    await driver.show(2);
    assert.equal(driver.snapshot().facts?.showTarget[0], 2);
    await assert.rejects(driver.show(1), /already used your Show/);
    await driver.glance();
    await assert.rejects(driver.glance(), /already used your glance/);
    await driver.play(false, 0);
    await assert.rejects(driver.settle(), /not waiting to be settled/);
    await assert.rejects(driver.flip(), /Settle the table/);
    const answer = await driver.askOwn();
    assert.equal(answer.refused, true);
    assert.equal((await driver.prove()).status, "failed");
  });

  it("counts a seat that never played as passing when the lap is closed for it", async () => {
    const driver = new PracticeDuelDriver({ draw: seeded(9), pacing: NO_DUEL_PACING });
    await driver.open(2);
    await driver.closeLap();
    const snapshot = driver.snapshot();
    assert.equal(snapshot.stays[0]![0], false);
    assert.equal(snapshot.facts?.actedMasks[0], 0b10);
  });

  it("notifies subscribers on every change", async () => {
    const driver = new PracticeDuelDriver({ draw: seeded(2), pacing: NO_DUEL_PACING });
    let calls = 0;
    const stop = driver.subscribe(() => {
      calls += 1;
    });
    const first = driver.snapshot();
    await driver.open(2);
    assert.ok(calls > 0);
    assert.notEqual(driver.snapshot(), first);
    stop();
    const count = calls;
    await driver.play(true, 0);
    assert.equal(calls, count);
  });
});
