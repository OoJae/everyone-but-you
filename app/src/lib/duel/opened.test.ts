/**
 * The opened values' layout follows docs/DUEL.md, and decoding them gives back exactly the table the
 * rules engine settled.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DUEL, payouts, settleDuel, type DuelTable } from "@rules/duel";
import { decodeOpened, openedLabel, openedLayout, OpenedValuesError, type OpenedEntry } from "./opened.ts";
import { checkReplay } from "./replay.ts";
import { actedMasksOf, randomTable, seeded } from "./testTables.ts";

/** The words a contract would open for `table`, in layout order. */
function wordsFor(table: DuelTable, owed: readonly number[], funded: readonly boolean[] | null): bigint[] {
  const facts = { seats: table.seats, staked: table.seats === 2, actedMasks: actedMasksOf(table) };
  return openedLayout(facts).map((entry: OpenedEntry) => {
    switch (entry.kind) {
      case "number":
        return BigInt(table.numbers[entry.seat]!);
      case "stay":
        return table.plays[entry.lap]![entry.seat]!.stay ? 1n : 0n;
      case "call":
        return BigInt(table.plays[DUEL.lapCount - 1]![entry.seat]!.call);
      case "owed":
        return BigInt(owed[entry.seat]!);
      case "funded":
        return funded![entry.seat]! ? 1n : 0n;
    }
  });
}

describe("openedLayout", () => {
  it("lists numbers, the stays that exist, the last lap's calls, owed and funded, in order", () => {
    const layout = openedLayout({ seats: 2, staked: true, actedMasks: [0b11, 0b01, 0b10] });
    assert.deepEqual(layout.map(openedLabel), [
      "number, seat 1",
      "number, seat 2",
      "stay, lap 1, seat 1",
      "stay, lap 1, seat 2",
      "stay, lap 2, seat 1",
      "stay, lap 3, seat 2",
      "call, seat 2",
      "owed, seat 1",
      "owed, seat 2",
      "funded, seat 1",
      "funded, seat 2",
    ]);
  });

  it("opens no funded bits at a party table", () => {
    const layout = openedLayout({ seats: 4, staked: false, actedMasks: [0b1111, 0b1111, 0b1111] });
    assert.equal(layout.length, 4 + 12 + 4 + 4);
    assert.equal(layout.some((entry) => entry.kind === "funded"), false);
  });
});

describe("decodeOpened", () => {
  it("gives back the table, the owed and the funded bits, over many random tables", () => {
    const draw = seeded(3);
    for (let round = 0; round < 300; round += 1) {
      const table = randomTable(draw);
      const settled = settleDuel(table);
      const staked = table.seats === 2;
      const funded = staked ? [draw(5) !== 0, draw(5) !== 0] : null;
      const facts = { seats: table.seats, staked, actedMasks: actedMasksOf(table), glanceLap: table.glanceLap };
      const decoded = decodeOpened(wordsFor(table, settled.owed, funded), facts);
      assert.deepEqual(decoded.table, table, `round ${round}`);
      assert.deepEqual(decoded.owed, settled.owed);
      assert.deepEqual(decoded.funded, funded);

      const check = checkReplay(decoded.table, decoded.owed, decoded.funded, null);
      assert.equal(check.ok, true, `round ${round}`);
      assert.deepEqual(check.paid, funded === null ? null : payouts(settled.owed, funded));
    }
  });

  it("refuses the wrong count and values out of range", () => {
    const facts = { seats: 2, staked: true, actedMasks: [0b11, 0b11, 0b11], glanceLap: [null, null] };
    const good = [5n, 6n, 1n, 0n, 1n, 1n, 0n, 0n, 10n, 20n, 24n, 24n, 1n, 1n];
    assert.equal(good.length, openedLayout(facts).length);
    assert.doesNotThrow(() => decodeOpened(good, facts));
    assert.throws(() => decodeOpened(good.slice(1), facts), OpenedValuesError);
    const badNumber = [...good];
    badNumber[0] = 64n;
    assert.throws(() => decodeOpened(badNumber, facts), /number, seat 1 is 64/);
    const badStay = [...good];
    badStay[2] = 2n;
    assert.throws(() => decodeOpened(badStay, facts), /not a yes or no/);
    const badOwed = [...good];
    badOwed[10] = 49n;
    assert.throws(() => decodeOpened(badOwed, facts), /owed, seat 1 is 49/);
  });
});
