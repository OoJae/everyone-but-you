import { expect } from "chai";
import { ethers } from "hardhat";

import type { NightRulesHarness } from "../types";
// The struct types of the library, as typechain declares them next to the harness that returns them.
import type { NightRules } from "../types/contracts/test/NightRulesHarness";
import { RESULTS, engine } from "./helpers/night";
import { Random, SEED } from "./helpers/random";

const { ANTE, STAY, NERVE, NUMBER_COUNT, COIN_COUNT, ROOM_COUNT } = engine;

/** One value per room, as the library's fixed-size arrays take them. */
function three<T>(make: (room: number) => T): [T, T, T] {
  return [make(0), make(1), make(2)];
}

/** One room as the harness takes it. */
type Case = { room: number; number: number; deal: engine.Deal; stay: boolean; carry: number };

/** The fields of a room outcome both implementations have, in the engine's terms. */
type Outcome = { boltA: boolean; boltB: boolean; result: engine.RoomResult; delta: number; carry: number };

/**
 * NightRules is the plain-Solidity copy of the rules that `proveNight` replays every opened night with. These
 * tests hold it to the TypeScript rules engine: every boundary case, tens of thousands of random rooms, every
 * call, thousands of random nights, and every malformed reveal.
 */
describe("NightRules", function () {
  /** Rooms, and nights, per packed call: well inside the gas one call may use. */
  const PACKED_BATCH = 1_000;
  const NIGHTS_PER_CALL = 250;

  let rules: NightRulesHarness;

  // Tens of thousands of cases go through the local EVM; give a slow machine room.
  this.timeout(600_000);

  before(async function () {
    rules = await (await ethers.getContractFactory("NightRulesHarness")).deploy();
  });

  /** What the engine says about a room. */
  function expected(c: Case): Outcome {
    const outcome = engine.resolveRoom(c.room, c.number, c.deal, c.stay ? "stay" : "pass", c.carry);
    return {
      boltA: outcome.boltA,
      boltB: outcome.boltB,
      result: outcome.result,
      delta: outcome.delta,
      carry: outcome.carry,
    };
  }

  function fromSolidity(outcome: NightRules.RoomOutcomeStructOutput): Outcome {
    return {
      boltA: outcome.boltA,
      boltB: outcome.boltB,
      result: RESULTS[Number(outcome.result)],
      delta: Number(outcome.delta),
      carry: Number(outcome.carry),
    };
  }

  /** Resolves a few rooms with NightRules through the readable, struct-based entry point. */
  async function resolve(cases: readonly Case[]): Promise<Outcome[]> {
    return (await rules.resolveRooms([...cases])).map(fromSolidity);
  }

  /** Resolves many rooms with NightRules, 8 bytes in and 4 bytes out per room, in batches that fit one call. */
  async function resolveMany(cases: readonly Case[]): Promise<Outcome[]> {
    const outcomes: Outcome[] = [];
    for (let start = 0; start < cases.length; start += PACKED_BATCH) {
      const batch = cases.slice(start, start + PACKED_BATCH);
      const packed = new Uint8Array(batch.length * 8);
      batch.forEach((c, i) => {
        const { ghostA, ghostB, coinA, coinB } = c.deal;
        packed.set([c.room, c.number, ghostA, ghostB, coinA, coinB, c.stay ? 1 : 0, c.carry], i * 8);
      });
      const out = ethers.getBytes(await rules.resolvePacked(packed));
      for (let i = 0; i < batch.length; i++) {
        const [bolts, result, carry, delta] = out.subarray(i * 4, i * 4 + 4);
        outcomes.push({
          boltA: (bolts & 1) !== 0,
          boltB: (bolts & 2) !== 0,
          result: RESULTS[result],
          delta: delta >= 128 ? delta - 256 : delta,
          carry,
        });
      }
    }
    return outcomes;
  }

  /** Resolves rooms with both implementations and requires them to agree on every field of every room. */
  async function expectSameRooms(cases: readonly Case[]): Promise<void> {
    const outcomes = await resolveMany(cases);
    expect(outcomes).to.have.length(cases.length);
    cases.forEach((c, i) => {
      const want = expected(c);
      const got = outcomes[i];
      const same =
        got.boltA === want.boltA &&
        got.boltB === want.boltB &&
        got.result === want.result &&
        got.delta === want.delta &&
        got.carry === want.carry;
      // Only a mismatch pays for the readable message.
      if (!same) expect(got, `${JSON.stringify(c)} (seed ${SEED})`).to.deep.equal(want);
    });
  }

  /** A room with the given values, steady ghosts and no carry unless overridden. */
  function room(values: Partial<Case> & { deal?: Partial<engine.Deal> }): Case {
    const deal = { ghostA: 0, ghostB: 0, coinA: 0, coinB: 0, ...values.deal };
    return { room: 0, number: 0, stay: true, carry: 0, ...values, deal };
  }

  describe("constants", function () {
    it("are the rules engine's constants", async function () {
      const c = await rules.constants();

      expect(c.ante.map(Number)).to.deep.equal([...ANTE]);
      expect(c.stay.map(Number)).to.deep.equal([...STAY]);
      expect(c.nerveA.map(Number)).to.deep.equal(NERVE.map((nerve) => nerve.A));
      expect(c.nerveB.map(Number)).to.deep.equal(NERVE.map((nerve) => nerve.B));
      expect(Number(c.coinCount)).to.equal(COIN_COUNT);
      expect(Number(c.callFee)).to.equal(engine.CALL_FEE);
      expect(Number(c.callExact)).to.equal(engine.CALL_EXACT);
      expect(Number(c.callNear)).to.equal(engine.CALL_NEAR);
      expect(Number(c.callNearRange)).to.equal(engine.CALL_NEAR_RANGE);
      expect(Number(c.escrow)).to.equal(engine.ESCROW);
      expect(Number(c.maxOwed)).to.equal(engine.MAX_OWED);
      expect(Number(c.expiry)).to.equal(engine.EXPIRY_SECONDS);
    });

    it("keep every amount of a night within the 8 bits the encrypted contract computes in", async function () {
      const c = await rules.constants();

      expect(Number(c.escrow)).to.equal(
        ANTE.reduce((a, b) => a + b, 0) + STAY.reduce((a, b) => a + b, 0) + engine.CALL_FEE,
      );
      expect(Number(c.maxOwed)).to.be.lessThan(256);
      expect(COIN_COUNT & (COIN_COUNT - 1)).to.equal(0, "the coin range must be a power of two");
    });

    it("give each room its ante, stay and nerves, and refuse a room past the last", async function () {
      for (let r = 0; r < ROOM_COUNT; r++) {
        const [ante, stay, nerveA, nerveB] = await rules.roomConstants(r);
        expect([ante, stay, nerveA, nerveB].map(Number)).to.deep.equal([ANTE[r], STAY[r], NERVE[r].A, NERVE[r].B]);
      }

      await expect(rules.roomConstants(3)).to.be.revertedWithCustomError(rules, "InvalidRoom").withArgs(3);
      await expect(rules.roomConstants(2n ** 255n))
        .to.be.revertedWithCustomError(rules, "InvalidRoom")
        .withArgs(2n ** 255n);
    });

    it("charge an expiry the ante of the current room and of every later room, and the missed call", async function () {
      expect(await rules.antesFrom(0)).to.equal(BigInt(ANTE[0] + ANTE[1] + ANTE[2]));
      expect(await rules.antesFrom(1)).to.equal(BigInt(ANTE[1] + ANTE[2]));
      expect(await rules.antesFrom(2)).to.equal(BigInt(ANTE[2]));
      await expect(rules.antesFrom(3)).to.be.revertedWithCustomError(rules, "InvalidRoom").withArgs(3);
      for (let r = 0; r < ROOM_COUNT; r++) {
        expect(await rules.expiryCost(r)).to.equal((await rules.antesFrom(r)) + BigInt(engine.CALL_FEE));
      }
      await expect(rules.expiryCost(3)).to.be.revertedWithCustomError(rules, "InvalidRoom").withArgs(3);

      // The same amounts the engine charges for a night that expires in each room with no choice made.
      for (let r = 0; r < ROOM_COUNT; r++) {
        const hidden = {
          number: 63,
          deals: Array.from({ length: r + 1 }, () => ({ ghostA: 0, ghostB: 0, coinA: 0, coinB: 0 })),
        };
        const moves = Array.from({ length: r }, () => ({ choice: "pass" as const, call: 0 }));
        const antesBefore = ANTE.slice(0, r).reduce((a, b) => a + b, 0);
        expect(engine.ESCROW - engine.settleNight(hidden, moves).owed - antesBefore).to.equal(
          Number(await rules.expiryCost(r)),
        );
      }
    });
  });

  describe("bolts", function () {
    it("bolts a skittish ghost when the number it sees reaches its nerve, and not one below", async function () {
      for (let r = 0; r < ROOM_COUNT; r++) {
        const { A, B } = NERVE[r];
        // Ghost A sees the player's number and ghost B's; ghost B sees the player's number and ghost A's.
        expect(await rules.bolts(r, A, { ghostA: 0, ghostB: 0, coinA: 1, coinB: 1 })).to.deep.equal([true, false]);
        expect(await rules.bolts(r, A - 1, { ghostA: 0, ghostB: 0, coinA: 1, coinB: 1 })).to.deep.equal([false, false]);
        expect(await rules.bolts(r, 0, { ghostA: 0, ghostB: A, coinA: 3, coinB: 1 })).to.deep.equal([true, false]);
        expect(await rules.bolts(r, B, { ghostA: 0, ghostB: 0, coinA: 2, coinB: 2 })).to.deep.equal([true, true]);
        expect(await rules.bolts(r, B - 1, { ghostA: 0, ghostB: 0, coinA: 2, coinB: 2 })).to.deep.equal([true, false]);
        expect(await rules.bolts(r, 0, { ghostA: B, ghostB: 0, coinA: 2, coinB: 2 })).to.deep.equal([false, true]);
      }
    });

    it("never bolts a steady ghost, whatever it sees", async function () {
      for (let r = 0; r < ROOM_COUNT; r++) {
        expect(await rules.bolts(r, 63, { ghostA: 63, ghostB: 63, coinA: 0, coinB: 0 })).to.deep.equal([false, false]);
      }
    });

    it("never lets a ghost see its own number", async function () {
      for (let r = 0; r < ROOM_COUNT; r++) {
        // A ghost holding the top number, next to a low player and a low ghost, sees only low numbers.
        expect(await rules.bolts(r, 0, { ghostA: 63, ghostB: 0, coinA: 1, coinB: 1 })).to.deep.equal([false, true]);
        expect(await rules.bolts(r, 0, { ghostA: 0, ghostB: 63, coinA: 1, coinB: 1 })).to.deep.equal([true, false]);
      }
    });
  });

  describe("resolveRoom", function () {
    it("follows each row of the room table", async function () {
      const r = 2;
      const [ante, stay] = [ANTE[r], STAY[r]];
      const steady = { coinA: 0, coinB: 0 };
      const skittish = { coinA: 1, coinB: 1 };
      const rows: [string, Case, Omit<Outcome, "boltA" | "boltB">][] = [
        [
          "pass, both bolted: the antes roll over",
          room({ room: r, number: 63, stay: false, carry: 5, deal: { ghostA: 63, ghostB: 63, ...skittish } }),
          { result: "passed", delta: -ante, carry: 5 + 3 * ante },
        ],
        [
          "pass, one holds: the carry is gone",
          room({ room: r, number: 63, stay: false, carry: 5, deal: { ghostA: 1, ghostB: 2, ...steady } }),
          { result: "passed", delta: -ante, carry: 0 },
        ],
        [
          "stay, nobody holds: won, with the carry",
          room({ room: r, number: 63, carry: 5, deal: { ghostA: 63, ghostB: 63, ...skittish } }),
          { result: "won", delta: 2 * ante + 5, carry: 0 },
        ],
        [
          "stay, above the best holder: won the antes and one stay per holder",
          room({ room: r, number: 40, carry: 5, deal: { ghostA: 39, ghostB: 10, ...steady } }),
          { result: "won", delta: 2 * ante + 2 * stay + 5, carry: 0 },
        ],
        [
          "stay, tied with the best holder: nothing moves and the carry stays",
          room({ room: r, number: 40, carry: 5, deal: { ghostA: 40, ghostB: 10, ...steady } }),
          { result: "tied", delta: 0, carry: 5 },
        ],
        [
          "stay, below the best holder: lost the ante and the stay",
          room({ room: r, number: 40, carry: 5, deal: { ghostA: 10, ghostB: 41, ...steady } }),
          { result: "lost", delta: -(ante + stay), carry: 0 },
        ],
      ];

      const outcomes = await resolve(rows.map(([, c]) => c));
      rows.forEach(([name, c, row], i) => {
        expect(outcomes[i], name).to.deep.include(row);
        expect(outcomes[i], name).to.deep.equal(expected(c));
      });
    });

    it("beats only the ghosts that hold: a bolted ghost's number does not count", async function () {
      // Ghost A bolts on the player's number at the top; it is higher, yet the player wins against B alone.
      const c = room({ room: 0, number: 50, deal: { ghostA: 60, ghostB: 3, coinA: 1, coinB: 0 } });
      const [outcome] = await resolve([c]);

      expect(outcome).to.deep.equal({
        boltA: true,
        boltB: false,
        result: "won",
        delta: 2 * ANTE[0] + STAY[0],
        carry: 0,
      });
      expect(outcome).to.deep.equal(expected(c));
    });

    it("agrees with the engine on every combination of boundary values", async function () {
      // Per room: the extremes and both sides of both nerves, for the player and each ghost, so that every
      // nerve boundary, every tie and every order of the three numbers appears; every steady and skittish
      // pair of coins; both choices; with and without a carry.
      const cases: Case[] = [];
      for (let r = 0; r < ROOM_COUNT; r++) {
        const { A, B } = NERVE[r];
        const edges = [...new Set([0, A - 1, A, B - 1, B, 63])];
        for (const number of edges) {
          for (const ghostA of edges) {
            for (const ghostB of edges) {
              for (const [coinA, coinB] of [
                [0, 0],
                [0, 1],
                [2, 0],
                [3, COIN_COUNT - 1],
              ]) {
                for (const stay of [true, false]) {
                  for (const carry of [0, 9]) {
                    cases.push({ room: r, number, deal: { ghostA, ghostB, coinA, coinB }, stay, carry });
                  }
                }
              }
            }
          }
        }
      }

      await expectSameRooms(cases);

      // The grid reaches every result, every pair of bolt flags, and a carry rolled, kept and collected.
      const outcomes = cases.map(expected);
      expect([...new Set(outcomes.map((o) => o.result))].sort()).to.deep.equal(["lost", "passed", "tied", "won"]);
      expect(new Set(outcomes.map((o) => `${o.boltA}${o.boltB}`)).size).to.equal(4);
      expect(outcomes.some((o, i) => o.result === "passed" && o.carry > cases[i].carry)).to.equal(true);
      expect(outcomes.some((o, i) => o.result === "tied" && cases[i].carry > 0 && o.carry === cases[i].carry)).to.equal(
        true,
      );
      expect(outcomes.some((o, i) => o.result === "won" && o.boltA && o.boltB && cases[i].carry > 0)).to.equal(true);
    });

    it("agrees with the engine on 20,000 random rooms", async function () {
      const random = new Random("NightRules rooms");
      const cases: Case[] = [];
      for (let i = 0; i < 20_000; i++) {
        cases.push({
          room: random.int(ROOM_COUNT),
          number: random.int(NUMBER_COUNT),
          deal: {
            ghostA: random.int(NUMBER_COUNT),
            ghostB: random.int(NUMBER_COUNT),
            coinA: random.int(COIN_COUNT),
            coinB: random.int(COIN_COUNT),
          },
          stay: random.chance(0.5),
          carry: random.pick([0, 0, 0, 3, 6, 9, 21]),
        });
      }

      await expectSameRooms(cases);
    });
  });

  describe("undealtRoom", function () {
    it("is a pass against nobody: it costs the ante and carries nothing", async function () {
      const settled = engine.settleNight({ number: 0, deals: [] }, []);
      for (let r = 0; r < ROOM_COUNT; r++) {
        const outcome = fromSolidity(await rules.undealtRoom(r));
        expect(outcome).to.deep.equal({ boltA: false, boltB: false, result: "passed", delta: -ANTE[r], carry: 0 });
        expect(outcome.delta).to.equal(settled.rooms[r].delta);
      }
      await expect(rules.undealtRoom(3)).to.be.revertedWithCustomError(rules, "InvalidRoom").withArgs(3);
    });
  });

  describe("scoreCall", function () {
    it("agrees with the engine on every pair of number and call", async function () {
      const deltas = (await rules.scoreEveryCall()).map(Number);
      const kinds = new Map<string, number>();

      const want: number[] = [];
      for (let number = 0; number < NUMBER_COUNT; number++) {
        for (let call = 0; call < NUMBER_COUNT; call++) {
          const score = engine.scoreCall(number, call);
          want.push(score.delta);
          kinds.set(score.result, (kinds.get(score.result) ?? 0) + 1);
        }
      }
      expect(deltas).to.deep.equal(want);
      // Exact on the diagonal, near within the range on either side, a miss everywhere else.
      expect(kinds.get("exact")).to.equal(NUMBER_COUNT);
      expect(deltas[0]).to.equal(engine.CALL_EXACT - engine.CALL_FEE);
      expect(deltas[engine.CALL_NEAR_RANGE]).to.equal(engine.CALL_NEAR - engine.CALL_FEE);
      expect(deltas[engine.CALL_NEAR_RANGE + 1]).to.equal(-engine.CALL_FEE);
      expect(deltas[63 * NUMBER_COUNT + 0]).to.equal(-engine.CALL_FEE);
    });
  });

  describe("replay", function () {
    /** A random night with `dealt` deals and `acted` moves, and garbage in every slot that is not real. */
    function randomNight(random: Random, dealt: number, acted: number) {
      const hidden = engine.drawNight((range) => random.int(range));
      const real: engine.RevealedNight = {
        number: hidden.number,
        deals: hidden.deals.slice(0, dealt),
        moves: Array.from({ length: acted }, () => ({
          choice: random.chance(0.5) ? ("stay" as const) : ("pass" as const),
          call: random.int(NUMBER_COUNT),
        })),
      };
      const garbage = () => random.between(NUMBER_COUNT, 255);
      const solidity: NightRules.RevealedStruct = {
        number: real.number,
        deals: three((r) =>
          r < dealt ? real.deals[r] : { ghostA: garbage(), ghostB: garbage(), coinA: garbage(), coinB: garbage() },
        ),
        moves: three((r) =>
          r < acted
            ? { stay: real.moves[r].choice === "stay", call: real.moves[r].call }
            : { stay: random.chance(0.5), call: garbage() },
        ),
        dealt,
        acted,
      };
      return { real, solidity };
    }

    /** Every pair of counters a reveal can carry: acted <= dealt <= 3. */
    const COUNTERS: [number, number][] = [];
    for (let dealt = 0; dealt <= ROOM_COUNT; dealt++) {
      for (let acted = 0; acted <= dealt; acted++) COUNTERS.push([dealt, acted]);
    }

    it("agrees with settleNight room by room on 200 random nights, expired ones included", async function () {
      const random = new Random("NightRules replay");
      for (let i = 0; i < 200; i++) {
        const [dealt, acted] = i < 140 ? [3, 3] : random.pick(COUNTERS);
        const { real, solidity } = randomNight(random, dealt, acted);
        const replayed = await rules.replay(solidity);
        // settleNight, not replayNight: these counters include pairs no real night reaches (replayNight
        // takes only min(acted + 1, 3) deals), and NightRules.replay must still agree on them.
        const settled = engine.settleNight(real, real.moves);
        const where = `night ${i} ${JSON.stringify(real)} (seed ${SEED})`;

        expect(replayed.rooms.map(fromSolidity), where).to.deep.equal(
          settled.rooms.map((r) => ({
            boltA: r.boltA,
            boltB: r.boltB,
            result: r.result,
            delta: r.delta,
            carry: r.carry,
          })),
        );
        expect(Number(replayed.callDelta), where).to.equal(settled.call.delta);
        expect(Number(replayed.owed), where).to.equal(settled.owed);
      }
    });

    it("agrees with settleNight on the amount owed for 4,000 random nights", async function () {
      const random = new Random("NightRules owed");
      const nights = Array.from({ length: 4_000 }, (_, i) => {
        const [dealt, acted] = i % 4 === 0 ? random.pick(COUNTERS) : [3, 3];
        return randomNight(random, dealt, acted);
      });

      for (let start = 0; start < nights.length; start += NIGHTS_PER_CALL) {
        const batch = nights.slice(start, start + NIGHTS_PER_CALL);
        const packed = new Uint8Array(batch.length * 21);
        batch.forEach(({ solidity: night }, i) => {
          const deals = (night.deals as engine.Deal[]).flatMap((d) => [d.ghostA, d.ghostB, d.coinA, d.coinB]);
          const moves = (night.moves as { stay: boolean; call: number }[]).flatMap((m) => [m.stay ? 1 : 0, m.call]);
          packed.set([Number(night.number), Number(night.dealt), Number(night.acted), ...deals, ...moves], i * 21);
        });
        const owed = ethers.getBytes(await rules.replayOwedPacked(packed));

        expect(owed).to.have.length(batch.length);
        batch.forEach((night, i) => {
          const want = engine.settleNight(night.real, night.real.moves).owed;
          if (owed[i] !== want) expect(owed[i], `${JSON.stringify(night.real)} (seed ${SEED})`).to.equal(want);
        });
      }
    });

    it("stays within 0 and MAX_OWED at both extremes", async function () {
      // The best night: the top number, steady low ghosts, every room won against two holders, the call exact.
      const low = { ghostA: 0, ghostB: 1, coinA: 0, coinB: 0 };
      const best: NightRules.RevealedStruct = {
        number: 63,
        deals: [low, low, low],
        moves: three(() => ({ stay: true, call: 63 })),
        dealt: 3,
        acted: 3,
      };
      // The worst night: the bottom number, a lost stay in every room, the call a miss.
      const high = { ghostA: 63, ghostB: 62, coinA: 0, coinB: 0 };
      const worst: NightRules.RevealedStruct = {
        number: 0,
        deals: [high, high, high],
        moves: three(() => ({ stay: true, call: 63 })),
        dealt: 3,
        acted: 3,
      };

      expect((await rules.replay(best)).owed).to.equal(BigInt(engine.MAX_OWED));
      expect((await rules.replay(worst)).owed).to.equal(0n);
    });

    it("rejects a reveal with a value out of range or impossible counters", async function () {
      const random = new Random("NightRules invalid");
      const valid = () => randomNight(random, 3, 3).solidity;
      const mutations: [string, (night: NightRules.RevealedStruct) => void][] = [
        ["a number of 64", (night) => (night.number = 64)],
        ["a ghost of 64", (night) => ((night.deals[1] as { ghostA: number }).ghostA = 64)],
        ["a ghost of 255", (night) => ((night.deals[2] as { ghostB: number }).ghostB = 255)],
        ["a coin of COIN_COUNT", (night) => ((night.deals[0] as { coinA: number }).coinA = COIN_COUNT)],
        ["a coin of 255", (night) => ((night.deals[2] as { coinB: number }).coinB = 255)],
        ["a call of 64", (night) => ((night.moves[2] as { call: number }).call = 64)],
        ["more than three deals", (night) => (night.dealt = 4)],
        ["more moves than deals", (night) => ((night.dealt = 1), (night.acted = 2))],
      ];

      for (const [name, mutate] of mutations) {
        const night = valid();
        mutate(night);
        await expect(rules.replay(night), name).to.be.revertedWithCustomError(rules, "InvalidReveal");
      }
    });

    it("ignores the values of rooms never dealt and of moves never made", async function () {
      const random = new Random("NightRules ignored");
      for (const [dealt, acted] of COUNTERS) {
        const { real, solidity } = randomNight(random, dealt, acted);
        // randomNight filled every slot that is not real with out-of-range garbage.
        expect((await rules.replay(solidity)).owed).to.equal(BigInt(engine.settleNight(real, real.moves).owed));
      }
    });
  });
});
