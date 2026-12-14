import { anyValue } from "@nomicfoundation/hardhat-chai-matchers/withArgs";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import type { ContractTransactionReceipt } from "ethers";
import { ethers, fhevm } from "hardhat";

import type { ChipLedger, Duel, DuelRulesHarness, PlantedDuel } from "../types";
import { aclOf } from "./helpers/acl";
import { type Bank, chips, deployBank, fundPlayer, ledgerBalance } from "./helpers/bank";
import {
  type Move,
  type Opened,
  NONE,
  RULES,
  STATUS,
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
  playLap,
  playThrough,
  seal,
  secretBool,
  secretNumbers,
  secretOwed,
  signAsLocalKeyNetwork,
  startTable,
  toRulesTable,
  typeOfHandle,
} from "./helpers/duel";

const { escrow: ESCROW, lapSeconds: LAP_SECONDS, fillSeconds: FILL_SECONDS, glanceLine: GLANCE_LINE } = RULES;

const STAY: Move = { stay: true, call: 0 };
const PASS: Move = { stay: false, call: 0 };

describe("Duel", function () {
  let bank: Bank;
  let ledger: ChipLedger;
  let duel: Duel;
  let duelAddress: string;
  let rules: DuelRulesHarness;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let carol: HardhatEthersSigner;
  let dave: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;
  /** Accounts that never held chips. */
  let poor: HardhatEthersSigner[];

  /** The names of the encrypted operations a transaction asked for, in order. */
  function operations(receipt: ContractTransactionReceipt): string[] {
    return fhevm.parseCoprocessorEvents(receipt.logs).map((event) => event.eventName);
  }

  /** What an observer sees of a transaction's logs: who emitted what, with how many topics and bytes. */
  function logShape(receipt: ContractTransactionReceipt): string[] {
    return receipt.logs.map((log) => `${log.address}:${log.topics[0]}:${log.topics.length}:${log.data.length}`);
  }

  /** Settles a table and decrypts what it opened. */
  async function settleAndOpen(table: Duel | PlantedDuel, id: bigint): Promise<Opened> {
    await mined(table.connect(stranger).settle(id));
    return openDuel(table, id);
  }

  /** The plain Solidity replay of an opened table. */
  async function replayed(opened: Opened): Promise<number[]> {
    const settlement = await rules.replay(toRulesTable(opened.facts, opened));
    return settlement.owed.slice(0, opened.facts.seats).map(Number);
  }

  before(async function () {
    if (!fhevm.isMock) this.skip();
    const signers = await ethers.getSigners();
    [, alice, bob, carol, dave, stranger] = signers;
    poor = signers.slice(12, 16);
    rules = await deployRules();
  });

  beforeEach(async function () {
    bank = await deployBank();
    ledger = bank.ledger;
    duel = await deployDuel(bank);
    duelAddress = await duel.getAddress();
    for (const player of [alice, bob, carol, dave]) await fundDuels(bank, player, 3);
  });

  describe("deployment", function () {
    it("records the ledger and plays by the constants of docs/DUEL.md", async function () {
      expect(await duel.ledger()).to.equal(await ledger.getAddress());
      expect(await duel.ESCROW()).to.equal(BigInt(ESCROW));

      const constants = await duel.rules();
      expect(Number(constants.numberCount)).to.equal(RULES.numberCount);
      expect(Number(constants.lapCount)).to.equal(RULES.lapCount);
      expect([Number(constants.minSeats), Number(constants.maxSeats)]).to.deep.equal([2, 4]);
      expect(constants.ante.map(Number)).to.deep.equal([...RULES.ante]);
      expect(constants.stay.map(Number)).to.deep.equal([...RULES.stay]);
      expect(Number(constants.glanceCost)).to.equal(RULES.glanceCost);
      expect(Number(constants.glanceLine)).to.equal(RULES.glanceLine);
      expect(Number(constants.callAnte)).to.equal(RULES.callAnte);
      expect(Number(constants.escrow)).to.equal(ESCROW);
      expect(Number(constants.lapSeconds)).to.equal(LAP_SECONDS);
      expect(Number(constants.fillSeconds)).to.equal(FILL_SECONDS);
      expect(Number(constants.missingCall)).to.equal(RULES.missingCall);
    });

    it("starts with no tables, and every per-table view refuses an unknown table", async function () {
      expect(await duel.tableCount()).to.equal(0n);
      expect(await duel.tableOf(alice.address)).to.equal(0n);
      expect(await duel.lastTableOf(alice.address)).to.equal(0n);
      for (const id of [0n, 1n]) {
        const unknown = (call: Promise<unknown>) =>
          expect(call).to.be.revertedWithCustomError(duel, "UnknownTable").withArgs(id);
        await unknown(duel.tableInfo(id));
        await unknown(duel.numberHandle(id, 0));
        await unknown(duel.stayHandle(id, 0, 0));
        await unknown(duel.callHandle(id, 0));
        await unknown(duel.glanceHandle(id, 0));
        await unknown(duel.fundedHandle(id, 0));
        await unknown(duel.owedHandle(id, 0));
        await unknown(duel.handlesToOpen(id));
        await unknown(duel.connect(alice).sit(id));
        await unknown(duel.cancel(id));
        await unknown(duel.closeLap(id));
        await unknown(duel.settle(id));
        await unknown(duel.proveDuel(id, "0x", "0x"));
      }
    });

    it("produces a contract initialized for encrypted computation", async function () {
      await fhevm.assertCoprocessorInitialized(duel, "Duel");
    });
  });

  describe("open", function () {
    it("opens a two-seat table: escrows the opener's stake and takes seat 0", async function () {
      const before = await ledgerBalance(ledger, alice.address);
      const tx = await duel.connect(alice).open(2);
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);
      const funded = await duel.fundedHandle(1n, 0);

      await expect(tx).to.emit(duel, "TableOpened").withArgs(1n, alice.address, 2, true);
      await expect(tx).to.emit(duel, "Seated").withArgs(1n, 0, alice.address, funded);
      await expect(tx).to.emit(ledger, "Escrowed");
      expect(funded).to.not.equal(ethers.ZeroHash);
      expect(typeOfHandle(funded)).to.equal("ebool");

      const info = await duel.tableInfo(1n);
      expect(info.players).to.deep.equal([alice.address, ethers.ZeroAddress, ethers.ZeroAddress, ethers.ZeroAddress]);
      expect([info.seats, info.filled, info.staked, info.status, info.lap]).to.deep.equal([
        2n,
        1n,
        true,
        STATUS.Filling,
        0n,
      ]);
      expect(info.openedAt).to.equal(BigInt(block!.timestamp));
      expect(info.deadline).to.equal(BigInt(block!.timestamp + FILL_SECONDS));
      expect(info.playedMask).to.equal(0n);
      expect(info.actedMasks.map(Number)).to.deep.equal([0, 0, 0]);
      expect(info.glanceLap.map(Number)).to.deep.equal([NONE, NONE, NONE, NONE]);
      expect(info.showTarget.map(Number)).to.deep.equal([NONE, NONE, NONE, NONE]);
      expect([info.proven, info.allFunded]).to.deep.equal([false, false]);
      expect(info.owed.map(Number)).to.deep.equal([0, 0, 0, 0]);

      expect(await duel.tableCount()).to.equal(1n);
      expect(await duel.tableOf(alice.address)).to.equal(1n);
      expect(await duel.lastTableOf(alice.address)).to.equal(1n);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(before - chips(ESCROW));
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(chips(ESCROW));
      expect(await secretBool(funded)).to.equal(true);
      // Nothing is drawn before the table is full.
      expect(await duel.numberHandle(1n, 0)).to.equal(ethers.ZeroHash);
    });

    for (const seats of [3, 4]) {
      it(`opens a ${seats}-seat party table that never touches the ledger, even unregistered`, async function () {
        const unregistered = await deployDuel(bank, { registered: false });
        const before = await ledgerBalance(ledger, alice.address);

        const tx = await unregistered.connect(alice).open(seats);

        await expect(tx).to.emit(unregistered, "TableOpened").withArgs(1n, alice.address, seats, false);
        await expect(tx).to.emit(unregistered, "Seated").withArgs(1n, 0, alice.address, ethers.ZeroHash);
        await expect(tx).to.not.emit(ledger, "Escrowed");
        const info = await unregistered.tableInfo(1n);
        expect([info.seats, info.filled, info.staked]).to.deep.equal([BigInt(seats), 1n, false]);
        expect(await unregistered.fundedHandle(1n, 0)).to.equal(ethers.ZeroHash);
        expect(await ledgerBalance(ledger, alice.address)).to.equal(before);
      });
    }

    it("refuses a seat count outside 2 to 4", async function () {
      for (const seats of [0, 1, 5, 255]) {
        await expect(duel.connect(alice).open(seats))
          .to.be.revertedWithCustomError(duel, "InvalidSeatCount")
          .withArgs(seats);
      }
    });

    it("refuses a player already at a table that is not finished", async function () {
      await duel.connect(alice).open(3);
      await expect(duel.connect(alice).open(2))
        .to.be.revertedWithCustomError(duel, "AlreadyAtATable")
        .withArgs(alice.address, 1n);

      await duel.connect(bob).sit(1n);
      await duel.connect(carol).sit(1n);
      await expect(duel.connect(bob).open(2))
        .to.be.revertedWithCustomError(duel, "AlreadyAtATable")
        .withArgs(bob.address, 1n);
    });

    it("cannot open a two-seat table on a ledger that has not registered it", async function () {
      const unregistered = await deployDuel(bank, { registered: false });

      await expect(unregistered.connect(alice).open(2))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(await unregistered.getAddress());
    });
  });

  describe("sit", function () {
    it("takes the next seat, escrows, and the sit that fills the table deals after every stake is locked", async function () {
      await duel.connect(alice).open(2);
      const tx = await duel.connect(bob).sit(1n);
      const receipt = (await tx.wait())!;
      const block = await ethers.provider.getBlock(receipt.blockNumber);
      const numbers = [await duel.numberHandle(1n, 0), await duel.numberHandle(1n, 1)];

      await expect(tx)
        .to.emit(duel, "Seated")
        .withArgs(1n, 1, bob.address, await duel.fundedHandle(1n, 1));
      await expect(tx).to.emit(duel, "Dealt").withArgs(1n, numbers);
      const info = await duel.tableInfo(1n);
      expect(info.players.slice(0, 2)).to.deep.equal([alice.address, bob.address]);
      expect([info.filled, info.status, info.lap, info.playedMask]).to.deep.equal([2n, STATUS.Playing, 0n, 0n]);
      expect(info.deadline).to.equal(BigInt(block!.timestamp + LAP_SECONDS));
      expect(await duel.tableOf(bob.address)).to.equal(1n);
      expect(await duel.lastTableOf(bob.address)).to.equal(1n);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(chips(2 * ESCROW));

      // The escrow is logged before the first number is drawn.
      const escrowed = receipt.logs.findIndex((log) => log.address === ledger.target);
      const dealt = receipt.logs.findIndex((log) => duel.interface.parseLog(log)?.name === "Dealt");
      const firstDraw = receipt.logs.findIndex((log) =>
        fhevm.parseCoprocessorEvents([log]).some((event) => event.eventName === "FheRandBounded"),
      );
      expect(escrowed).to.be.greaterThanOrEqual(0);
      expect(escrowed).to.be.lessThan(firstDraw);
      expect(firstDraw).to.be.lessThan(dealt);

      for (const number of await secretNumbers(duel, 1n)) expect(number).to.be.within(0, 63);
      expect(new Set(numbers).size).to.equal(2);
      for (const number of numbers) expect(typeOfHandle(number)).to.equal("euint8");
    });

    it("does not deal until the last seat of a party table is taken", async function () {
      await duel.connect(alice).open(4);
      await expect(duel.connect(bob).sit(1n)).to.not.emit(duel, "Dealt");
      await expect(duel.connect(carol).sit(1n)).to.not.emit(duel, "Dealt");
      expect((await duel.tableInfo(1n)).status).to.equal(STATUS.Filling);
      expect(await duel.numberHandle(1n, 0)).to.equal(ethers.ZeroHash);

      await expect(duel.connect(dave).sit(1n)).to.emit(duel, "Dealt");
      const info = await duel.tableInfo(1n);
      expect(info.players).to.deep.equal([alice.address, bob.address, carol.address, dave.address]);
      expect(info.status).to.equal(STATUS.Playing);
    });

    it("draws numbers from 0 to 63, and different ones across tables", async function () {
      const seen = new Set<number>();
      const players = (await ethers.getSigners()).slice(6, 18);
      for (let i = 0; i < players.length; i += 4) {
        const id = await startTable(duel, players.slice(i, i + 4));
        for (const number of await secretNumbers(duel, id)) {
          expect(number).to.be.within(0, 63);
          seen.add(number);
        }
      }
      // Twelve uniform draws from 64 values landing on fewer than 4 distinct values would mean a broken draw.
      expect(seen.size).to.be.greaterThan(3);
    });

    it("refuses a full table, a cancelled table, a second seat for the same player and a player seated elsewhere", async function () {
      await startTable(duel, [alice, bob]);
      await expect(duel.connect(carol).sit(1n)).to.be.revertedWithCustomError(duel, "NotFilling").withArgs(1n);

      await duel.connect(carol).open(3);
      await expect(duel.connect(carol).sit(2n))
        .to.be.revertedWithCustomError(duel, "AlreadyAtATable")
        .withArgs(carol.address, 2n);
      await expect(duel.connect(alice).sit(2n))
        .to.be.revertedWithCustomError(duel, "AlreadyAtATable")
        .withArgs(alice.address, 1n);

      await duel.connect(carol).cancel(2n);
      await expect(duel.connect(dave).sit(2n)).to.be.revertedWithCustomError(duel, "NotFilling").withArgs(2n);
    });
  });

  describe("cancel", function () {
    it("lets the opener cancel at any time and refunds exactly what moved", async function () {
      const before = await ledgerBalance(ledger, alice.address);
      await duel.connect(alice).open(2);

      const tx = await duel.connect(alice).cancel(1n);

      await expect(tx).to.emit(duel, "Cancelled").withArgs(1n);
      await expect(tx).to.emit(ledger, "Paid");
      expect((await duel.tableInfo(1n)).status).to.equal(STATUS.Cancelled);
      expect(await duel.tableOf(alice.address)).to.equal(0n);
      expect(await duel.lastTableOf(alice.address)).to.equal(1n);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(before);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(0n);
      // Free to open again.
      await duel.connect(alice).open(2);
      expect(await duel.tableOf(alice.address)).to.equal(2n);
    });

    it("refunds nothing to an opener whose escrow did not move, and takes nothing", async function () {
      await fundPlayer(bank, poor[0], chips(ESCROW - 1));
      await duel.connect(poor[0]).open(2);
      expect(await ledgerBalance(ledger, poor[0].address)).to.equal(chips(ESCROW - 1));

      await duel.connect(poor[0]).cancel(1n);

      expect(await ledgerBalance(ledger, poor[0].address)).to.equal(chips(ESCROW - 1));
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(0n);
    });

    it("lets anyone cancel once FILL_SECONDS have passed, and nobody but the opener before", async function () {
      await duel.connect(alice).open(3);
      await duel.connect(bob).sit(1n);
      const deadline = (await duel.tableInfo(1n)).deadline;

      for (const who of [bob, stranger]) {
        await expect(duel.connect(who).cancel(1n))
          .to.be.revertedWithCustomError(duel, "NotYetCancellable")
          .withArgs(1n, deadline);
      }
      await time.setNextBlockTimestamp(deadline - 1n);
      await expect(duel.connect(stranger).cancel(1n))
        .to.be.revertedWithCustomError(duel, "NotYetCancellable")
        .withArgs(1n, deadline);

      await time.setNextBlockTimestamp(deadline);
      const tx = await duel.connect(stranger).cancel(1n);
      await expect(tx).to.emit(duel, "Cancelled").withArgs(1n);
      // A party table moved no chips, so it pays none back.
      await expect(tx).to.not.emit(ledger, "Paid");
      for (const player of [alice, bob]) expect(await duel.tableOf(player.address)).to.equal(0n);
    });

    it("refuses a table that is no longer filling", async function () {
      await startTable(duel, [alice, bob]);
      await expect(duel.connect(alice).cancel(1n)).to.be.revertedWithCustomError(duel, "NotFilling").withArgs(1n);

      await duel.connect(carol).open(2);
      await duel.connect(carol).cancel(2n);
      await expect(duel.connect(carol).cancel(2n)).to.be.revertedWithCustomError(duel, "NotFilling").withArgs(2n);
    });
  });

  describe("play", function () {
    it("refuses a caller who is not at a table, and a table not dealt yet", async function () {
      const sealed = await seal(duel, stranger, true, 0);
      await expect(duel.connect(stranger).play(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(duel, "NotAtATable")
        .withArgs(stranger.address);

      await duel.connect(alice).open(2);
      await expect(play(duel, alice, true))
        .to.be.revertedWithCustomError(duel, "NotPlaying")
        .withArgs(1n);
    });

    it("seals the move, readable by the contract only, and waits for the other seats", async function () {
      const id = await startTable(duel, [alice, bob]);
      const tx = await play(duel, bob, true, 7);

      const stayHandle = await duel.stayHandle(id, 0, 1);
      expect(stayHandle).to.not.equal(ethers.ZeroHash);
      const played = (await tx.wait())!.logs
        .map((log) => duel.interface.parseLog(log))
        .find((e) => e?.name === "Played");
      expect(played!.args.slice(0, 4)).to.deep.equal([id, 0n, 1n, stayHandle]);
      expect(typeOfHandle(played!.args.call)).to.equal("euint8");
      await expect(tx).to.not.emit(duel, "LapClosed");

      const info = await duel.tableInfo(id);
      expect([info.lap, info.playedMask]).to.deep.equal([0n, 2n]);
      // Calls before lap 2 are not kept.
      expect(await duel.callHandle(id, 1)).to.equal(ethers.ZeroHash);
      expect(await duel.stayHandle(id, 0, 0)).to.equal(ethers.ZeroHash);
    });

    it("refuses a second play in the same lap", async function () {
      const id = await startTable(duel, [alice, bob, carol]);
      await play(duel, alice, true);

      await expect(play(duel, alice, false))
        .to.be.revertedWithCustomError(duel, "AlreadyPlayed")
        .withArgs(id, 0, 0);
    });

    it("closes the lap with the play that completes it, then opens the next lap", async function () {
      const id = await startTable(duel, [alice, bob]);
      await play(duel, alice, false);
      const tx = await play(duel, bob, true);
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);

      await expect(tx).to.emit(duel, "LapClosed").withArgs(id, 0, 3);
      const info = await duel.tableInfo(id);
      expect([info.lap, info.playedMask, info.status]).to.deep.equal([1n, 0n, STATUS.Playing]);
      expect(info.actedMasks.map(Number)).to.deep.equal([3, 0, 0]);
      expect(info.deadline).to.equal(BigInt(block!.timestamp + LAP_SECONDS));
    });

    it("keeps the call sent with lap 2, taken modulo 64, and moves to Settling after it", async function () {
      const id = await startTable(duel, [alice, bob]);
      await playLap(duel, [alice, bob], [STAY, PASS]);
      await playLap(duel, [alice, bob], [PASS, PASS]);
      await play(duel, alice, true, 64 + 5);
      const tx = await play(duel, bob, false, 255);

      await expect(tx).to.emit(duel, "LapClosed").withArgs(id, 2, 3);
      const info = await duel.tableInfo(id);
      expect([info.lap, info.status, info.deadline]).to.deep.equal([3n, STATUS.Settling, 0n]);
      expect(info.actedMasks.map(Number)).to.deep.equal([3, 3, 3]);
      await expect(play(duel, alice, true))
        .to.be.revertedWithCustomError(duel, "NotPlaying")
        .withArgs(id);

      const opened = await settleAndOpen(duel, id);
      expect(opened.calls).to.deep.equal([5, 63]);
    });

    it("refuses a sealed move sent again in a later lap, and accepts a fresh seal of the same move", async function () {
      const id = await startTable(duel, [alice, bob]);
      const sealed = await seal(duel, alice, true, 9);
      await duel.connect(alice).play(sealed.stay, sealed.call, sealed.proof);
      await play(duel, bob, true);

      await expect(duel.connect(alice).play(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(duel, "SealedMoveReused")
        .withArgs(id, 1, 0);
      await play(duel, alice, true, 9);
      expect((await duel.tableInfo(id)).playedMask).to.equal(1n);
    });

    it("refuses a sealed move made by another account or for another contract", async function () {
      await startTable(duel, [alice, bob]);
      const byBob = await seal(duel, bob, true, 0);
      await expect(duel.connect(alice).play(byBob.stay, byBob.call, byBob.proof)).to.be.reverted;

      const elsewhere = await seal(ledger, alice, true, 0);
      await expect(duel.connect(alice).play(elsewhere.stay, elsewhere.call, elsewhere.proof)).to.be.reverted;
      expect((await duel.tableInfo(1n)).playedMask).to.equal(0n);
    });

    it("refuses a move without an input proof, even one naming handles the seat may use", async function () {
      // With an empty proof the protocol skips input verification and takes any handle on the sender's list,
      // of any type. An opponent's number (a euint8) kept as a STAY would make every lap close revert and lock
      // the table, its seats and its escrows for good. The seat here never held chips, so it risks nothing.
      const id = await startTable(duel, [alice, poor[0]]);
      const aliceNumber = await duel.numberHandle(id, 0);
      await expect(duel.connect(poor[0]).play(aliceNumber, aliceNumber, "0x"))
        .to.be.revertedWithCustomError(duel, "MissingInputProof")
        .withArgs(id, 0, 1);
      await expect(duel.connect(poor[0]).play(ethers.ZeroHash, ethers.ZeroHash, "0x"))
        .to.be.revertedWithCustomError(duel, "MissingInputProof")
        .withArgs(id, 0, 1);
      expect((await duel.tableInfo(id)).playedMask).to.equal(0n);

      await play(duel, poor[0], true);
      await expect(play(duel, alice, true))
        .to.emit(duel, "LapClosed")
        .withArgs(id, 0, 3);
    });

    it("refuses handles of the wrong type or outside the proof, so a lap-2 call cannot stop settle", async function () {
      const id = await startTable(duel, [alice, bob]);
      await playLap(duel, [alice, bob], [PASS, PASS]);
      await playLap(duel, [alice, bob], [PASS, PASS]);

      // Bob holds an ebool of his own (his glance) and puts his euint64 ledger balance on the Duel's list.
      await mined(duel.connect(bob).glance());
      const glanceBit = await duel.glanceHandle(id, 1);
      const balance = await ledger.balanceOf(bob.address);
      await (await (await aclOf(duelAddress, bob)).allow(balance, duelAddress)).wait();
      await expect(duel.connect(bob).play(glanceBit, balance, "0x"))
        .to.be.revertedWithCustomError(duel, "MissingInputProof")
        .withArgs(id, 2, 1);

      // A real proof covers its own handles only, each with its own type.
      const sealed = await seal(duel, bob, true, 5);
      await expect(duel.connect(bob).play(glanceBit, balance, sealed.proof)).to.be.reverted;
      await expect(duel.connect(bob).play(sealed.call, sealed.stay, sealed.proof)).to.be.reverted;

      await duel.connect(bob).play(sealed.stay, sealed.call, sealed.proof);
      await play(duel, alice, true, 9);
      expect(typeOfHandle(await duel.callHandle(id, 1))).to.equal("euint8");
      const opened = await settleAndOpen(duel, id);
      expect(opened.calls).to.deep.equal([9, 5]);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof)).to.emit(duel, "DuelProven");
    });

    it("keeps every opened handle distinct: two seats cannot send one handle as their call", async function () {
      const players = [alice, bob, carol];
      const id = await startTable(duel, players);
      await playLap(duel, players, [PASS, PASS, PASS]);
      await playLap(duel, players, [PASS, PASS, PASS]);

      // Alice and Bob may both use Carol's number, and each glances to hold a fresh ebool of its own.
      const carolNumber = await duel.numberHandle(id, 2);
      const glances: string[] = [];
      for (const [seat, player] of [alice, bob].entries()) {
        await mined(duel.connect(player).glance());
        glances.push(await duel.glanceHandle(id, seat));
        await expect(duel.connect(player).play(glances[seat], carolNumber, "0x"))
          .to.be.revertedWithCustomError(duel, "MissingInputProof")
          .withArgs(id, 2, seat);
      }

      await playLap(duel, players, [PASS, PASS, PASS]);
      const opened = await settleAndOpen(duel, id);
      expect(new Set(opened.handles).size).to.equal(opened.handles.length);
      // A glance bit is never opened.
      for (const glance of glances) expect(opened.handles).to.not.include(glance);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof)).to.emit(duel, "DuelProven");
    });
  });

  describe("closeLap", function () {
    it("refuses before the lap clock runs out and lets anyone close it from then on; the absent seat passed", async function () {
      const id = await startTable(duel, [alice, bob, carol]);
      await play(duel, alice, true);
      await play(duel, carol, true);
      const deadline = (await duel.tableInfo(id)).deadline;

      await time.setNextBlockTimestamp(deadline - 1n);
      await expect(duel.connect(stranger).closeLap(id))
        .to.be.revertedWithCustomError(duel, "LapStillOpen")
        .withArgs(id, deadline);

      await time.setNextBlockTimestamp(deadline);
      await expect(duel.connect(stranger).closeLap(id)).to.emit(duel, "LapClosed").withArgs(id, 0, 0b101);
      expect(await duel.stayHandle(id, 0, 1)).to.equal(ethers.ZeroHash);
      expect((await duel.tableInfo(id)).lap).to.equal(1n);
    });

    it("accepts a late play while the lap is still open after its clock", async function () {
      const id = await startTable(duel, [alice, bob]);
      await idleLap();
      await play(duel, alice, false);
      await expect(play(duel, bob, false))
        .to.emit(duel, "LapClosed")
        .withArgs(id, 0, 3);
    });

    it("counts a play in the lap open when it is mined: one that lands after closeLap is the next lap's", async function () {
      // `play` names no lap (docs/DUEL.md, step 5). Bob's lap-1 move, mined after Alice closes lap 1, is his
      // lap-2 move: the call 0 sent before lap 2 is kept, and his real lap-2 play is refused.
      const id = await startTable(duel, [alice, bob]);
      await playLap(duel, [alice, bob], [PASS, PASS]);
      await play(duel, alice, false);
      await idleLap();
      await expect(duel.connect(alice).closeLap(id)).to.emit(duel, "LapClosed").withArgs(id, 1, 0b01);

      await expect(play(duel, bob, true, 0)).to.emit(duel, "Played");
      const info = await duel.tableInfo(id);
      expect([info.lap, info.playedMask]).to.deep.equal([2n, 0b10n]);
      expect(await duel.callHandle(id, 1)).to.not.equal(ethers.ZeroHash);
      await expect(play(duel, bob, false, 40))
        .to.be.revertedWithCustomError(duel, "AlreadyPlayed")
        .withArgs(id, 2, 1);
    });

    it("closes laps nobody played, all the way to Settling", async function () {
      const id = await startTable(duel, [alice, bob]);
      for (let lap = 0; lap < 3; lap++) {
        await idleLap();
        await expect(duel.connect(stranger).closeLap(id)).to.emit(duel, "LapClosed").withArgs(id, lap, 0);
      }
      expect((await duel.tableInfo(id)).status).to.equal(STATUS.Settling);
      await expect(duel.connect(stranger).closeLap(id)).to.be.revertedWithCustomError(duel, "NotPlaying").withArgs(id);
    });

    it("refuses a table still filling", async function () {
      await duel.connect(alice).open(2);
      await expect(duel.closeLap(1n)).to.be.revertedWithCustomError(duel, "NotPlaying").withArgs(1n);
    });
  });

  describe("glance", function () {
    it("grants the seat one bit, is my number at least the line, and records the lap", async function () {
      const id = await startTable(duel, [alice, bob]);
      await playLap(duel, [alice, bob], [PASS, PASS]);

      const tx = await duel.connect(bob).glance();

      const handle = await duel.glanceHandle(id, 1);
      await expect(tx).to.emit(duel, "Glanced").withArgs(id, 1, 1, handle);
      expect((await duel.tableInfo(id)).glanceLap.map(Number)).to.deep.equal([NONE, 1, NONE, NONE]);
      const [, number] = await secretNumbers(duel, id);
      const clear = await decryptAs(duel, bob, [handle]);
      expect(clear[handle]).to.equal(number >= GLANCE_LINE);
      expect(await duel.glanceHandle(id, 0)).to.equal(ethers.ZeroHash);
    });

    it("refuses a second glance, a player not at a table, and a table not playing", async function () {
      const id = await startTable(duel, [alice, bob]);
      await duel.connect(alice).glance();
      await expect(duel.connect(alice).glance()).to.be.revertedWithCustomError(duel, "AlreadyGlanced").withArgs(id, 0);
      await expect(duel.connect(stranger).glance())
        .to.be.revertedWithCustomError(duel, "NotAtATable")
        .withArgs(stranger.address);

      await duel.connect(carol).open(2);
      await expect(duel.connect(carol).glance()).to.be.revertedWithCustomError(duel, "NotPlaying").withArgs(2n);
      await playThrough(duel, [alice, bob], PASS);
      await expect(duel.connect(bob).glance()).to.be.revertedWithCustomError(duel, "NotPlaying").withArgs(id);
    });
  });

  describe("show", function () {
    it("grants the target its own number, in public", async function () {
      const id = await startTable(duel, [alice, bob, carol]);
      const number = await duel.numberHandle(id, 2);
      await expect(decryptAs(duel, carol, [number])).to.be.rejectedWith("not authorized");

      await expect(duel.connect(alice).show(2)).to.emit(duel, "Shown").withArgs(id, 0, 2);

      expect((await duel.tableInfo(id)).showTarget.map(Number)).to.deep.equal([2, NONE, NONE, NONE]);
      const [, , carols] = await secretNumbers(duel, id);
      expect(Number((await decryptAs(duel, carol, [number]))[number])).to.equal(carols);
    });

    it("refuses a second Show, the seat itself, a seat past the last, and tables not playing", async function () {
      const id = await startTable(duel, [alice, bob]);
      for (const target of [0, 2, 3, 255]) {
        await expect(duel.connect(alice).show(target))
          .to.be.revertedWithCustomError(duel, "InvalidTarget")
          .withArgs(id, target);
      }
      await duel.connect(alice).show(1);
      await expect(duel.connect(alice).show(1)).to.be.revertedWithCustomError(duel, "AlreadyShowed").withArgs(id, 0);
      await expect(duel.connect(stranger).show(0))
        .to.be.revertedWithCustomError(duel, "NotAtATable")
        .withArgs(stranger.address);

      await duel.connect(carol).open(2);
      await expect(duel.connect(carol).show(1)).to.be.revertedWithCustomError(duel, "NotPlaying").withArgs(2n);
    });
  });

  describe("settle", function () {
    it("refuses a table whose laps are not all closed, and a table already settled", async function () {
      await duel.connect(alice).open(2);
      await expect(duel.settle(1n)).to.be.revertedWithCustomError(duel, "NotSettling").withArgs(1n);
      await duel.connect(bob).sit(1n);
      await playLap(duel, [alice, bob], [PASS, PASS]);
      await expect(duel.settle(1n)).to.be.revertedWithCustomError(duel, "NotSettling").withArgs(1n);

      await playLap(duel, [alice, bob], [PASS, PASS]);
      await playLap(duel, [alice, bob], [PASS, PASS]);
      await duel.connect(stranger).settle(1n);
      await expect(duel.settle(1n)).to.be.revertedWithCustomError(duel, "NotSettling").withArgs(1n);
    });

    it("lets anyone settle: pays, opens every hidden value and frees the seats", async function () {
      const id = await startTable(duel, [alice, bob]);
      await playThrough(duel, [alice, bob], STAY);

      const tx = await duel.connect(stranger).settle(id);

      await expect(tx).to.emit(duel, "Settled").withArgs(id);
      const receipt = (await tx.wait())!;
      const paid = receipt.logs.filter((log) => ledger.interface.parseLog(log)?.name === "Paid");
      expect(paid).to.have.length(2);
      expect((await duel.tableInfo(id)).status).to.equal(STATUS.Settled);
      for (const player of [alice, bob]) {
        expect(await duel.tableOf(player.address)).to.equal(0n);
        expect(await duel.lastTableOf(player.address)).to.equal(id);
      }
      const acl = await aclOf(duelAddress);
      for (const handle of await duel.handlesToOpen(id))
        expect(await acl.isAllowedForDecryption(handle)).to.equal(true);

      // Both may sit down again.
      const next = await startTable(duel, [bob, alice]);
      expect(await duel.tableOf(alice.address)).to.equal(next);
    });
  });

  describe("proveDuel", function () {
    let id: bigint;
    let opened: Opened;

    beforeEach(async function () {
      id = await startTable(duel, [alice, bob]);
      await duel.connect(bob).glance();
      await playLap(duel, [alice, bob], [STAY, STAY]);
      await playLap(duel, [alice, bob], [PASS, STAY]);
      await playLap(
        duel,
        [alice, bob],
        [
          { stay: true, call: 30 },
          { stay: false, call: 12 },
        ],
      );
      opened = await settleAndOpen(duel, id);
    });

    it("accepts the key network's proof from anyone and records the result", async function () {
      const tx = await duel.connect(stranger).proveDuel(id, opened.cleartexts, opened.proof);

      await expect(tx).to.emit(duel, "DuelProven").withArgs(id, opened.owed, true);
      const info = await duel.tableInfo(id);
      expect([info.proven, info.allFunded]).to.deep.equal([true, true]);
      expect(info.owed.map(Number)).to.deep.equal([...opened.owed, 0, 0]);
      expect(await replayed(opened)).to.deep.equal(opened.owed);
    });

    it("refuses to prove twice", async function () {
      await duel.proveDuel(id, opened.cleartexts, opened.proof);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof))
        .to.be.revertedWithCustomError(duel, "AlreadyProven")
        .withArgs(id);
    });

    it("refuses a table that is not settled", async function () {
      await duel.connect(alice).open(2);
      const filling = await duel.tableCount();
      await expect(duel.proveDuel(filling, "0x", "0x"))
        .to.be.revertedWithCustomError(duel, "NotSettled")
        .withArgs(filling);
      await expect(duel.handlesToOpen(filling)).to.be.revertedWithCustomError(duel, "NotSettled").withArgs(filling);
      await duel.connect(alice).cancel(filling);
      await expect(duel.proveDuel(filling, "0x", "0x"))
        .to.be.revertedWithCustomError(duel, "NotSettled")
        .withArgs(filling);

      const settling = await startTable(duel, [carol, dave]);
      await playThrough(duel, [carol, dave], PASS);
      await expect(duel.proveDuel(settling, "0x", "0x"))
        .to.be.revertedWithCustomError(duel, "NotSettled")
        .withArgs(settling);
    });

    it("rejects tampered cleartexts and the proof of another table", async function () {
      const tampered = encodeDuel(opened.facts, { ...opened, owed: [opened.owed[0] + 1, opened.owed[1] - 1] });
      await expect(duel.proveDuel(id, tampered, opened.proof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
      await expect(duel.proveDuel(id, opened.cleartexts, "0x")).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "EmptyDecryptionProof"),
      );

      const other = await startTable(duel, [carol, dave]);
      await playThrough(duel, [carol, dave], PASS);
      await duel.settle(other);
      await expect(duel.proveDuel(other, opened.cleartexts, opened.proof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
      expect((await duel.tableInfo(id)).proven).to.equal(false);
    });

    it("rejects signed values whose replay gives another owed amount, naming the seat", async function () {
      // The local key network signs whatever it is given: the signatures are valid, the arithmetic is not.
      const lie = { ...opened, owed: [opened.owed[0] + 1, opened.owed[1] - 1] };
      const cleartexts = encodeDuel(opened.facts, lie);
      const proof = await signAsLocalKeyNetwork(duel, opened.handles, cleartexts);

      await expect(duel.proveDuel(id, cleartexts, proof))
        .to.be.revertedWithCustomError(duel, "ReplayMismatch")
        .withArgs(id, 0, lie.owed[0], opened.owed[0]);

      // A lie about a number changes the replay too.
      const number = { ...opened, numbers: [opened.numbers[0], (opened.numbers[1] + 32) % 64] };
      const numberText = encodeDuel(opened.facts, number);
      const numberProof = await signAsLocalKeyNetwork(duel, opened.handles, numberText);
      const relied = await replayed({ ...opened, ...number });
      if (relied[0] !== opened.owed[0] || relied[1] !== opened.owed[1]) {
        await expect(duel.proveDuel(id, numberText, numberProof)).to.be.revertedWithCustomError(duel, "ReplayMismatch");
      }
    });

    it("rejects signed values out of range and cleartexts of the wrong length", async function () {
      const outOfRange = encodeDuel(opened.facts, { ...opened, numbers: [64, opened.numbers[1]] });
      const proof = await signAsLocalKeyNetwork(duel, opened.handles, outOfRange);
      await expect(duel.proveDuel(id, outOfRange, proof))
        .to.be.revertedWithCustomError(duel, "InvalidCleartexts")
        .withArgs(id);

      const owedTooHigh = encodeDuel(opened.facts, { ...opened, owed: [97, opened.owed[1]] });
      const owedProof = await signAsLocalKeyNetwork(duel, opened.handles, owedTooHigh);
      await expect(duel.proveDuel(id, owedTooHigh, owedProof))
        .to.be.revertedWithCustomError(duel, "InvalidCleartexts")
        .withArgs(id);

      const short = ethers.dataSlice(opened.cleartexts, 0, ethers.dataLength(opened.cleartexts) - 32);
      const shortProof = await signAsLocalKeyNetwork(duel, opened.handles, short);
      await expect(duel.proveDuel(id, short, shortProof))
        .to.be.revertedWithCustomError(duel, "InvalidCleartexts")
        .withArgs(id);
    });

    it("accepts values signed by the local key network when they are the real ones", async function () {
      const proof = await signAsLocalKeyNetwork(duel, opened.handles, opened.cleartexts);
      await expect(duel.proveDuel(id, opened.cleartexts, proof)).to.emit(duel, "DuelProven");
    });
  });

  describe("views", function () {
    it("lists the opened handles in the order of docs/DUEL.md, all distinct", async function () {
      const players = [alice, bob, carol];
      const id = await startTable(duel, players);
      await playLap(duel, players, [STAY, null, PASS]);
      await idleLap();
      await duel.closeLap(id);
      await playLap(duel, players, [PASS, PASS, PASS]);
      await playLap(duel, players, [null, STAY, { stay: true, call: 3 }]);
      await idleLap();
      await duel.closeLap(id);
      await duel.settle(id);

      const handles = await duel.handlesToOpen(id);
      const numbers = await Promise.all([0, 1, 2].map((seat) => duel.numberHandle(id, seat)));
      const stays = [
        await duel.stayHandle(id, 0, 0),
        await duel.stayHandle(id, 0, 2),
        ...(await Promise.all([0, 1, 2].map((seat) => duel.stayHandle(id, 1, seat)))),
        await duel.stayHandle(id, 2, 1),
        await duel.stayHandle(id, 2, 2),
      ];
      const calls = [await duel.callHandle(id, 1), await duel.callHandle(id, 2)];
      const owed = await Promise.all([0, 1, 2].map((seat) => duel.owedHandle(id, seat)));
      expect(handles).to.deep.equal([...numbers, ...stays, ...calls, ...owed]);
      expect(new Set(handles).size).to.equal(handles.length);
      expect(handles.map(typeOfHandle)).to.deep.equal([
        ...Array(3).fill("euint8"),
        ...Array(7).fill("ebool"),
        ...Array(2).fill("euint8"),
        ...Array(3).fill("euint8"),
      ]);
      // Seats that did not play have no handle.
      expect(await duel.stayHandle(id, 0, 1)).to.equal(ethers.ZeroHash);
      expect(await duel.stayHandle(id, 2, 0)).to.equal(ethers.ZeroHash);
      expect(await duel.callHandle(id, 0)).to.equal(ethers.ZeroHash);
    });

    it("returns zero handles for seats and laps out of range, and for a party table's funded bits", async function () {
      const id = await startTable(duel, [alice, bob, carol]);
      for (const seat of [3, 255]) {
        expect(await duel.numberHandle(id, seat)).to.equal(ethers.ZeroHash);
        expect(await duel.stayHandle(id, 0, seat)).to.equal(ethers.ZeroHash);
        expect(await duel.callHandle(id, seat)).to.equal(ethers.ZeroHash);
        expect(await duel.glanceHandle(id, seat)).to.equal(ethers.ZeroHash);
        expect(await duel.fundedHandle(id, seat)).to.equal(ethers.ZeroHash);
        expect(await duel.owedHandle(id, seat)).to.equal(ethers.ZeroHash);
      }
      for (const lap of [3, 255]) expect(await duel.stayHandle(id, lap, 0)).to.equal(ethers.ZeroHash);
      for (const seat of [0, 1, 2]) expect(await duel.fundedHandle(id, seat)).to.equal(ethers.ZeroHash);
      expect(await secretOwed(duel, id)).to.deep.equal([ESCROW, ESCROW, ESCROW]);
    });
  });

  describe("who can decrypt what", function () {
    for (const seats of [2, 3, 4]) {
      it(`at ${seats} seats, lets every other seat decrypt a number and refuses its wearer until a Show`, async function () {
        const players = [alice, bob, carol, dave].slice(0, seats);
        const id = await startTable(duel, players);
        const numbers = await secretNumbers(duel, id);
        const acl = await aclOf(duelAddress);

        for (let seat = 0; seat < seats; seat++) {
          const handle = await duel.numberHandle(id, seat);
          for (let reader = 0; reader < seats; reader++) {
            if (reader === seat) {
              expect(await acl.persistAllowed(handle, players[reader].address)).to.equal(false);
              await expect(decryptAs(duel, players[reader], [handle])).to.be.rejectedWith(
                `User ${players[reader].address} is not authorized to user decrypt handle ${handle}`,
              );
            } else {
              const clear = await decryptAs(duel, players[reader], [handle]);
              expect(Number(clear[handle])).to.equal(numbers[seat]);
            }
          }
          expect(await acl.persistAllowed(handle, duelAddress)).to.equal(true);
          expect(await acl.persistAllowed(handle, stranger.address)).to.equal(false);
          expect(await acl.persistAllowed(handle, await ledger.getAddress())).to.equal(false);
          expect(await acl.isAllowedForDecryption(handle)).to.equal(false);
          await expect(decryptAs(duel, stranger, [handle])).to.be.rejectedWith("not authorized");
        }

        await duel.connect(players[seats - 1]).show(0);
        const own = await duel.numberHandle(id, 0);
        expect(Number((await decryptAs(duel, players[0], [own]))[own])).to.equal(numbers[0]);
        if (seats > 2) {
          const other = await duel.numberHandle(id, 1);
          await expect(decryptAs(duel, players[1], [other])).to.be.rejectedWith("not authorized");
        }
      });
    }

    it("keeps each STAY or PASS the contract's alone until its lap closes, then shows it to every seat", async function () {
      const players = [alice, bob, carol];
      const id = await startTable(duel, players);
      const acl = await aclOf(duelAddress);
      await play(duel, alice, true);
      await play(duel, bob, false);
      const sealed = [await duel.stayHandle(id, 0, 0), await duel.stayHandle(id, 0, 1)];

      for (const handle of sealed) {
        expect(await acl.persistAllowed(handle, duelAddress)).to.equal(true);
        for (const player of [...players, stranger]) {
          expect(await acl.persistAllowed(handle, player.address)).to.equal(false);
          await expect(decryptAs(duel, player, [handle])).to.be.rejectedWith("not authorized");
        }
      }

      await play(duel, carol, false);

      const all = [...sealed, await duel.stayHandle(id, 0, 2)];
      for (const player of players) {
        const clear = await decryptAs(duel, player, all);
        expect(all.map((handle) => clear[handle])).to.deep.equal([true, false, false]);
      }
      await expect(decryptAs(duel, stranger, [all[0]])).to.be.rejectedWith("not authorized");
      expect(await acl.isAllowedForDecryption(all[0])).to.equal(false);
    });

    it("gives a glance bit to its seat only", async function () {
      const players = [alice, bob, carol];
      const id = await startTable(duel, players);
      await duel.connect(carol).glance();
      const handle = await duel.glanceHandle(id, 2);
      const acl = await aclOf(duelAddress);

      await decryptAs(duel, carol, [handle]);
      for (const other of [alice, bob, stranger]) {
        expect(await acl.persistAllowed(handle, other.address)).to.equal(false);
        await expect(decryptAs(duel, other, [handle])).to.be.rejectedWith("not authorized");
      }
    });

    it("lets a seat read its own number through another seat's delegation, which the ACL shows in public", async function () {
      // The way around Show that leaves no grant on the handle (docs/DUEL.md, "What the access list cannot
      // stop"): a verifier must look for this event, or ask isHandleDelegatedForUserDecryption, not only
      // persistAllowed.
      const players = [alice, bob, carol];
      const id = await startTable(duel, players);
      const own = await duel.numberHandle(id, 0);
      const [number] = await secretNumbers(duel, id);
      const acl = await aclOf(duelAddress, bob);

      const now = (await ethers.provider.getBlock("latest"))!.timestamp;
      await expect(acl.delegateForUserDecryption(alice.address, duelAddress, BigInt(now + 7200)))
        .to.emit(acl, "DelegatedForUserDecryption")
        .withArgs(bob.address, alice.address, duelAddress, anyValue, anyValue, anyValue);
      expect(await acl.persistAllowed(own, alice.address)).to.equal(false);
      expect(await acl.isHandleDelegatedForUserDecryption(bob.address, alice.address, duelAddress, own)).to.equal(true);
      // Carol was never asked, so her delegation shows nothing.
      expect(await acl.isHandleDelegatedForUserDecryption(carol.address, alice.address, duelAddress, own)).to.equal(
        false,
      );

      const { publicKey, privateKey } = fhevm.generateKeypair();
      const start = Math.floor(Date.now() / 1000);
      const eip712 = fhevm.createDelegatedUserDecryptEIP712(publicKey, [duelAddress], bob.address, start, 1);
      const signature = await alice.signTypedData(
        eip712.domain,
        { DelegatedUserDecryptRequestVerification: [...eip712.types.DelegatedUserDecryptRequestVerification] },
        eip712.message,
      );
      const clear = await fhevm.delegatedUserDecrypt(
        [{ handle: own, contractAddress: duelAddress }],
        privateKey,
        publicKey,
        signature,
        [duelAddress],
        bob.address,
        alice.address,
        start,
        1,
      );
      expect(Number(clear[own as `0x${string}`])).to.equal(number);
    });

    it("keeps calls, owed amounts and funded bits the contract's alone, until settle opens them to everyone", async function () {
      const players = [alice, bob];
      const id = await startTable(duel, players);
      await playLap(duel, players, [STAY, PASS]);
      await playLap(duel, players, [STAY, PASS]);
      await playLap(duel, players, [
        { stay: true, call: 3 },
        { stay: true, call: 4 },
      ]);
      const acl = await aclOf(duelAddress);
      const hidden = [
        ...(await Promise.all([0, 1].map((seat) => duel.callHandle(id, seat)))),
        ...(await Promise.all([0, 1].map((seat) => duel.owedHandle(id, seat)))),
        ...(await Promise.all([0, 1].map((seat) => duel.fundedHandle(id, seat)))),
      ];
      for (const handle of hidden) {
        expect(await acl.persistAllowed(handle, duelAddress)).to.equal(true);
        for (const player of [...players, stranger]) {
          expect(await acl.persistAllowed(handle, player.address)).to.equal(false);
        }
        expect(await acl.isAllowedForDecryption(handle)).to.equal(false);
      }
      await expect(fhevm.publicDecrypt([hidden[0]])).to.be.rejectedWith("is not allowed for public decryption");

      await duel.settle(id);

      const opened = await duel.handlesToOpen(id);
      for (const handle of opened) {
        expect(await acl.isAllowedForDecryption(handle)).to.equal(true);
        for (const player of players) {
          if (hidden.includes(handle)) expect(await acl.persistAllowed(handle, player.address)).to.equal(false);
        }
      }
      // Settle wrote new owed handles: the ones opened are the final amounts.
      const finalOwed = await Promise.all([0, 1].map((seat) => duel.owedHandle(id, seat)));
      for (const handle of finalOwed) expect(opened).to.include(handle);
    });
  });

  describe("same shape whatever the values", function () {
    it("runs the same encrypted operations and logs for a STAY and a PASS, closing or not, in every lap", async function () {
      const a = await startTable(duel, [alice, bob]);
      const b = await startTable(duel, [carol, dave]);
      expect([a, b]).to.deep.equal([1n, 2n]);

      for (let lap = 0; lap < 3; lap++) {
        const stay = await mined(play(duel, alice, true, 0));
        const pass = await mined(play(duel, carol, false, 63));
        expect(operations(stay)).to.deep.equal(operations(pass));
        expect(logShape(stay)).to.deep.equal(logShape(pass));

        const closingStay = await mined(play(duel, bob, true, 40));
        const closingPass = await mined(play(duel, dave, false, 1));
        expect(operations(closingStay)).to.deep.equal(operations(closingPass));
        expect(logShape(closingStay)).to.deep.equal(logShape(closingPass));
      }

      const settleA = await mined(duel.settle(a));
      const settleB = await mined(duel.settle(b));
      expect(operations(settleA)).to.deep.equal(operations(settleB));
      expect(logShape(settleA)).to.deep.equal(logShape(settleB));
    });

    it("runs the same encrypted operations and logs whether or not the escrow was funded", async function () {
      // A player one chip short of the escrow. (An account that never held chips costs the ledger one extra
      // encryption of its empty balance, which says nothing more than its public deposit history does. The
      // same goes for the Duel's own balance on its very first escrow, so one table opens and closes first.)
      await duel.connect(dave).open(2);
      await duel.connect(dave).cancel(1n);
      await fundPlayer(bank, poor[0], chips(ESCROW - 1));
      const funded = await mined(duel.connect(alice).open(2));
      const unfunded = await mined(duel.connect(poor[0]).open(2));
      expect(operations(funded)).to.deep.equal(operations(unfunded));
      expect(logShape(funded)).to.deep.equal(logShape(unfunded));

      const fundedSit = await mined(duel.connect(bob).sit(2n));
      await fundPlayer(bank, poor[1], chips(ESCROW - 1));
      const unfundedSit = await mined(duel.connect(poor[1]).sit(3n));
      expect(operations(fundedSit)).to.deep.equal(operations(unfundedSit));
      expect(logShape(fundedSit)).to.deep.equal(logShape(unfundedSit));
    });
  });

  describe("payouts and refunds", function () {
    /** The players' ledger balances, then the Duel's. The debugger reads one value at a time. */
    async function balances(players: HardhatEthersSigner[]): Promise<bigint[]> {
      const read: bigint[] = [];
      for (const account of [...players.map((p) => p.address), duelAddress])
        read.push(await ledgerBalance(ledger, account));
      return read;
    }

    it("pays each seat what it is owed when both escrows moved; every chip escrowed comes back out", async function () {
      const players = [alice, bob];
      const before = await balances(players);
      const id = await startTable(duel, players);
      await duel.connect(alice).glance();
      await playLap(duel, players, [STAY, STAY]);
      await playLap(duel, players, [STAY, PASS]);
      await playLap(duel, players, [
        { stay: false, call: 20 },
        { stay: true, call: 40 },
      ]);
      const opened = await settleAndOpen(duel, id);
      const after = await balances(players);

      expect(opened.funded).to.deep.equal([true, true]);
      expect(opened.owed[0] + opened.owed[1]).to.equal(2 * ESCROW);
      expect(after[0] - before[0]).to.equal(chips(opened.owed[0] - ESCROW));
      expect(after[1] - before[1]).to.equal(chips(opened.owed[1] - ESCROW));
      // Conservation: what the Duel escrowed is exactly what it paid.
      expect(after[2]).to.equal(before[2]);
      expect(after[0] + after[1]).to.equal(before[0] + before[1]);
      expect(await replayed(opened)).to.deep.equal(opened.owed);
    });

    it("gives each seat back exactly what it put in when only one escrow moved, whatever the game", async function () {
      const short = poor[0];
      await fundPlayer(bank, short, chips(ESCROW - 1));
      const players = [alice, short];
      const before = await balances(players);
      const id = await startTable(duel, players);
      await playThrough(duel, players, STAY);
      const opened = await settleAndOpen(duel, id);
      const after = await balances(players);

      expect(opened.funded).to.deep.equal([true, false]);
      expect(after).to.deep.equal(before);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof))
        .to.emit(duel, "DuelProven")
        .withArgs(id, opened.owed, false);
      expect((await duel.tableInfo(id)).allFunded).to.equal(false);
    });

    it("moves nothing for two players who never held chips, and the table still proves", async function () {
      const players = [poor[2], poor[3]];
      const id = await startTable(duel, players);
      // The ledger hands both the same funded handle; the second seat keeps a fresh one.
      const funded = [await duel.fundedHandle(id, 0), await duel.fundedHandle(id, 1)];
      expect(funded[0]).to.not.equal(funded[1]);
      await playThrough(duel, players, PASS);
      const opened = await settleAndOpen(duel, id);

      expect(opened.funded).to.deep.equal([false, false]);
      expect(new Set(opened.handles).size).to.equal(opened.handles.length);
      for (const player of players) expect(await ledgerBalance(ledger, player.address)).to.equal(0n);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(0n);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof)).to.emit(duel, "DuelProven");
    });

    it("settles many tables at once without mixing their escrows", async function () {
      const first = await startTable(duel, [alice, bob]);
      const second = await startTable(duel, [carol, dave]);
      await playThrough(duel, [alice, bob], STAY);
      await playThrough(duel, [carol, dave], PASS);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(chips(4 * ESCROW));

      await duel.settle(first);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(chips(2 * ESCROW));
      await duel.settle(second);
      expect(await ledgerBalance(ledger, duelAddress)).to.equal(0n);
    });
  });

  describe("party tables", function () {
    for (const seats of [3, 4]) {
      it(`plays a ${seats}-seat table for points: no chip moves, the points add up, the replay agrees`, async function () {
        const players = [alice, bob, carol, dave].slice(0, seats);
        const balances = async () => {
          const read: bigint[] = [];
          for (const player of players) read.push(await ledgerBalance(ledger, player.address));
          return read;
        };
        const before = await balances();
        const id = await startTable(duel, players);
        await duel.connect(players[1]).glance();
        await duel.connect(players[0]).show(1);
        await playLap(
          duel,
          players,
          players.map((_, seat) => (seat % 2 === 0 ? STAY : PASS)),
        );
        await duel.connect(players[2]).glance();
        await playLap(
          duel,
          players,
          players.map((_, seat) => (seat === 1 ? null : STAY)),
        );
        await idleLap();
        await duel.closeLap(id);
        await playLap(
          duel,
          players,
          players.map((_, seat) => ({ stay: seat !== 0, call: 10 * seat })),
        );
        const tx = await duel.settle(id);
        await expect(tx).to.not.emit(ledger, "Paid");
        const opened = await openDuel(duel, id);

        expect(opened.funded).to.deep.equal([]);
        expect(opened.owed.reduce((a, b) => a + b, 0)).to.equal(seats * ESCROW);
        expect(await replayed(opened)).to.deep.equal(opened.owed);
        expect(await balances()).to.deep.equal(before);
        await expect(duel.proveDuel(id, opened.cleartexts, opened.proof))
          .to.emit(duel, "DuelProven")
          .withArgs(id, opened.owed, false);
      });
    }

    it("settles a table nobody ever played: every seat passed and sent no call", async function () {
      const players = [alice, bob, carol, dave];
      const id = await startTable(duel, players);
      for (let lap = 0; lap < 3; lap++) {
        await idleLap();
        await duel.closeLap(id);
      }
      const opened = await settleAndOpen(duel, id);

      // Every ante rolls into the call pot, and every seat ties on the missing call.
      expect(opened.owed).to.deep.equal([ESCROW, ESCROW, ESCROW, ESCROW]);
      expect(opened.handles).to.have.length(8);
      expect(new Set(opened.handles).size).to.equal(8);
      await expect(duel.proveDuel(id, opened.cleartexts, opened.proof)).to.emit(duel, "DuelProven");
    });
  });

  describe("tables played on purpose", function () {
    let planted: PlantedDuel;

    beforeEach(async function () {
      planted = await deployPlantedDuel(bank);
    });

    type Scenario = {
      name: string;
      numbers: number[];
      /** Seat that glances before lap k's plays, per lap. */
      glances: number[][];
      /** `laps[lap][seat]`: the move, or null for a seat that sits the lap out. */
      laps: (Move | null)[][];
      owed: number[];
    };

    const scenarios: Scenario[] = [
      {
        name: "four equal numbers: every way of splitting, with the stayers' tie and a four-way call",
        numbers: [7, 7, 7, 7],
        glances: [[], [], []],
        laps: [
          [STAY, STAY, STAY, STAY],
          [PASS, PASS, PASS, PASS],
          [
            { stay: true, call: 7 },
            { stay: false, call: 7 },
            { stay: false, call: 7 },
            { stay: true, call: 7 },
          ],
        ],
        // Lap 0: pot 8, four ways. Lap 1: pot 8 carried. Lap 2: pot 32, seats 0 and 3. Call: pot 4, four ways.
        owed: [30, 18, 18, 30],
      },
      {
        name: "three ways with a remainder to the lowest seat, a carry, an absent seat and a missing call",
        numbers: [40, 40, 40],
        glances: [[2], [], []],
        laps: [
          [STAY, STAY, STAY],
          [PASS, PASS, PASS],
          [{ stay: false, call: 41 }, { stay: true, call: 39 }, null],
        ],
        // Lap 0: pot 7 = 2 + 2 + 2 + 1. Lap 1: pot 6 carried. Lap 2: pot 22, seat 1 alone. Call: pot 3, seats 0, 1.
        owed: [21, 37, 14],
      },
      {
        name: "a stayer on 0 alone takes the pot; the highest stayer wins; an exact call takes the carry",
        numbers: [0, 63],
        glances: [[], [], []],
        laps: [
          [STAY, PASS],
          [STAY, STAY],
          [
            { stay: false, call: 0 },
            { stay: false, call: 60 },
          ],
        ],
        owed: [28, 20],
      },
      {
        name: "two equal stayers split the pot, a lap nobody plays carries, the nearer call wins",
        numbers: [20, 20],
        glances: [[1], [], []],
        laps: [
          [STAY, STAY],
          [null, null],
          [
            { stay: true, call: 25 },
            { stay: false, call: 19 },
          ],
        ],
        owed: [31, 17],
      },
      {
        name: "no call at all: the carry and the call antes split evenly",
        numbers: [5, 9],
        glances: [[], [], []],
        laps: [
          [PASS, PASS],
          [PASS, PASS],
          [null, null],
        ],
        owed: [24, 24],
      },
    ];

    for (const scenario of scenarios) {
      it(scenario.name, async function () {
        const players = [alice, bob, carol, dave].slice(0, scenario.numbers.length);
        await planted.plant(scenario.numbers);
        const id = await startTable(planted, players);
        expect(await planted.plantedLeft()).to.equal(0n);
        expect(await secretNumbers(planted, id)).to.deep.equal(scenario.numbers);

        for (let lap = 0; lap < 3; lap++) {
          for (const seat of scenario.glances[lap]) await planted.connect(players[seat]).glance();
          await playLap(planted, players, scenario.laps[lap]);
          if (scenario.laps[lap].includes(null)) {
            await idleLap();
            await planted.closeLap(id);
          }
        }
        const opened = await settleAndOpen(planted, id);

        expect(opened.numbers).to.deep.equal(scenario.numbers);
        expect(opened.owed).to.deep.equal(scenario.owed);
        expect(await replayed(opened)).to.deep.equal(scenario.owed);
        await expect(planted.proveDuel(id, opened.cleartexts, opened.proof))
          .to.emit(planted, "DuelProven")
          .withArgs(id, scenario.owed, players.length === 2);
      });
    }

    it("refuses a planted value outside its range", async function () {
      await planted.plant([64, 0]);
      await planted.connect(alice).open(2);
      await expect(planted.connect(bob).sit(1n))
        .to.be.revertedWithCustomError(planted, "PlantedOutOfRange")
        .withArgs(64, 64);
    });
  });
});
