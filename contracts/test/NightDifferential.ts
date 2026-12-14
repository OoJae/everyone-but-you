import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { Night, PlantedNight } from "../types";
import { type Bank, chips, deployBank, ledgerBalance } from "./helpers/bank";
import {
  type NightTable,
  type Opened,
  type SeenRoom,
  act,
  deployNight,
  deployPlantedNight,
  encodeOpened,
  engine,
  enter,
  fundNights,
  idle,
  openNight,
  secretNumber,
  seeRoom,
} from "./helpers/night";
import { Random, SEED } from "./helpers/random";

const { CALL_NEAR_RANGE, COIN_COUNT, ESCROW, NERVE, NUMBER_COUNT } = engine;

/** How the call of a room is picked. Only the last room's call scores; every call opens at the flip. */
type CallMode = "exact" | "near" | "justOutside" | "random" | "aboveRange";

/** A value of the opened night that a test alters before offering it to `proveNight` with the real proof. */
type Tamper = "number" | "ghost" | "coin" | "stay" | "call" | "funded" | "owed";

/** Everything random about one night, drawn before the suite runs so that a seed replays it exactly. */
type Plan = {
  /** Index into the suite's players; the last one never holds chips. */
  player: number;
  choices: engine.Choice[];
  calls: CallMode[];
  /** The room the night is left idle in, or null for a night played to the end. */
  expireIn: number | null;
  /** Who expires an idle night. */
  expirer: "player" | "stranger";
  tamper: Tamper;
  /** For the harness with planted draws: the hidden values to plant. */
  hidden?: engine.HiddenNight;
};

/**
 * Plays random nights through the encrypted Night, the way a player and a verifier would, and holds every
 * one to the rules engine: the replay of the opened values gives the opened amount owed, every room result
 * the player decrypted is the engine's, the ledger moved exactly that amount, and `proveNight` accepts the
 * key network's real proof and refuses it for altered values.
 *
 * The real Night draws its values from the protocol's randomness. A second run uses the harness with
 * planted draws, biased towards the edges of the rules: numbers at the nerves, ghosts tied with the
 * player, skittish coins that make both ghosts bolt and roll a carry.
 */
describe(`Night against the rules engine (TEST_SEED=${SEED})`, function () {
  const REAL_NIGHTS = 64;
  const PLANTED_NIGHTS = 24;

  // Each night is a dozen transactions and decryptions; give a slow machine room.
  this.timeout(600_000);

  const random = new Random("Night differential");
  const PLAYERS = 4;
  const POOR = PLAYERS - 1;

  /** Numbers that sit on an edge of the rules: the extremes and both sides of every nerve. */
  const EDGES = [...new Set([0, 63, ...NERVE.flatMap((n) => [n.A - 1, n.A, n.B - 1, n.B])])];

  function plan(index: number, planted: boolean): Plan {
    // Nights 0 to 4 of every 8 run to the end; 5, 6 and 7 are left idle in room 0, 1 and 2.
    const slot = index % 8;
    const expireIn = slot >= 5 ? slot - 5 : null;
    const p: Plan = {
      player: index % 9 === 4 ? POOR : index % (PLAYERS - 1),
      choices: [0, 1, 2].map(() => (random.chance(0.5) ? "stay" : "pass")),
      calls: [0, 1, 2].map(() =>
        random.pick<CallMode>(["exact", "exact", "near", "near", "justOutside", "random", "random", "aboveRange"]),
      ),
      expireIn,
      expirer: random.chance(0.5) ? "player" : "stranger",
      tamper: random.pick<Tamper>(["number", "ghost", "coin", "stay", "call", "funded", "owed"]),
    };
    if (planted) p.hidden = edgyNight();
    return p;
  }

  /** A night whose values crowd the edges of the rules. */
  function edgyNight(): engine.HiddenNight {
    const number = random.chance(0.6) ? random.pick(EDGES) : random.int(NUMBER_COUNT);
    const ghost = () => (random.chance(0.3) ? number : random.chance(0.5) ? random.pick(EDGES) : random.int(64));
    const coin = () => (random.chance(0.4) ? 0 : random.between(1, COIN_COUNT - 1));
    return { number, deals: [0, 1, 2].map(() => ({ ghostA: ghost(), ghostB: ghost(), coinA: coin(), coinB: coin() })) };
  }

  const realPlans = Array.from({ length: REAL_NIGHTS }, (_, i) => plan(i, false));
  const plantedPlans = Array.from({ length: PLANTED_NIGHTS }, (_, i) => plan(i, true));

  let bank: Bank;
  let night: Night;
  let planted: PlantedNight;
  let players: HardhatEthersSigner[];
  let stranger: HardhatEthersSigner;

  /** What the nights covered, checked at the end so that a seed cannot quietly skip a case. */
  const covered = {
    results: new Set<string>(),
    calls: new Set<string>(),
    expiredIn: new Set<number>(),
    funded: new Set<boolean>(),
    carried: 0,
  };

  before(async function () {
    if (!fhevm.isMock) this.skip();

    bank = await deployBank();
    night = await deployNight(bank);
    planted = await deployPlantedNight(bank);
    const signers = await ethers.getSigners();
    stranger = bank.stranger;
    players = [bank.alice, bank.bob, signers[5], signers[13]];
    const nightsEach = Math.ceil((REAL_NIGHTS + PLANTED_NIGHTS) / (PLAYERS - 1)) + 1;
    for (const player of players.slice(0, POOR)) await fundNights(bank, player, nightsEach);
  });

  /** The call a mode picks for a number. */
  function callFor(mode: CallMode, number: number, pick: Random): number {
    const away = (distance: number) => (number + distance < NUMBER_COUNT ? number + distance : number - distance);
    switch (mode) {
      case "exact":
        return number;
      case "near":
        return away(pick.between(1, CALL_NEAR_RANGE));
      case "justOutside":
        return away(CALL_NEAR_RANGE + 1);
      case "random":
        return pick.int(NUMBER_COUNT);
      case "aboveRange":
        // The contract takes a call modulo the number range.
        return pick.between(NUMBER_COUNT, 255);
    }
  }

  /** The opened values with one of them altered, encoded as `proveNight` takes them. */
  function tampered(opened: Opened, what: Tamper, pick: Random): string {
    const values = {
      ...opened,
      ghosts: [...opened.ghosts],
      coins: [...opened.coins],
      stays: [...opened.stays],
      calls: [...opened.calls],
    };
    const i6 = pick.int(6);
    const i3 = pick.int(3);
    switch (what) {
      case "number":
        values.number ^= 1;
        break;
      case "ghost":
        values.ghosts[i6] ^= 1;
        break;
      case "coin":
        values.coins[i6] ^= 1;
        break;
      case "stay":
        values.stays[i3] = !values.stays[i3];
        break;
      case "call":
        values.calls[i3] ^= 1;
        break;
      case "funded":
        values.funded = !values.funded;
        break;
      case "owed":
        values.owed ^= 1;
        break;
    }
    const encoded = encodeOpened(values);
    expect(encoded).to.not.equal(opened.cleartexts);
    return encoded;
  }

  /** Plays one night by its plan and checks it against the engine from every side. */
  async function playAndCheck(table: NightTable, p: Plan, index: number): Promise<void> {
    const pick = new Random(`night ${index} ${p.hidden ? "planted" : "real"}`);
    const player = players[p.player];
    const funded = p.player !== POOR;
    const before = await ledgerBalance(bank.ledger, player.address);

    if (p.hidden !== undefined) {
      const { number, deals } = p.hidden;
      await (table as PlantedNight).plant([number, ...deals.flatMap((d) => [d.ghostA, d.ghostB, d.coinA, d.coinB])]);
    }
    const id = await enter(table, player);
    // The debugger reads the number only so that the calls can aim at it; the player never sees it.
    const number = await secretNumber(table, id);
    if (p.hidden !== undefined) expect(number).to.equal(p.hidden.number);

    // Play the rooms, decrypting what the player may see: the deal before acting, the result after.
    const seen: SeenRoom[] = [];
    const sent: engine.Move[] = [];
    const rooms = p.expireIn ?? 3;
    for (let room = 0; room < rooms; room++) {
      const deal = await seeRoom(table, id, room, player);
      expect(deal.result).to.equal(undefined);

      const call = callFor(p.calls[room], number, pick);
      await act(table, player, p.choices[room], call);
      sent.push({ choice: p.choices[room], call: call % NUMBER_COUNT });

      const after = await seeRoom(table, id, room, player);
      expect({ ...after, result: undefined }).to.deep.equal({ ...deal, result: undefined });
      seen.push(after);
    }
    if (p.expireIn !== null) {
      // The player saw the room the night was left idle in.
      seen.push(await seeRoom(table, id, p.expireIn, player));
      await idle();
      await table.connect(p.expirer === "player" ? player : stranger).expire(id);
    }

    const info = await table.nightInfo(id);
    expect([info.finished, info.expired, info.dealt, info.acted]).to.deep.equal([
      true,
      p.expireIn !== null,
      BigInt(p.expireIn === null ? 3 : p.expireIn + 1),
      BigInt(rooms),
    ]);

    // Anyone can open the night. The opened values are what was drawn and what was sent.
    const opened = await openNight(table, id);
    expect(opened.number).to.equal(number);
    expect(opened.revealed.moves).to.deep.equal(sent);
    expect(opened.funded).to.equal(funded);
    if (p.hidden !== undefined) {
      expect(opened.revealed.deals).to.deep.equal(p.hidden.deals.slice(0, opened.dealt));
    }

    // The engine replays the opened values to the amount the contract computed under encryption.
    const replay = engine.replayNight(opened.revealed);
    expect(replay.owed, "replayed owed").to.equal(opened.owed);

    // Every room the player decrypted is what the engine says they were entitled to see.
    const observed = engine.observe(opened.revealed, opened.revealed.moves).map(({ choice: _choice, ...rest }) => rest);
    expect(seen).to.deep.equal(observed);

    // The ledger moved exactly the escrow and the amount owed, or nothing at all.
    const after = await ledgerBalance(bank.ledger, player.address);
    expect(after - before).to.equal(funded ? chips(opened.owed) - chips(ESCROW) : 0n);

    // proveNight refuses the real proof for altered values, then accepts the real ones from anyone.
    const prover = pick.pick([stranger, player, bank.owner]);
    await expect(
      table.connect(prover).proveNight(id, tampered(opened, p.tamper, pick), opened.proof),
    ).to.be.revertedWithCustomError(...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"));
    await expect(table.connect(prover).proveNight(id, opened.cleartexts, opened.proof))
      .to.emit(table, "NightProven")
      .withArgs(id, player.address, opened.owed, funded);
    const proven = await table.nightInfo(id);
    expect([proven.proven, proven.owed, proven.funded]).to.deep.equal([true, BigInt(opened.owed), funded]);

    for (const r of replay.rooms) if (r.dealt && !r.expired) covered.results.add(r.result);
    covered.calls.add(replay.call.result);
    if (p.expireIn !== null) covered.expiredIn.add(p.expireIn);
    covered.funded.add(funded);
    covered.carried += replay.rooms.filter((r) => r.carryIn > 0).length;
  }

  describe(`${REAL_NIGHTS} nights on the Night, with the protocol's randomness`, function () {
    realPlans.forEach((p, i) => {
      const shape = p.expireIn === null ? "played to the end" : `left idle in room ${p.expireIn}`;
      const who = p.player === POOR ? "a player without chips" : `player ${p.player}`;
      it(`night ${i + 1}: ${who}, ${p.choices.slice(0, p.expireIn ?? 3).join("/") || "no choice"}, ${shape}`, async function () {
        await playAndCheck(night, p, i);
      });
    });
  });

  describe(`${PLANTED_NIGHTS} nights on the harness, with draws planted at the edges of the rules`, function () {
    plantedPlans.forEach((p, i) => {
      const shape = p.expireIn === null ? "played to the end" : `left idle in room ${p.expireIn}`;
      it(`planted night ${i + 1}: number ${p.hidden!.number}, ${shape}`, async function () {
        await playAndCheck(planted, p, i);
      });
    });
  });

  // A describe of its own, so that it runs after the nights.
  describe("coverage", function () {
    it("reached every room result, every call result, an expiry in each room and both funding states", function () {
      expect([...covered.results].sort()).to.deep.equal(["lost", "passed", "tied", "won"]);
      expect([...covered.calls].sort()).to.deep.equal(["exact", "miss", "near", "none"]);
      expect([...covered.expiredIn].sort()).to.deep.equal([0, 1, 2]);
      expect([...covered.funded].sort()).to.deep.equal([false, true]);
      expect(covered.carried, "rooms entered with a carry").to.be.greaterThan(0);
    });
  });
});
