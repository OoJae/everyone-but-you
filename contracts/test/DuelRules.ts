import { expect } from "chai";

import type { DuelRulesHarness } from "../types";
import { NONE, type PlainTable, RULES, type RulesTable, deployRules, plainToRules, randomTable } from "./helpers/duel";
import { Random, SEED } from "./helpers/random";

/**
 * `DuelRules`, the plain Solidity replay that `Duel.proveDuel` runs, held to docs/DUEL.md: its constants, the
 * split, the payout rule, hand-settled tables, the bounds and the conservation of chips over thousands of
 * random tables, and every malformed input. `test/DuelDifferential.ts` holds it to the encrypted Duel and to
 * the rules engine.
 */
describe(`DuelRules (TEST_SEED=${SEED})`, function () {
  let rules: DuelRulesHarness;

  const STAY = { stay: true, call: 0 };
  const PASS = { stay: false, call: 0 };

  /** The plain split of docs/DUEL.md, written out once more for the exhaustive comparison. */
  function referenceSplit(pot: number, mask: number, seats: number): number[] {
    const winners = [...Array(seats).keys()].filter((seat) => (mask >> seat) & 1);
    const shares = [0, 0, 0, 0];
    if (winners.length === 0) return shares;
    const share = Math.floor(pot / winners.length);
    for (const seat of winners) shares[seat] = share;
    shares[winners[0]] += pot - share * winners.length;
    return shares;
  }

  async function owedOf(table: PlainTable): Promise<number[]> {
    const settled = await rules.replay(plainToRules(table));
    return settled.owed.slice(0, table.seats).map(Number);
  }

  before(async function () {
    rules = await deployRules();
  });

  describe("constants", function () {
    it("are the values of docs/DUEL.md, with the escrow the most a seat can put in", async function () {
      const c = await rules.constants();
      expect(Number(c.numberCount)).to.equal(RULES.numberCount);
      expect(Number(c.lapCount)).to.equal(RULES.lapCount);
      expect([Number(c.minSeats), Number(c.maxSeats)]).to.deep.equal([RULES.minSeats, RULES.maxSeats]);
      expect(c.ante.map(Number)).to.deep.equal([...RULES.ante]);
      expect(c.stay.map(Number)).to.deep.equal([...RULES.stay]);
      expect([Number(c.glanceCost), Number(c.glanceLine), Number(c.callAnte)]).to.deep.equal([
        RULES.glanceCost,
        RULES.glanceLine,
        RULES.callAnte,
      ]);
      expect([Number(c.lapSeconds), Number(c.fillSeconds), Number(c.missingCall)]).to.deep.equal([
        RULES.lapSeconds,
        RULES.fillSeconds,
        RULES.missingCall,
      ]);
      const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
      expect(Number(c.escrow)).to.equal(sum(RULES.ante) + sum(RULES.stay) + RULES.glanceCost + RULES.callAnte);
      expect(Number(c.escrow)).to.equal(RULES.escrow);
      // Every amount of a full table fits in 8 bits, so the Duel can compute in euint8.
      expect(RULES.maxSeats * RULES.escrow).to.be.lessThan(256);
    });

    it("has one ante and one stay per lap, and no fourth lap", async function () {
      for (let lap = 0; lap < 3; lap++) {
        expect(Number(await rules.ante(lap))).to.equal(RULES.ante[lap]);
        expect(Number(await rules.stay(lap))).to.equal(RULES.stay[lap]);
      }
      await expect(rules.ante(3)).to.be.revertedWithCustomError(rules, "InvalidLap").withArgs(3);
      await expect(rules.stay(255)).to.be.revertedWithCustomError(rules, "InvalidLap").withArgs(255);
    });
  });

  describe("split", function () {
    it("gives each winner the floor and the lowest winner the remainder, for every pot and every set of winners", async function () {
      for (let seats = RULES.minSeats; seats <= RULES.maxSeats; seats++) {
        for (let mask = 0; mask < 1 << seats; mask++) {
          for (const pot of [0, 1, 2, 3, 4, 5, 6, 7, 11, 13, 22, 31, 32, 47, 63, 64]) {
            const shares = (await rules.split(pot, mask, seats)).map(Number);
            expect(shares, `pot ${pot}, winners ${mask.toString(2)}, ${seats} seats`).to.deep.equal(
              referenceSplit(pot, mask, seats),
            );
            if (mask !== 0) expect(shares.reduce((a, b) => a + b, 0)).to.equal(pot);
          }
        }
      }
    });
  });

  describe("payout", function () {
    it("pays what is owed when every escrow moved, the escrow back to a funded seat otherwise, and nothing else", async function () {
      for (const owed of [0, 9, 16, 32]) {
        expect(Number(await rules.payout(owed, true, true))).to.equal(owed);
        expect(Number(await rules.payout(owed, true, false))).to.equal(RULES.escrow);
        expect(Number(await rules.payout(owed, false, false))).to.equal(0);
      }
    });
  });

  describe("replay", function () {
    it("settles a table lap by lap: pots, stayers, winners, shares, carries and the call pot", async function () {
      // Seats 0 and 1 both stay on 20 in lap 0 and split 10 (seat 1 glanced); nobody plays lap 1, so its 2
      // carry into lap 2, which seat 0 takes alone; seat 1's call is the nearer.
      const table: PlainTable = {
        seats: 2,
        numbers: [20, 20],
        plays: [
          [STAY, STAY],
          [null, null],
          [
            { stay: true, call: 25 },
            { stay: false, call: 19 },
          ],
        ],
        glanceLap: [null, 0],
      };
      const settled = await rules.replay(plainToRules(table));
      const lap = (k: number) => settled.laps[k];

      expect([lap(0).pot, lap(0).stayedMask, lap(0).winnerMask, lap(0).carryOut].map(Number)).to.deep.equal([
        10, 3, 3, 0,
      ]);
      expect(lap(0).shares.map(Number)).to.deep.equal([5, 5, 0, 0]);
      expect([lap(1).pot, lap(1).stayedMask, lap(1).winnerMask, lap(1).carryOut].map(Number)).to.deep.equal([
        2, 0, 0, 2,
      ]);
      expect(lap(1).shares.map(Number)).to.deep.equal([0, 0, 0, 0]);
      expect([lap(2).pot, lap(2).stayedMask, lap(2).winnerMask, lap(2).carryOut].map(Number)).to.deep.equal([
        20, 1, 1, 0,
      ]);
      expect([settled.call.pot, settled.call.winnerMask].map(Number)).to.deep.equal([2, 2]);
      expect(settled.call.distances.map(Number).slice(0, 2)).to.deep.equal([5, 1]);
      expect(settled.call.shares.map(Number)).to.deep.equal([0, 2, 0, 0]);
      expect(settled.owed.map(Number)).to.deep.equal([31, 17, 0, 0]);
    });

    const cases: { name: string; table: PlainTable; owed: number[] }[] = [
      {
        name: "four equal numbers: a four-way lap, a carry, a two-way lap and a four-way call",
        table: {
          seats: 4,
          numbers: [7, 7, 7, 7],
          plays: [
            [STAY, STAY, STAY, STAY],
            [PASS, PASS, PASS, PASS],
            [
              { stay: true, call: 7 },
              { stay: false, call: 7 },
              { stay: false, call: 7 },
              { stay: true, call: 7 },
            ],
          ],
          glanceLap: [null, null, null, null],
        },
        owed: [30, 18, 18, 30],
      },
      {
        name: "three ways with a remainder, an absent seat and a missing call",
        table: {
          seats: 3,
          numbers: [40, 40, 40],
          plays: [
            [STAY, STAY, STAY],
            [PASS, PASS, PASS],
            [{ stay: false, call: 41 }, { stay: true, call: 39 }, null],
          ],
          glanceLap: [null, null, 0],
        },
        owed: [21, 37, 14],
      },
      {
        name: "a stayer on 0 alone, the higher of two stayers, an exact call",
        table: {
          seats: 2,
          numbers: [0, 63],
          plays: [
            [STAY, PASS],
            [STAY, STAY],
            [
              { stay: false, call: 0 },
              { stay: false, call: 60 },
            ],
          ],
          glanceLap: [null, null],
        },
        owed: [28, 20],
      },
      {
        name: "nobody plays at all: every seat ties on the missing call",
        table: {
          seats: 3,
          numbers: [1, 2, 3],
          plays: [
            [null, null, null],
            [null, null, null],
            [null, null, null],
          ],
          glanceLap: [2, null, 1],
        },
        // Pot of 3 * 7 antes + 2 glances + 3 call antes = 26, split three ways: 10, 8, 8 (the remainder to seat 0).
        owed: [24, 26, 22],
      },
      {
        name: "one seat takes every chip of a full table",
        table: {
          seats: 4,
          numbers: [63, 0, 1, 2],
          plays: [0, 1, 2].map((lap) =>
            [0, 1, 2, 3].map((seat) => ({ stay: true, call: lap === 2 && seat === 0 ? 63 : 32 + seat })),
          ),
          glanceLap: [0, 0, 1, 2],
        },
        owed: [96, 0, 0, 0],
      },
      {
        name: "a call that matches another seat's number does not count for that seat",
        table: {
          seats: 2,
          numbers: [10, 50],
          plays: [
            [PASS, PASS],
            [PASS, PASS],
            [
              { stay: false, call: 50 },
              { stay: false, call: 30 },
            ],
          ],
          glanceLap: [null, null],
        },
        // Seat 0 calls 50 (distance 40), seat 1 calls 30 (distance 20): seat 1 takes the 14 carried and the 2 antes.
        owed: [16, 32],
      },
    ];

    for (const c of cases) {
      it(c.name, async function () {
        const owed = await owedOf(c.table);
        expect(owed).to.deep.equal(c.owed);
        expect(owed.reduce((a, b) => a + b, 0)).to.equal(c.table.seats * RULES.escrow);
      });
    }

    it("keeps every chip and every bound over thousands of random tables", async function () {
      this.timeout(300_000);
      const random = new Random("DuelRules random tables");
      const BATCHES = 10;
      const PER_BATCH = 300;
      const seen = { seats: new Set<number>(), max: 0, zero: 0 };

      for (let batch = 0; batch < BATCHES; batch++) {
        const tables = Array.from({ length: PER_BATCH }, () => randomTable(random));
        const owedRows = await rules.replayOwed(tables.map(plainToRules));
        owedRows.forEach((row, i) => {
          const owed = row.slice(0, tables[i].seats).map(Number);
          const label = `batch ${batch}, table ${i}: ${JSON.stringify(tables[i])}`;
          expect(
            owed.reduce((a, b) => a + b, 0),
            label,
          ).to.equal(tables[i].seats * RULES.escrow);
          for (const amount of owed) expect(amount, label).to.be.within(0, tables[i].seats * RULES.escrow);
          expect(row.slice(tables[i].seats).map(Number), label).to.deep.equal(Array(4 - tables[i].seats).fill(0));
          seen.seats.add(tables[i].seats);
          seen.max = Math.max(seen.max, ...owed);
          seen.zero += owed.filter((amount) => amount === 0).length;
        });
      }
      expect([...seen.seats].sort()).to.deep.equal([2, 3, 4]);
      expect(seen.max).to.be.greaterThan(2 * RULES.escrow);
    });
  });

  describe("malformed tables", function () {
    const valid = (): RulesTable =>
      plainToRules({
        seats: 2,
        numbers: [5, 6],
        plays: [
          [STAY, PASS],
          [PASS, null],
          [{ stay: true, call: 4 }, null],
        ],
        glanceLap: [1, null],
      });

    const malformed: { name: string; change: (t: RulesTable) => void }[] = [
      { name: "one seat", change: (t) => (t.seats = 1) },
      { name: "five seats", change: (t) => (t.seats = 5) },
      { name: "a number of 64", change: (t) => (t.numbers[1] = 64) },
      { name: "a call of 64 from a seat that played lap 2", change: (t) => (t.calls[0] = 64) },
      { name: "a glance in lap 3", change: (t) => (t.glanceLap[0] = 3) },
      { name: "a mask bit past the last seat", change: (t) => (t.actedMasks[1] = 0b100) },
    ];

    for (const m of malformed) {
      it(`refuses ${m.name}`, async function () {
        const table = valid();
        m.change(table);
        expect(await rules.isValid(table)).to.equal(false);
        await expect(rules.replay(table)).to.be.revertedWithCustomError(rules, "InvalidTable");
      });
    }

    it("ignores what it does not read: the call of a seat that sat lap 2 out, seats past the last, stays of absent seats", async function () {
      const table = valid();
      const owed = (await rules.replay(table)).owed.map(Number);
      table.calls[1] = 200;
      table.numbers[2] = 99;
      table.numbers[3] = 255;
      table.glanceLap[3] = 7;
      table.stays[2][1] = true;
      expect(await rules.isValid(table)).to.equal(true);
      expect((await rules.replay(table)).owed.map(Number)).to.deep.equal(owed);
      expect(NONE).to.equal(255);
    });
  });
});
