import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import type { ContractTransactionReceipt } from "ethers";
import { ethers, fhevm } from "hardhat";

import type { ChipLedger, Night, PlantedNight } from "../types";
import { aclOf } from "./helpers/acl";
import { type Bank, chips, deployBank, fundPlayer, ledgerBalance } from "./helpers/bank";
import {
  HOUSE_CHIPS,
  act,
  coinHandles,
  decodeOpened,
  decryptAs,
  deployNight,
  deployPlantedNight,
  encodeOpened,
  engine,
  enter,
  fundNights,
  idle,
  mined,
  openNight,
  seal,
  secretDeals,
  secretNumber,
  seeRoom,
  signAsKeyNetwork,
  typeOfHandle,
} from "./helpers/night";

const { ANTE, STAY, NERVE, ESCROW, CALL_EXACT, CALL_NEAR, CALL_FEE, CALL_NEAR_RANGE, EXPIRY_SECONDS } = engine;

describe("Night", function () {
  let bank: Bank;
  let ledger: ChipLedger;
  let night: Night;
  let nightAddress: string;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;

  /** The names of the encrypted operations a transaction asked for, in order. */
  function operations(receipt: ContractTransactionReceipt): string[] {
    return fhevm.parseCoprocessorEvents(receipt.logs).map((event) => event.eventName);
  }

  /** What an observer sees of a transaction's logs: who emitted what, with how many topics and bytes. */
  function logShape(receipt: ContractTransactionReceipt): string[] {
    return receipt.logs.map((log) => `${log.address}:${log.topics[0]}:${log.topics.length}:${log.data.length}`);
  }

  /** Plays the given moves; stops early when there are fewer than three. */
  async function play(table: Night | PlantedNight, player: HardhatEthersSigner, moves: engine.Move[]) {
    const id = await enter(table, player);
    for (const move of moves) await act(table, player, move.choice, move.call);
    return id;
  }

  const stays = (calls = 0): engine.Move[] => [0, 1, 2].map(() => ({ choice: "stay", call: calls }));
  const passes = (calls = 0): engine.Move[] => [0, 1, 2].map(() => ({ choice: "pass", call: calls }));

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  beforeEach(async function () {
    bank = await deployBank();
    ({ ledger, alice, bob, stranger } = bank);
    night = await deployNight(bank);
    nightAddress = await night.getAddress();
    await fundNights(bank, alice, 3);
  });

  describe("deployment", function () {
    it("records the ledger and plays by the constants of the rules engine", async function () {
      expect(await night.ledger()).to.equal(await ledger.getAddress());
      expect(await night.ESCROW()).to.equal(BigInt(ESCROW));
      expect(await night.EXPIRY()).to.equal(BigInt(EXPIRY_SECONDS));

      const rules = await night.rules();
      expect(rules.ante.map(Number)).to.deep.equal([...ANTE]);
      expect(rules.stay.map(Number)).to.deep.equal([...STAY]);
      expect(rules.nerveA.map(Number)).to.deep.equal(NERVE.map((nerve) => nerve.A));
      expect(rules.nerveB.map(Number)).to.deep.equal(NERVE.map((nerve) => nerve.B));
      expect(rules.escrow).to.equal(BigInt(ESCROW));
      expect(rules.maxOwed).to.equal(BigInt(engine.MAX_OWED));
    });

    it("starts with no nights", async function () {
      expect(await night.nightCount()).to.equal(0n);
      expect(await night.nightInProgress(alice.address)).to.equal(0n);
      expect(await night.lastNightOf(alice.address)).to.equal(0n);
      for (const id of [0n, 1n]) {
        await expect(night.nightInfo(id)).to.be.revertedWithCustomError(night, "UnknownNight").withArgs(id);
        await expect(night.numberHandle(id)).to.be.revertedWithCustomError(night, "UnknownNight").withArgs(id);
        await expect(night.roomHandles(id, 0)).to.be.revertedWithCustomError(night, "UnknownNight").withArgs(id);
        await expect(night.handlesToOpen(id)).to.be.revertedWithCustomError(night, "UnknownNight").withArgs(id);
      }
    });

    it("produces a contract initialized for encrypted computation", async function () {
      await fhevm.assertCoprocessorInitialized(night, "Night");
    });
  });

  describe("enter", function () {
    it("escrows the stake, draws the number and deals room 0", async function () {
      const before = await ledgerBalance(ledger, alice.address);
      const tx = await night.connect(alice).enter();
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);

      const info = await night.nightInfo(1n);
      const number = await night.numberHandle(1n);
      const room0 = await night.roomHandles(1n, 0);
      await expect(tx).to.emit(night, "NightOpened").withArgs(1n, alice.address, number);
      await expect(tx)
        .to.emit(night, "RoomDealt")
        .withArgs(1n, 0, room0.ghostA, room0.ghostB, room0.boltA, room0.boltB);
      await expect(tx).to.emit(ledger, "Escrowed");

      expect(info.player).to.equal(alice.address);
      expect(info.dealt).to.equal(1n);
      expect(info.acted).to.equal(0n);
      expect(info.lastActionAt).to.equal(BigInt(block!.timestamp));
      expect([info.finished, info.expired, info.proven, info.owed, info.funded]).to.deep.equal([
        false,
        false,
        false,
        0n,
        false,
      ]);
      expect(room0.result).to.equal(ethers.ZeroHash);
      expect(await night.nightCount()).to.equal(1n);
      expect(await night.nightInProgress(alice.address)).to.equal(1n);
      expect(await night.lastNightOf(alice.address)).to.equal(1n);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(before - chips(ESCROW));
      expect(await ledgerBalance(ledger, nightAddress)).to.equal(chips(HOUSE_CHIPS + ESCROW));
    });

    it("draws numbers from 0 to 63", async function () {
      const seen = new Set<number>();
      const players = (await ethers.getSigners()).slice(5, 17);
      for (const player of players) {
        await enter(night, player);
        const value = await secretNumber(night, await night.nightInProgress(player.address));
        expect(value).to.be.within(0, 63);
        seen.add(value);
      }
      // Twelve uniform draws from 64 values landing on fewer than 4 distinct values would mean a broken draw.
      expect(seen.size).to.be.greaterThan(3);
    });

    it("refuses a second night while one is in progress", async function () {
      await enter(night, alice);

      await expect(night.connect(alice).enter()).to.be.revertedWithCustomError(night, "NightInProgress").withArgs(1n);
    });

    it("numbers nights from 1 across all players and lets a player enter again once finished", async function () {
      await fundNights(bank, bob);
      expect(await enter(night, alice)).to.equal(1n);
      expect(await enter(night, bob)).to.equal(2n);
      for (const move of passes()) await act(night, alice, move.choice, move.call);

      expect(await night.nightInProgress(alice.address)).to.equal(0n);
      expect(await night.lastNightOf(alice.address)).to.equal(1n);
      expect(await enter(night, alice)).to.equal(3n);
      expect(await night.lastNightOf(alice.address)).to.equal(3n);
      expect(await night.lastNightOf(bob.address)).to.equal(2n);
      expect(await night.nightCount()).to.equal(3n);
    });

    it("cannot start on a ledger that has not registered it", async function () {
      const unregistered = await (await ethers.getContractFactory("Night")).deploy(ledger);

      await expect(unregistered.connect(alice).enter())
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(await unregistered.getAddress());
    });
  });

  describe("act", function () {
    it("refuses a caller without a night in progress", async function () {
      const sealed = await seal(night, stranger, true, 0);

      await expect(night.connect(stranger).act(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(night, "NoNightInProgress")
        .withArgs(stranger.address);
    });

    it("resolves the room, shows the result and deals the next room", async function () {
      const id = await enter(night, alice);
      const tx = await act(night, alice, "stay", 7);
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);

      const room0 = await night.roomHandles(id, 0);
      const room1 = await night.roomHandles(id, 1);
      await expect(tx).to.emit(night, "Acted").withArgs(id, 0, room0.result);
      await expect(tx)
        .to.emit(night, "RoomDealt")
        .withArgs(id, 1, room1.ghostA, room1.ghostB, room1.boltA, room1.boltB);
      await expect(tx).to.not.emit(night, "NightFinished");

      const info = await night.nightInfo(id);
      expect([info.dealt, info.acted, info.finished]).to.deep.equal([2n, 1n, false]);
      expect(info.lastActionAt).to.equal(BigInt(block!.timestamp));
      expect(room0.result).to.not.equal(ethers.ZeroHash);
      expect(room1.result).to.equal(ethers.ZeroHash);
      expect(await night.roomHandles(id, 2)).to.deep.equal(Array(5).fill(ethers.ZeroHash));
    });

    it("finishes the night in the last room: scores the call, pays and opens everything", async function () {
      const id = await play(night, alice, stays().slice(0, 2));
      const tx = await act(night, alice, "pass", 3);

      const room2 = await night.roomHandles(id, 2);
      await expect(tx).to.emit(night, "Acted").withArgs(id, 2, room2.result);
      await expect(tx).to.emit(night, "NightFinished").withArgs(id, alice.address, false);
      await expect(tx).to.emit(ledger, "Paid");
      await expect(tx).to.not.emit(night, "RoomDealt");

      const info = await night.nightInfo(id);
      expect([info.dealt, info.acted, info.finished, info.expired, info.proven]).to.deep.equal([
        3n,
        3n,
        true,
        false,
        false,
      ]);
      expect(await night.nightInProgress(alice.address)).to.equal(0n);
      expect(await night.roomHandles(id, 3)).to.deep.equal(Array(5).fill(ethers.ZeroHash));
    });

    it("refuses another act once the night is finished", async function () {
      await play(night, alice, stays());
      const sealed = await seal(night, alice, true, 0);

      await expect(night.connect(alice).act(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(night, "NoNightInProgress")
        .withArgs(alice.address);
    });

    it("refuses a sealed move made by another account", async function () {
      await enter(night, alice);
      const sealedByBob = await seal(night, bob, true, 0);

      await expect(night.connect(alice).act(sealedByBob.stay, sealedByBob.call, sealedByBob.proof)).to.be.reverted;
      expect((await night.nightInfo(1n)).acted).to.equal(0n);
    });

    it("refuses a sealed move made for another contract", async function () {
      await enter(night, alice);
      const input = await fhevm
        .createEncryptedInput(await ledger.getAddress(), alice.address)
        .addBool(true)
        .add8(5)
        .encrypt();

      await expect(night.connect(alice).act(input.handles[0], input.handles[1], input.inputProof)).to.be.reverted;
    });

    it("refuses a sealed move sent again in a later room", async function () {
      const id = await enter(night, alice);
      const sealed = await seal(night, alice, true, 9);
      await night.connect(alice).act(sealed.stay, sealed.call, sealed.proof);

      await expect(night.connect(alice).act(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(night, "SealedMoveReused")
        .withArgs(id, 1);
      // A fresh seal of the same choice and call is a different ciphertext, and is fine.
      await act(night, alice, "stay", 9);
      expect((await night.nightInfo(id)).acted).to.equal(2n);
    });

    it("takes a call above 63 modulo 64, so every opened call is a number", async function () {
      const id = await enter(night, alice);
      for (const call of [64 + 5, 255, 128]) await act(night, alice, "pass", call);

      const opened = await openNight(night, id);
      expect(opened.calls).to.deep.equal([5, 63, 0]);
      expect(engine.replayNight(opened.revealed).owed).to.equal(opened.owed);
    });
  });

  describe("expire", function () {
    for (const room of [0, 1, 2]) {
      it(`lets a stranger finish a night idle in room ${room}: the rest are passes and the missing call is a miss`, async function () {
        const id = await play(night, alice, stays(9).slice(0, room));
        const number = await secretNumber(night, id);
        await idle();
        const before = await ledgerBalance(ledger, alice.address);

        const tx = await night.connect(stranger).expire(id);

        await expect(tx).to.emit(night, "NightFinished").withArgs(id, alice.address, true);
        await expect(tx).to.not.emit(night, "RoomDealt");
        await expect(tx).to.not.emit(night, "Acted");
        const info = await night.nightInfo(id);
        expect([info.dealt, info.acted, info.finished, info.expired]).to.deep.equal([
          BigInt(room + 1),
          BigInt(room),
          true,
          true,
        ]);
        expect(await night.nightInProgress(alice.address)).to.equal(0n);

        const opened = await openNight(night, id);
        // One cleartext per handle: every opened handle is distinct, the zeros included.
        expect(new Set(opened.handles).size).to.equal(21);
        expect(opened.number).to.equal(number);
        expect(opened.revealed.deals).to.have.length(room + 1);
        expect(opened.revealed.moves).to.have.length(room);
        // Everything never drawn or never received opens as zero.
        expect(opened.ghosts.slice(2 * (room + 1))).to.deep.equal(Array(2 * (2 - room)).fill(0));
        expect(opened.coins.slice(2 * (room + 1))).to.deep.equal(Array(2 * (2 - room)).fill(0));
        expect(opened.stays.slice(room)).to.deep.equal(Array(3 - room).fill(false));
        expect(opened.calls.slice(room)).to.deep.equal(Array(3 - room).fill(0));

        const replay = engine.replayNight(opened.revealed);
        expect(replay.expired).to.equal(true);
        expect(replay.call.result).to.equal("none");
        expect(replay.call.delta).to.equal(-CALL_FEE);
        expect(replay.owed).to.equal(opened.owed);
        expect(await ledgerBalance(ledger, alice.address)).to.equal(before + chips(opened.owed));

        await expect(night.connect(stranger).proveNight(id, opened.cleartexts, opened.proof))
          .to.emit(night, "NightProven")
          .withArgs(id, alice.address, opened.owed, true);
      });
    }

    it("charges the ante of the current room and of every room never dealt, and the call fee", async function () {
      // A night that expires in room 0 never had a choice: it costs the three antes and a missed call.
      const id = await enter(night, alice);
      await idle();
      await night.connect(stranger).expire(id);

      const opened = await openNight(night, id);
      expect(opened.owed).to.equal(ESCROW - ANTE[0] - ANTE[1] - ANTE[2] - CALL_FEE);
    });

    it("never lets walking away from room 2 cost less than passing it with a missed call", async function () {
      // Two identical passes into room 2, then one player passes with a call far from any number and the
      // other walks away. Both pay the ante and the call fee; the walker saves nothing.
      const walked = await play(night, alice, passes().slice(0, 2));
      await idle();
      await night.connect(stranger).expire(walked);
      const walkedOpened = await openNight(night, walked);

      const number = walkedOpened.number;
      const far = number < 32 ? 63 : 0;
      expect(Math.abs(far - number)).to.be.greaterThan(CALL_NEAR_RANGE);
      const owedIfPassed = engine.settleNight(walkedOpened.revealed, [
        ...walkedOpened.revealed.moves,
        { choice: "pass", call: far },
      ]).owed;
      expect(walkedOpened.owed).to.equal(owedIfPassed);
    });

    it("lets the player expire their own night and enter again", async function () {
      const id = await enter(night, alice);
      await idle();
      await night.connect(alice).expire(id);

      expect(await enter(night, alice)).to.equal(id + 1n);
    });

    it("refuses before the night has been idle for EXPIRY seconds, and allows it from then on", async function () {
      const id = await enter(night, alice);
      await act(night, alice, "pass", 0);
      const at = (await night.nightInfo(id)).lastActionAt + BigInt(EXPIRY_SECONDS);

      await time.setNextBlockTimestamp(at - 1n);
      await expect(night.connect(stranger).expire(id))
        .to.be.revertedWithCustomError(night, "NotExpiredYet")
        .withArgs(id, at);

      await time.setNextBlockTimestamp(at);
      await expect(night.connect(stranger).expire(id)).to.emit(night, "NightFinished");
    });

    it("refuses a night that is already finished, by play or by expiry", async function () {
      const played = await play(night, alice, passes());
      const expired = await enter(night, alice);
      await idle();
      await night.connect(stranger).expire(expired);

      for (const id of [played, expired]) {
        await expect(night.connect(stranger).expire(id))
          .to.be.revertedWithCustomError(night, "NightAlreadyFinished")
          .withArgs(id);
      }
    });

    it("refuses an unknown night", async function () {
      await enter(night, alice);

      for (const id of [0n, 2n]) {
        await expect(night.connect(stranger).expire(id))
          .to.be.revertedWithCustomError(night, "UnknownNight")
          .withArgs(id);
      }
    });

    it("leaves the player no way to act afterwards", async function () {
      const id = await enter(night, alice);
      await idle();
      await night.connect(stranger).expire(id);
      const sealed = await seal(night, alice, true, 0);

      await expect(night.connect(alice).act(sealed.stay, sealed.call, sealed.proof))
        .to.be.revertedWithCustomError(night, "NoNightInProgress")
        .withArgs(alice.address);
    });
  });

  describe("proveNight", function () {
    it("accepts the key network's proof from anyone and records the result", async function () {
      const id = await play(night, alice, stays(31));
      const opened = await openNight(night, id);

      const tx = await night.connect(stranger).proveNight(id, opened.cleartexts, opened.proof);

      await expect(tx).to.emit(night, "NightProven").withArgs(id, alice.address, opened.owed, true);
      const info = await night.nightInfo(id);
      expect([info.proven, info.owed, info.funded]).to.deep.equal([true, BigInt(opened.owed), true]);
    });

    it("refuses to prove twice", async function () {
      const id = await play(night, alice, passes());
      const opened = await openNight(night, id);
      await night.proveNight(id, opened.cleartexts, opened.proof);

      await expect(night.proveNight(id, opened.cleartexts, opened.proof))
        .to.be.revertedWithCustomError(night, "NightAlreadyProven")
        .withArgs(id);
    });

    it("refuses a night in progress and an unknown night", async function () {
      const id = await enter(night, alice);

      await expect(night.proveNight(id, "0x", "0x"))
        .to.be.revertedWithCustomError(night, "NightNotFinished")
        .withArgs(id);
      await expect(night.handlesToOpen(id)).to.be.revertedWithCustomError(night, "NightNotFinished").withArgs(id);
      await expect(night.proveNight(2n, "0x", "0x"))
        .to.be.revertedWithCustomError(night, "UnknownNight")
        .withArgs(2n);
    });

    it("rejects tampered cleartexts", async function () {
      const id = await play(night, alice, stays(12));
      const opened = await openNight(night, id);
      const tampered = encodeOpened({ ...opened, owed: opened.owed + 1 });

      await expect(night.proveNight(id, tampered, opened.proof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
      expect((await night.nightInfo(id)).proven).to.equal(false);
    });

    it("rejects the proof of another night", async function () {
      await fundNights(bank, bob);
      const first = await play(night, alice, passes());
      const second = await play(night, bob, passes());
      const opened = await openNight(night, first);

      await expect(night.proveNight(second, opened.cleartexts, opened.proof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
    });

    it("rejects an empty proof", async function () {
      const id = await play(night, alice, passes());
      const opened = await openNight(night, id);

      await expect(night.proveNight(id, opened.cleartexts, "0x")).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "EmptyDecryptionProof"),
      );
    });

    it("rejects signed values whose replay does not give the opened owed amount", async function () {
      // The local key network signs whatever it is given, which lets this test reach the replay check:
      // the signatures are valid, the arithmetic is not.
      const id = await play(night, alice, stays(20));
      const opened = await openNight(night, id);
      const replayed = engine.replayNight(opened.revealed).owed;
      const lie = encodeOpened({ ...opened, owed: replayed === 0 ? 1 : replayed - 1 });
      const proof = await signAsKeyNetwork(night, opened.handles, lie);

      await expect(night.proveNight(id, lie, proof))
        .to.be.revertedWithCustomError(night, "ReplayMismatch")
        .withArgs(id, replayed === 0 ? 1 : replayed - 1, replayed);
    });

    it("rejects signed values out of the rules' range", async function () {
      const id = await play(night, alice, stays(20));
      const opened = await openNight(night, id);
      const lie = encodeOpened({ ...opened, number: 64 });
      const proof = await signAsKeyNetwork(night, opened.handles, lie);

      await expect(night.proveNight(id, lie, proof)).to.be.revertedWithCustomError(night, "InvalidReveal");
    });

    it("accepts values signed by the key network only for the night's own handles", async function () {
      // The signing helper is honest about what it signs: the real values sign and prove like the real proof.
      const id = await play(night, alice, stays(20));
      const opened = await openNight(night, id);
      const proof = await signAsKeyNetwork(night, opened.handles, opened.cleartexts);

      await expect(night.proveNight(id, opened.cleartexts, proof)).to.emit(night, "NightProven");
    });
  });

  describe("views", function () {
    it("lists the 21 opened handles in canonical order", async function () {
      const id = await play(night, alice, stays(4));
      const handles = await night.handlesToOpen(id);
      const rooms = await Promise.all([0, 1, 2].map((room) => night.roomHandles(id, room)));

      expect(handles).to.have.length(21);
      expect(handles[0]).to.equal(await night.numberHandle(id));
      expect(handles.slice(1, 7)).to.deep.equal(rooms.flatMap((room) => [room.ghostA, room.ghostB]));
      expect(new Set(handles).size).to.equal(21);
      expect(handles).to.not.include(ethers.ZeroHash);

      // The types encoded in each handle follow the canonical order: euint8 except the stays and the funded bit.
      const types = handles.map(typeOfHandle);
      expect(types).to.deep.equal([
        ...Array(13).fill("euint8"),
        ...Array(3).fill("ebool"),
        ...Array(3).fill("euint8"),
        "ebool",
        "euint8",
      ]);
    });

    it("returns zero handles for a room not dealt yet or past the last room", async function () {
      const id = await enter(night, alice);

      for (const room of [1, 2, 3, 255]) {
        expect(await night.roomHandles(id, room)).to.deep.equal(Array(5).fill(ethers.ZeroHash));
      }
    });
  });

  describe("who can decrypt what", function () {
    it("keeps the number off every account's access list for the whole night", async function () {
      const acl = await aclOf(nightAddress);
      const id = await enter(night, alice);
      const number = await night.numberHandle(id);
      const accounts = [alice, bob, stranger, bank.owner].map((signer) => signer.address);
      accounts.push(await ledger.getAddress());

      for (let room = 0; room < 3; room++) {
        for (const account of accounts) expect(await acl.persistAllowed(number, account)).to.equal(false);
        expect(await acl.persistAllowed(number, nightAddress)).to.equal(true);
        expect(await acl.isAllowedForDecryption(number)).to.equal(false);
        await expect(decryptAs(night, alice, [number])).to.be.rejectedWith(
          `User ${alice.address} is not authorized to user decrypt handle ${number}`,
        );
        await expect(decryptAs(night, stranger, [number])).to.be.rejectedWith("is not authorized to user decrypt");

        if (room < 2) await act(night, alice, "stay", 0);
      }
    });

    it("lets the player decrypt the ghosts, the bolts and the results, and nobody else", async function () {
      const id = await enter(night, alice);
      const number = await secretNumber(night, id);
      const moves: engine.Move[] = [];

      for (let room = 0; room < 3; room++) {
        const before = await seeRoom(night, id, room, alice);
        expect(before.result).to.equal(undefined);
        const handles = await night.roomHandles(id, room);
        await expect(decryptAs(night, stranger, [handles.ghostA])).to.be.rejectedWith("not authorized");
        await expect(decryptAs(night, stranger, [handles.boltA])).to.be.rejectedWith("not authorized");

        const move: engine.Move = { choice: room === 1 ? "pass" : "stay", call: 0 };
        await act(night, alice, move.choice, move.call);
        moves.push(move);

        const after = await seeRoom(night, id, room, alice);
        const deals = await secretDeals(night, id);
        const { choice, ...expected } = engine.observe({ number, deals }, moves)[room];
        expect(choice).to.equal(move.choice);
        expect(after).to.deep.equal(expected);
        await expect(decryptAs(night, stranger, [(await night.roomHandles(id, room)).result])).to.be.rejectedWith(
          "not authorized",
        );
      }
    });

    it("refuses the player the coins, the sealed moves and the night's running totals", async function () {
      const id = await enter(night, alice);
      await act(night, alice, "stay", 9);
      await idle();
      await night.connect(stranger).expire(id);
      const handles = await night.handlesToOpen(id);
      const acl = await aclOf(nightAddress);

      // Before the flip these were the contract's alone; the flip makes them public, not the player's.
      const contractOnly = [...handles.slice(7, 13), ...handles.slice(13, 19), handles[19], handles[20]];
      for (const handle of contractOnly) expect(await acl.persistAllowed(handle, alice.address)).to.equal(false);
    });

    it("refuses the player the coins while the night is in progress", async function () {
      const id = await enter(night, alice);
      const coins = await coinHandles(night, id, 0);
      const acl = await aclOf(nightAddress);

      for (const coin of coins) {
        expect(await acl.persistAllowed(coin, alice.address)).to.equal(false);
        expect(await acl.persistAllowed(coin, nightAddress)).to.equal(true);
        await expect(decryptAs(night, alice, [coin])).to.be.rejectedWith(
          `User ${alice.address} is not authorized to user decrypt handle ${coin}`,
        );
      }
    });

    it("makes every opened value publicly decryptable at the flip, and nothing before", async function () {
      const acl = await aclOf(nightAddress);
      const id = await play(night, alice, stays(3).slice(0, 2));
      const number = await night.numberHandle(id);
      expect(await acl.isAllowedForDecryption(number)).to.equal(false);
      await expect(fhevm.publicDecrypt([number])).to.be.rejectedWith("is not allowed for public decryption");

      await act(night, alice, "stay", 3);

      const handles = await night.handlesToOpen(id);
      for (const handle of handles) expect(await acl.isAllowedForDecryption(handle)).to.equal(true);
      const opened = await openNight(night, id);
      expect(opened.number).to.equal(await secretNumber(night, id));
      expect(opened.revealed.deals).to.deep.equal(await secretDeals(night, id));
    });
  });

  describe("same shape whatever the values", function () {
    it("runs the same encrypted operations and logs for a stay and a pass, in every room", async function () {
      await fundNights(bank, bob);
      await enter(night, alice);
      await enter(night, bob);

      for (let room = 0; room < 3; room++) {
        const stay = await mined(act(night, alice, "stay", 0));
        const pass = await mined(act(night, bob, "pass", 63));

        expect(operations(stay)).to.deep.equal(operations(pass));
        expect(logShape(stay)).to.deep.equal(logShape(pass));
      }
    });

    it("runs the same encrypted operations and logs whether or not the escrow was funded", async function () {
      // A player one chip short of the escrow. (An account that never held chips costs the ledger one extra
      // encryption of its empty balance, which says nothing more than its public deposit history does.)
      const [, , , , , , , , , , poor] = await ethers.getSigners();
      await fundPlayer(bank, poor, chips(ESCROW - 1));
      const funded = await mined(night.connect(alice).enter());
      const unfunded = await mined(night.connect(poor).enter());

      expect(operations(funded)).to.deep.equal(operations(unfunded));
      expect(logShape(funded)).to.deep.equal(logShape(unfunded));
    });
  });

  describe("settlement", function () {
    it("pays a funded night its owed amount out of the house bankroll", async function () {
      const playerBefore = await ledgerBalance(ledger, alice.address);
      const id = await play(night, alice, stays(17));
      const opened = await openNight(night, id);

      expect(opened.funded).to.equal(true);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(playerBefore - chips(ESCROW) + chips(opened.owed));
      expect(await ledgerBalance(ledger, nightAddress)).to.equal(chips(HOUSE_CHIPS + ESCROW - opened.owed));
    });

    it("plays a whole night for a player without chips and pays nothing", async function () {
      const [, , , , , , , , , , poor] = await ethers.getSigners();
      const id = await play(night, poor, stays(40));
      const opened = await openNight(night, id);

      expect(opened.funded).to.equal(false);
      expect(engine.replayNight(opened.revealed).owed).to.equal(opened.owed);
      expect(await ledgerBalance(ledger, poor.address)).to.equal(0n);
      expect(await ledgerBalance(ledger, nightAddress)).to.equal(chips(HOUSE_CHIPS));

      await expect(night.proveNight(id, opened.cleartexts, opened.proof))
        .to.emit(night, "NightProven")
        .withArgs(id, poor.address, opened.owed, false);
      expect((await night.nightInfo(id)).funded).to.equal(false);
    });

    it("takes nothing from a player one chip short of the escrow and pays nothing back", async function () {
      const [, , , , , , , , , , short] = await ethers.getSigners();
      await fundPlayer(bank, short, chips(ESCROW - 1));

      const id = await play(night, short, stays(40));
      const opened = await openNight(night, id);

      expect(opened.funded).to.equal(false);
      expect(await ledgerBalance(ledger, short.address)).to.equal(chips(ESCROW - 1));
      expect(await ledgerBalance(ledger, nightAddress)).to.equal(chips(HOUSE_CHIPS));
    });
  });

  describe("rooms played on purpose", function () {
    let planted: PlantedNight;

    beforeEach(async function () {
      planted = await deployPlantedNight(bank);
    });

    /** Plants a night: the number, then each room's ghost A, ghost B, coin A, coin B. */
    async function plant(hidden: engine.HiddenNight): Promise<void> {
      const values = [hidden.number, ...hidden.deals.flatMap((d) => [d.ghostA, d.ghostB, d.coinA, d.coinB])];
      await planted.plant(values);
    }

    type Scenario = {
      name: string;
      hidden: engine.HiddenNight;
      moves: engine.Move[];
      bolts: [boolean, boolean][];
      results: engine.RoomResult[];
      owed: number;
    };

    const top = 63;
    const scenarios: Scenario[] = [
      {
        name: "both ghosts bolt and the player passes: the antes roll over, a tie keeps them, a win collects them",
        hidden: {
          number: top,
          deals: [
            { ghostA: 5, ghostB: 7, coinA: 1, coinB: 3 },
            { ghostA: top, ghostB: 2, coinA: 0, coinB: 0 },
            { ghostA: 10, ghostB: 20, coinA: 0, coinB: 0 },
          ],
        },
        moves: [
          { choice: "pass", call: 0 },
          { choice: "stay", call: 0 },
          { choice: "stay", call: top },
        ],
        bolts: [
          [true, true],
          [false, false],
          [false, false],
        ],
        results: ["passed", "tied", "won"],
        owed: ESCROW - ANTE[0] + 0 + (2 * ANTE[2] + 2 * STAY[2] + 3 * ANTE[0]) + (CALL_EXACT - CALL_FEE),
      },
      {
        name: "a holder with a higher number beats a stay; one bolted ghost leaves one holder to beat",
        hidden: {
          number: 50,
          deals: [
            { ghostA: 55, ghostB: 1, coinA: 0, coinB: 0 },
            { ghostA: 3, ghostB: 4, coinA: 0, coinB: 0 },
            { ghostA: 0, ghostB: 49, coinA: 2, coinB: 3 },
          ],
        },
        moves: [
          { choice: "stay", call: 0 },
          { choice: "pass", call: 0 },
          { choice: "stay", call: 50 - CALL_NEAR_RANGE },
        ],
        bolts: [
          [false, false],
          [false, false],
          [true, false],
        ],
        results: ["lost", "passed", "won"],
        owed: ESCROW - (ANTE[0] + STAY[0]) - ANTE[1] + (2 * ANTE[2] + STAY[2]) + (CALL_NEAR - CALL_FEE),
      },
      {
        name: "a carry still on the table after the last room is lost, and a call one past near misses",
        hidden: {
          number: top,
          deals: [
            { ghostA: 0, ghostB: 0, coinA: 1, coinB: 1 },
            { ghostA: 0, ghostB: 0, coinA: 2, coinB: 2 },
            { ghostA: 0, ghostB: 0, coinA: 3, coinB: 3 },
          ],
        },
        moves: passes(top - CALL_NEAR_RANGE - 1),
        bolts: [
          [true, true],
          [true, true],
          [true, true],
        ],
        results: ["passed", "passed", "passed"],
        owed: ESCROW - ANTE[0] - ANTE[1] - ANTE[2] - CALL_FEE,
      },
      {
        name: "a stay against two bolted ghosts takes the antes and the carry; two holders can tie the player",
        hidden: {
          number: top,
          deals: [
            { ghostA: 30, ghostB: 31, coinA: 3, coinB: 2 },
            { ghostA: 40, ghostB: 41, coinA: 1, coinB: 1 },
            { ghostA: top, ghostB: top, coinA: 0, coinB: 0 },
          ],
        },
        moves: [
          { choice: "pass", call: 0 },
          { choice: "stay", call: 0 },
          { choice: "stay", call: top - 1 },
        ],
        bolts: [
          [true, true],
          [true, true],
          [false, false],
        ],
        results: ["passed", "won", "tied"],
        owed: ESCROW - ANTE[0] + (2 * ANTE[1] + 3 * ANTE[0]) + 0 + (CALL_NEAR - CALL_FEE),
      },
      {
        name: "a ghost bolts exactly at its nerve and holds one below it, in every room",
        hidden: {
          number: NERVE[0].A,
          deals: [
            { ghostA: 0, ghostB: 0, coinA: 1, coinB: 1 },
            { ghostA: NERVE[1].B - 1, ghostB: NERVE[1].A, coinA: 2, coinB: 3 },
            { ghostA: NERVE[2].B, ghostB: NERVE[2].A - 1, coinA: 3, coinB: 1 },
          ],
        },
        moves: stays(NERVE[0].A),
        bolts: [
          [true, false],
          [true, false],
          [false, true],
        ],
        results: ["won", "lost", "lost"],
        owed: ESCROW + (2 * ANTE[0] + STAY[0]) - (ANTE[1] + STAY[1]) - (ANTE[2] + STAY[2]) + (CALL_EXACT - CALL_FEE),
      },
    ];

    for (const scenario of scenarios) {
      it(scenario.name, async function () {
        await plant(scenario.hidden);
        const id = await play(planted, alice, scenario.moves);
        expect(await planted.plantedLeft()).to.equal(0n);

        // The premise holds under the current constants, by the rules engine.
        const replay = engine.settleNight(scenario.hidden, scenario.moves);
        expect(replay.rooms.map((room) => [room.boltA, room.boltB])).to.deep.equal(scenario.bolts);
        expect(replay.rooms.map((room) => room.result)).to.deep.equal(scenario.results);
        expect(replay.owed).to.equal(scenario.owed);

        // What the player decrypted, and what opened, agree with it.
        for (let room = 0; room < 3; room++) {
          const seen = await seeRoom(planted, id, room, alice);
          expect([seen.boltA, seen.boltB]).to.deep.equal(scenario.bolts[room]);
          expect(seen.result).to.equal(scenario.results[room]);
        }
        const opened = await openNight(planted, id);
        expect(opened.revealed).to.deep.equal({ ...scenario.hidden, moves: scenario.moves });
        expect(opened.owed).to.equal(scenario.owed);
        await expect(planted.proveNight(id, opened.cleartexts, opened.proof))
          .to.emit(planted, "NightProven")
          .withArgs(id, alice.address, scenario.owed, true);
      });
    }

    it("pays only what the house bankroll holds when the night owes more", async function () {
      const poorHouse = await deployPlantedNight(bank, { houseChips: 0 });
      const [, , , , , , , , , , player] = await ethers.getSigners();
      await fundNights(bank, player);
      const best = { ghostA: 0, ghostB: 1, coinA: 0, coinB: 0 };
      await poorHouse.plant([top, ...[best, best, best].flatMap((d) => [d.ghostA, d.ghostB, d.coinA, d.coinB])]);

      const id = await play(poorHouse, player, stays(top));
      const opened = await openNight(poorHouse, id);

      expect(opened.owed).to.equal(engine.MAX_OWED);
      expect(opened.owed).to.be.greaterThan(ESCROW);
      // The house held only the player's own escrow, so that is all it could pay.
      expect(await ledgerBalance(ledger, player.address)).to.equal(chips(ESCROW));
      expect(await ledgerBalance(ledger, await poorHouse.getAddress())).to.equal(0n);
    });

    it("refuses a planted value outside its range", async function () {
      await planted.plant([64]);

      await expect(planted.connect(alice).enter())
        .to.be.revertedWithCustomError(planted, "PlantedOutOfRange")
        .withArgs(64, 64);
    });
  });

  it("decodes the opened values the way proveNight does", async function () {
    const id = await play(night, alice, stays(1));
    const opened = await openNight(night, id);
    const again = decodeOpened(opened.handles, opened.cleartexts, opened.proof, 3, 3);

    expect(again.revealed).to.deep.equal(opened.revealed);
    expect(encodeOpened(again)).to.equal(opened.cleartexts);
  });
});
