import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

// The Duel's rules engine is one dependency-free TypeScript file. ts-node compiles it like any test file, so
// the tests use the very code the app, the verify page and the solver use.
import * as engine from "../../packages/rules/src/duel";
import type { Duel, DuelRulesHarness, PlantedDuel } from "../types";
import { type Bank, chips, deployBank, fundPlayer, ledgerBalance } from "./helpers/bank";
import {
  type DuelContract,
  type Opened,
  type PlainTable,
  RULES,
  decryptAs,
  deployDuel,
  deployPlantedDuel,
  deployRules,
  encodeDuel,
  fundDuels,
  idleLap,
  mined,
  openDuel,
  play,
  plainToRules,
  randomTable,
  signAsLocalKeyNetwork,
  toRulesTable,
} from "./helpers/duel";
import { Random, SEED } from "./helpers/random";

/** Who sits at a two-seat table: two funded players, a funded one and one short of the escrow, or two players who never held chips. */
type Purse = "funded" | "short" | "poor";

/** One table to play: what every seat does, and for the harness, the numbers to plant. */
type Plan = { table: PlainTable; purse: Purse; tamper: boolean };

/**
 * Plays random tables through the encrypted Duel, the way the seats and a verifier would, and holds each one
 * to the plain Solidity replay (`DuelRules`) and to the TypeScript rules engine (`settleDuel`): the opened
 * owed amounts (decrypted in the mock), `DuelRules.replay` and `settleDuel` agree seat by seat, every lap's
 * pot, winners, shares and carry agree between the two replays, the ledger moved exactly the engine's
 * `payouts`, the STAY flags the seats decrypted after each lap are the ones played, and `proveDuel` accepts
 * the key network's proof and refuses altered values.
 *
 * The real Duel draws its numbers from the protocol's randomness. A second run uses the harness with planted
 * numbers, biased towards ties and the edges of the rules.
 */
describe(`Duel against DuelRules and the rules engine (TEST_SEED=${SEED})`, function () {
  const REAL_TABLES = 30;
  const PLANTED_TABLES = 30;

  this.timeout(600_000);

  const random = new Random("Duel differential");

  /** A random plan; `seats` and `purse` fix those, so that every seed covers each of them. */
  function plan(seats?: number, purse?: Purse): Plan {
    const table = randomTable(random, seats);
    const roll = random.next();
    const drawn: Purse = table.seats !== 2 || roll < 0.7 ? "funded" : roll < 0.88 ? "short" : "poor";
    return { table, purse: purse ?? drawn, tamper: random.chance(0.3) };
  }

  /** The first tables of each run fix the seat counts and purses; the rest are random. */
  function plans(count: number): Plan[] {
    const fixed = [plan(2, "short"), plan(2, "poor"), plan(3), plan(4)];
    return [...fixed, ...Array.from({ length: count - fixed.length }, () => plan())];
  }

  const realPlans = plans(REAL_TABLES);
  const plantedPlans = plans(PLANTED_TABLES);

  let bank: Bank;
  let duel: Duel;
  let planted: PlantedDuel;
  let rules: DuelRulesHarness;
  let players: HardhatEthersSigner[];
  let short: HardhatEthersSigner;
  let poor: HardhatEthersSigner[];
  let stranger: HardhatEthersSigner;

  /** What the tables covered, checked at the end so that a seed cannot quietly skip a case. */
  const covered = {
    seats: new Set<number>(),
    purses: new Set<Purse>(),
    splitLaps: 0,
    carriedIntoCall: 0,
    callTies: 0,
    missingCalls: 0,
    absentPlays: 0,
    glances: 0,
    tampered: 0,
  };

  before(async function () {
    if (!fhevm.isMock) this.skip();

    const signers = await ethers.getSigners();
    stranger = signers[5];
    players = signers.slice(6, 10);
    short = signers[10];
    poor = [signers[18], signers[19]];
    bank = await deployBank();
    duel = await deployDuel(bank);
    planted = await deployPlantedDuel(bank);
    rules = await deployRules();
    for (const player of players) await fundDuels(bank, player, REAL_TABLES + PLANTED_TABLES);
    await fundPlayer(bank, short, chips(RULES.escrow - 1));
  });

  it("uses the constants of the engine", function () {
    expect(engine.DUEL).to.deep.equal(RULES);
  });

  /** The seats of a table, by purse. */
  function seatsFor(p: Plan): HardhatEthersSigner[] {
    if (p.purse === "short") return [players[0], short];
    if (p.purse === "poor") return poor;
    return players.slice(0, p.table.seats);
  }

  /** Plays a plan through the contract; returns the table id. */
  async function playPlan(contract: DuelContract, p: Plan, seats: HardhatEthersSigner[]): Promise<bigint> {
    await mined(contract.connect(seats[0]).open(seats.length));
    const id = await contract.tableCount();
    for (const player of seats.slice(1)) await mined(contract.connect(player).sit(id));

    for (let lap = 0; lap < RULES.lapCount; lap++) {
      for (let seat = 0; seat < seats.length; seat++) {
        if (p.table.glanceLap[seat] === lap) await mined(contract.connect(seats[seat]).glance());
      }
      const moves = p.table.plays[lap];
      for (let seat = 0; seat < seats.length; seat++) {
        const move = moves[seat];
        if (move !== null) await mined(play(contract, seats[seat], move.stay, move.call));
      }
      if (moves.includes(null)) {
        await idleLap();
        await mined(contract.connect(stranger).closeLap(id));
      }

      // Every seat may now read every STAY flag of the lap; one seat checks them.
      const reader = seats[random.int(seats.length)];
      const played = moves.map((move, seat) => ({ move, seat })).filter((entry) => entry.move !== null);
      if (played.length > 0) {
        const handles = await Promise.all(played.map((entry) => contract.stayHandle(id, lap, entry.seat)));
        const clear = await decryptAs(contract, reader, handles);
        expect(handles.map((handle) => clear[handle])).to.deep.equal(played.map((entry) => entry.move!.stay));
      }
    }
    await mined(contract.connect(stranger).settle(id));
    return id;
  }

  /** The table as a verifier sees it: the opened values and the public facts, in the engine's shape. */
  function engineTable(opened: Opened): engine.DuelTable {
    const seats = opened.facts.seats;
    return {
      seats,
      numbers: opened.numbers,
      plays: [0, 1, 2].map((lap) =>
        [...Array(seats).keys()].map((seat) => {
          const stay = opened.stays[lap][seat];
          return stay === null ? null : { stay, call: lap === 2 ? opened.calls[seat]! : 0 };
        }),
      ),
      glanceLap: opened.facts.glanceLap.slice(0, seats).map((lap) => (lap === 255 ? null : lap)),
    };
  }

  /** Masks of seat indices, as `DuelRules` reports winners and stayers. */
  const maskOf = (seats: number[]) => seats.reduce((mask, seat) => mask | (1 << seat), 0);
  const flagsMask = (flags: boolean[]) => maskOf(flags.flatMap((flag, seat) => (flag ? [seat] : [])));
  const four = (values: number[]) => [0, 1, 2, 3].map((seat) => values[seat] ?? 0);

  async function check(contract: DuelContract, p: Plan, label: string): Promise<void> {
    const seats = seatsFor(p);
    const before: bigint[] = [];
    for (const account of [...seats.map((s) => s.address), await contract.getAddress()]) {
      before.push(await ledgerBalance(bank.ledger, account));
    }

    const id = await playPlan(contract, p, seats);
    const opened = await openDuel(contract, id);
    const n = opened.facts.seats;

    // One cleartext per handle: every opened handle is distinct.
    expect(new Set(opened.handles).size, `${label}: distinct handles`).to.equal(opened.handles.length);
    // What opened is what was played.
    for (let lap = 0; lap < 3; lap++) {
      expect(opened.stays[lap], `${label}: lap ${lap} stays`).to.deep.equal(
        p.table.plays[lap].map((move) => (move === null ? null : move.stay)),
      );
    }
    expect(opened.calls, `${label}: calls`).to.deep.equal(
      p.table.plays[2].map((move) => (move === null ? null : move.call)),
    );

    // Three settlements, one answer.
    const fromEngine = engine.settleDuel(engineTable(opened));
    const fromRules = await rules.replay(toRulesTable(opened.facts, opened));
    expect(opened.owed, `${label}: encrypted vs engine`).to.deep.equal(fromEngine.owed);
    expect(fromRules.owed.map(Number).slice(0, n), `${label}: DuelRules vs engine`).to.deep.equal(fromEngine.owed);
    // The plan, replayed with the opened numbers, settles the same way: laps 0 and 1 calls do not count.
    const planned = engine.settleDuel({ ...p.table, numbers: opened.numbers });
    expect(planned.owed, `${label}: plan vs opened`).to.deep.equal(fromEngine.owed);
    expect(
      (await rules.replay(plainToRules({ ...p.table, numbers: opened.numbers }))).owed.map(Number).slice(0, n),
    ).to.deep.equal(fromEngine.owed);

    fromEngine.laps.forEach((lap, k) => {
      const plain = fromRules.laps[k];
      expect(Number(plain.pot), `${label}: lap ${k} pot`).to.equal(lap.pot);
      expect(Number(plain.stayedMask), `${label}: lap ${k} stayers`).to.equal(flagsMask(lap.stayed));
      expect(Number(plain.winnerMask), `${label}: lap ${k} winners`).to.equal(maskOf(lap.winners));
      expect(plain.shares.map(Number), `${label}: lap ${k} shares`).to.deep.equal(four(lap.shares));
      expect(Number(plain.carryOut), `${label}: lap ${k} carry`).to.equal(lap.carryOut);
      if (lap.winners.length > 1) covered.splitLaps++;
    });
    expect(Number(fromRules.call.pot), `${label}: call pot`).to.equal(fromEngine.call.pot);
    expect(fromRules.call.distances.map(Number).slice(0, n), `${label}: distances`).to.deep.equal(
      fromEngine.call.distances,
    );
    expect(Number(fromRules.call.winnerMask), `${label}: call winners`).to.equal(maskOf(fromEngine.call.winners));
    expect(fromRules.call.shares.map(Number), `${label}: call shares`).to.deep.equal(four(fromEngine.call.shares));
    expect(
      opened.owed.reduce((a, b) => a + b, 0),
      `${label}: conservation`,
    ).to.equal(n * RULES.escrow);

    // The ledger moved exactly the engine's payouts, and the Duel kept nothing.
    const after: bigint[] = [];
    for (const account of [...seats.map((s) => s.address), await contract.getAddress()]) {
      after.push(await ledgerBalance(bank.ledger, account));
    }
    const paid = engine.payouts(opened.owed, n === 2 ? opened.funded : []);
    for (let seat = 0; seat < n; seat++) {
      const escrowed = n === 2 && opened.funded[seat] ? RULES.escrow : 0;
      expect(after[seat] - before[seat], `${label}: seat ${seat} ledger`).to.equal(chips(paid[seat] - escrowed));
    }
    expect(after[n], `${label}: the Duel's balance`).to.equal(before[n]);
    if (n === 2) {
      const expectedFunded = p.purse === "funded" ? [true, true] : p.purse === "short" ? [true, false] : [false, false];
      expect(opened.funded, `${label}: funded`).to.deep.equal(expectedFunded);
    }

    // The proof: altered values are refused, the real ones accepted.
    if (p.tamper) {
      // Moves one chip from the richest seat to another: still conserved, still in range, but not what was played.
      const richest = opened.owed.indexOf(Math.max(...opened.owed));
      const other = richest === 0 ? 1 : 0;
      const owed = opened.owed.map((value, seat) => value + (seat === other ? 1 : seat === richest ? -1 : 0));
      const cleartexts = encodeDuel(opened.facts, { ...opened, owed });
      await expect(contract.proveDuel(id, cleartexts, opened.proof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
      const signed = await signAsLocalKeyNetwork(contract, opened.handles, cleartexts);
      const first = Math.min(richest, other);
      await expect(contract.proveDuel(id, cleartexts, signed))
        .to.be.revertedWithCustomError(contract, "ReplayMismatch")
        .withArgs(id, first, owed[first], opened.owed[first]);
      covered.tampered++;
    }
    await expect(contract.connect(stranger).proveDuel(id, opened.cleartexts, opened.proof))
      .to.emit(contract, "DuelProven")
      .withArgs(id, opened.owed, n === 2 && opened.funded.every((bit) => bit));

    covered.seats.add(n);
    covered.purses.add(p.purse);
    if (fromEngine.laps[2].carryOut > 0) covered.carriedIntoCall++;
    if (fromEngine.call.winners.length > 1) covered.callTies++;
    covered.missingCalls += p.table.plays[2].filter((move) => move === null).length;
    covered.absentPlays += p.table.plays.flat().filter((move) => move === null).length;
    covered.glances += p.table.glanceLap.filter((lap) => lap !== null).length;
  }

  for (const [index, p] of realPlans.entries()) {
    it(`real draws, table ${index}: ${p.table.seats} seats, ${p.purse}`, async function () {
      await check(duel, p, `real table ${index}`);
    });
  }

  for (const [index, p] of plantedPlans.entries()) {
    it(`planted numbers ${p.table.numbers.join(", ")}, table ${index}: ${p.table.seats} seats, ${p.purse}`, async function () {
      await planted.plant(p.table.numbers);
      await check(planted, p, `planted table ${index}`);
      expect(await planted.plantedLeft()).to.equal(0n);
    });
  }

  it("covered every seat count, every purse, split laps, carries into the call pot, call ties and absent seats", function () {
    expect([...covered.seats].sort()).to.deep.equal([2, 3, 4]);
    expect([...covered.purses].sort()).to.deep.equal(["funded", "poor", "short"]);
    expect(covered.splitLaps, "laps split between stayers").to.be.greaterThan(0);
    expect(covered.carriedIntoCall, "carries into the call pot").to.be.greaterThan(0);
    expect(covered.callTies, "tied calls").to.be.greaterThan(0);
    expect(covered.missingCalls, "missing calls").to.be.greaterThan(0);
    expect(covered.absentPlays, "absent plays").to.be.greaterThan(0);
    expect(covered.glances, "glances").to.be.greaterThan(0);
    expect(covered.tampered, "refused lies").to.be.greaterThan(0);
  });
});
