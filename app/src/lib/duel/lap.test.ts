/**
 * What a seat works out about the laps must agree with the rules engine wherever the seat can know it,
 * and must never claim to know what depends on its own number.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DUEL, DUEL_BOT, settleDuel, type DuelTable } from "@rules/duel";
import { callPotBase, candidateOdds, houseBound, houseRule, lapViews, ownMask, potSentence, type LapInput } from "./lap.ts";
import { randomTable, seeded } from "./testTables.ts";

/** What seat `me` may know of a settled table: every other number and every closed lap's choices. */
function seatInput(table: DuelTable, me: number, over = true): LapInput {
  return {
    seats: table.seats,
    lap: over ? 3 : 0,
    over,
    glanceLap: table.glanceLap,
    stays: table.plays.map((row) => row.map((play) => play !== null && play.stay)),
    numbers: table.numbers.map((number, seat) => (seat === me ? null : number)),
  };
}

describe("lapViews against the rules engine", () => {
  it("knows every pot and carry, and every result it can know, over many random tables", () => {
    const draw = seeded(7);
    for (let round = 0; round < 400; round += 1) {
      const table = randomTable(draw);
      const settled = settleDuel(table);
      for (let me = 0; me < table.seats; me += 1) {
        const views = lapViews(seatInput(table, me));
        assert.equal(views.length, DUEL.lapCount);
        views.forEach((view, lap) => {
          const engine = settled.laps[lap]!;
          assert.equal(view.pot, engine.pot, `round ${round} seat ${me} lap ${lap} pot`);
          assert.equal(view.carryOut, engine.carryOut, `round ${round} seat ${me} lap ${lap} carry`);
          assert.deepEqual(view.stayed, engine.stayed);
          const outcome = view.outcome!;
          if (engine.winners.length === 0) {
            assert.equal(outcome.kind, "rolled");
          } else if (outcome.kind === "won") {
            assert.deepEqual(outcome.winners, engine.winners);
            assert.deepEqual(outcome.shares, engine.shares);
          } else {
            // Sealed only when the seat itself stayed with someone: its own number decides.
            assert.equal(outcome.kind, "sealed");
            assert.ok(engine.stayed[me], "a seat that passed can always see who won");
            assert.ok(engine.stayed.filter(Boolean).length >= 2, "a lone stayer takes the pot outright");
            if (outcome.kind === "sealed") assert.deepEqual(outcome.unknown, [me]);
          }
        });
        assert.equal(callPotBase(views, table.seats), settled.call.pot);
      }
    }
  });

  it("knows the pot of a lap before anyone has stayed", () => {
    const input: LapInput = {
      seats: 3,
      lap: 1,
      over: false,
      glanceLap: [1, null, 0],
      stays: [[false, false, false], [null, null, null], [null, null, null]],
      numbers: [null, 10, 20],
    };
    const views = lapViews(input);
    assert.equal(views.length, 2);
    // Lap 0: three antes of 1 and seat 2's glance of 4, nobody stayed: 7 rolls on.
    assert.equal(views[0]!.pot, 7);
    assert.equal(views[0]!.carryOut, 7);
    // Lap 1 is open: carry 7 + antes 3 × 1 + seat 0's glance 4.
    const open = views[1]!;
    assert.equal(open.closed, false);
    assert.equal(open.base, 14);
    assert.equal(open.pot, null);
    assert.equal(potSentence(open, 3), "carry 7 + antes 3 × 1 + glance 4 = 14");
    assert.equal(potSentence(views[0]!, 3), "antes 3 × 1 + glance 4 = 7");
  });

  it("does not guess a carry it cannot read", () => {
    const views = lapViews({
      seats: 2,
      lap: 2,
      over: false,
      glanceLap: [null, null],
      stays: [[null, true], [false, false], [null, null]],
      numbers: [null, 5],
    });
    assert.equal(views[0]!.pot, null);
    assert.equal(views[0]!.carryOut, null);
    assert.equal(views[1]!.base, null);
    assert.match(potSentence(views[1]!, 2), /Not known/);
  });
});

describe("what a seat knows of its own number", () => {
  it("narrows by the glance, a Show and the house's tells", () => {
    assert.equal(ownMask(null, null, []).filter(Boolean).length, 64);
    assert.equal(ownMask(true, null, []).filter(Boolean).length, 64 - DUEL.glanceLine);
    assert.deepEqual(
      ownMask(false, 40, []).map((possible, raw) => (possible ? raw : -1)).filter((raw) => raw >= 0),
      [40],
    );
    const bounded = ownMask(null, null, [{ lap: 0, atMost: 31 }, { lap: 1, above: 20 }]);
    assert.deepEqual(bounded.map((possible, raw) => (possible ? raw : -1)).filter((raw) => raw >= 0), Array.from({ length: 11 }, (_, i) => 21 + i));
  });

  it("ignores bounds that leave nothing possible", () => {
    const mask = ownMask(true, null, [{ lap: 0, atMost: 10 }]);
    assert.equal(mask.filter(Boolean).length, 64 - DUEL.glanceLine);
  });

  it("spreads the odds evenly over what is possible", () => {
    const odds = candidateOdds(ownMask(true, null, []));
    assert.ok(Math.abs(odds.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    assert.equal(odds[0], 0);
    assert.equal(odds[63], 1 / 32);
    assert.deepEqual(candidateOdds([false, false]), [0, 0]);
  });

  it("reads the house's choice only when the human's number decided it", () => {
    const [t0] = DUEL_BOT.stayAtOrBelow;
    assert.deepEqual(houseBound(0, true, []), { lap: 0, atMost: t0 });
    assert.deepEqual(houseBound(0, false, [3]), { lap: 0, above: t0 });
    // Another number the house sees is already over its line: it passes whatever the human holds.
    assert.equal(houseBound(0, false, [63]), null);
    assert.equal(houseBound(5, true, []), null);
  });

  it("states the house's rule for each lap before it is played, on the shown scale", () => {
    DUEL_BOT.stayAtOrBelow.forEach((threshold, lap) => {
      assert.match(houseRule(lap, 2) ?? "", new RegExp(`yours, is ${threshold + 1} or lower`));
      assert.match(houseRule(lap, 3) ?? "", new RegExp(`each house seat stays if the highest number it sees is ${threshold + 1} or lower`));
    });
    assert.equal(houseRule(0, 2, [58]), "House rule this lap: the house stays if the number it sees, yours, is 59 or lower, and passes otherwise.");
    assert.equal(houseRule(DUEL.lapCount, 2), null);
  });

  it("never rules out the true number when the bot is the one choosing", () => {
    const draw = seeded(11);
    for (let round = 0; round < 500; round += 1) {
      const human = draw(64);
      const other = draw(64);
      const bounds = [0, 1, 2].flatMap((lap) => {
        const stayed = Math.max(human, other) <= (DUEL_BOT.stayAtOrBelow[lap] ?? 0);
        const bound = houseBound(lap, stayed, [other]);
        return bound === null ? [] : [bound];
      });
      assert.equal(ownMask(null, null, bounds)[human], true);
    }
  });
});
