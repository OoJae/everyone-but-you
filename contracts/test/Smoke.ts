import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { Smoke } from "../types";
import { aclOf } from "./helpers/acl";

describe("Smoke", function () {
  let smoke: Smoke;
  let smokeAddress: string;
  let wearer: HardhatEthersSigner;
  let reader: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;

  /** Draws a number for the wearer and returns its handle. */
  async function draw(): Promise<string> {
    await smoke.connect(wearer).draw(reader.address);
    return smoke.numberOf(wearer.address);
  }

  function decryptAs(handle: string, user: HardhatEthersSigner): Promise<bigint> {
    return fhevm.userDecryptEuint(FhevmType.euint8, handle, smokeAddress, user);
  }

  before(function () {
    if (!fhevm.isMock) {
      // The live-network version of this suite is test/sepolia/Smoke.sepolia.ts.
      this.skip();
    }
  });

  // The FHEVM mock does not support chain snapshots, so every test deploys afresh instead of using
  // loadFixture.
  beforeEach(async function () {
    [, wearer, reader, stranger] = await ethers.getSigners();
    smoke = await (await ethers.getContractFactory("Smoke")).deploy();
    smokeAddress = await smoke.getAddress();
  });

  describe("draw", function () {
    it("stores a handle for the wearer and announces it", async function () {
      expect(await smoke.numberOf(wearer.address)).to.equal(ethers.ZeroHash);

      const tx = await smoke.connect(wearer).draw(reader.address);
      const handle = await smoke.numberOf(wearer.address);

      expect(handle).to.not.equal(ethers.ZeroHash);
      await expect(tx).to.emit(smoke, "Drawn").withArgs(wearer.address, reader.address, handle);
    });

    it("draws numbers between 0 and 63", async function () {
      const seen = new Set<bigint>();
      for (let i = 0; i < 24; i++) {
        const value = await decryptAs(await draw(), reader);
        expect(value).to.be.within(0n, 63n);
        seen.add(value);
      }
      // 24 uniform draws from 64 values landing on fewer than 6 distinct values would mean a broken draw.
      expect(seen.size).to.be.greaterThan(5);
    });

    it("refuses a wearer who names themselves as reader", async function () {
      await expect(smoke.connect(wearer).draw(wearer.address)).to.be.revertedWithCustomError(smoke, "ReaderIsWearer");
    });

    it("replaces the number and clears the proof on a new draw", async function () {
      const first = await draw();
      await smoke.connect(wearer).publish();
      const decrypted = await fhevm.publicDecrypt([first]);
      await smoke.prove(wearer.address, decrypted.abiEncodedClearValues, decrypted.decryptionProof);
      expect((await smoke.proven(wearer.address)).done).to.equal(true);

      const second = await draw();

      expect(second).to.not.equal(first);
      expect(await smoke.proven(wearer.address)).to.deep.equal([false, 0n]);
    });
  });

  describe("who can decrypt the number", function () {
    it("lets the reader decrypt it", async function () {
      const handle = await draw();

      const value = await decryptAs(handle, reader);

      expect(value).to.be.within(0n, 63n);
      expect(value).to.equal(await fhevm.debugger.decryptEuint(FhevmType.euint8, handle));
    });

    it("refuses the wearer", async function () {
      const handle = await draw();

      await expect(decryptAs(handle, wearer)).to.be.rejectedWith(
        `User ${wearer.address} is not authorized to user decrypt handle ${handle}`,
      );
    });

    it("refuses a stranger", async function () {
      const handle = await draw();

      await expect(decryptAs(handle, stranger)).to.be.rejectedWith("is not authorized to user decrypt");
    });

    it("lists the contract and the reader, and nobody else, on the access list", async function () {
      const handle = await draw();
      const acl = await aclOf(smokeAddress);

      expect(await acl.persistAllowed(handle, smokeAddress)).to.equal(true);
      expect(await acl.persistAllowed(handle, reader.address)).to.equal(true);
      expect(await acl.persistAllowed(handle, wearer.address)).to.equal(false);
      expect(await acl.persistAllowed(handle, stranger.address)).to.equal(false);
      expect(await acl.isAllowedForDecryption(handle)).to.equal(false);
    });
  });

  // Known protocol property: anyone on a handle's access list can add anyone else by calling the
  // protocol's ACL contract directly. No application contract can prevent it. The game does not pretend
  // otherwise: showing a wearer their number is a move ("Show"), and stakes are sized accordingly.
  describe("re-grant through the protocol's ACL contract", function () {
    it("lets the reader grant the wearer, after which the wearer can decrypt", async function () {
      const handle = await draw();
      const acl = await aclOf(smokeAddress, reader);

      await acl.allow(handle, wearer.address);

      expect(await acl.persistAllowed(handle, wearer.address)).to.equal(true);
      expect(await decryptAs(handle, wearer)).to.equal(await decryptAs(handle, reader));
    });

    it("does not let the wearer grant themselves", async function () {
      const handle = await draw();
      const acl = await aclOf(smokeAddress, wearer);

      await expect(acl.allow(handle, wearer.address))
        .to.be.revertedWithCustomError(acl, "SenderNotAllowed")
        .withArgs(wearer.address);
    });

    it("does not let a stranger grant the wearer", async function () {
      const handle = await draw();
      const acl = await aclOf(smokeAddress, stranger);

      await expect(acl.allow(handle, wearer.address))
        .to.be.revertedWithCustomError(acl, "SenderNotAllowed")
        .withArgs(stranger.address);
    });
  });

  describe("publish and prove", function () {
    it("refuses public decryption before the wearer publishes", async function () {
      const handle = await draw();

      await expect(fhevm.publicDecrypt([handle])).to.be.rejectedWith("is not allowed for public decryption");
    });

    it("proves the published number onchain", async function () {
      const handle = await draw();
      const expected = await decryptAs(handle, reader);

      await smoke.connect(wearer).publish();
      const decrypted = await fhevm.publicDecrypt([handle]);
      expect(decrypted.clearValues[handle as `0x${string}`]).to.equal(expected);

      // Anyone may submit the proof: its validity rests on the signatures, not on the sender.
      const tx = await smoke
        .connect(stranger)
        .prove(wearer.address, decrypted.abiEncodedClearValues, decrypted.decryptionProof);

      await expect(tx).to.emit(smoke, "Proven").withArgs(wearer.address, expected);
      expect(await smoke.proven(wearer.address)).to.deep.equal([true, expected]);
    });

    it("rejects a tampered cleartext", async function () {
      const handle = await draw();
      await smoke.connect(wearer).publish();
      const decrypted = await fhevm.publicDecrypt([handle]);
      const real = decrypted.clearValues[handle as `0x${string}`] as bigint;
      const tampered = ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [(real + 1n) % 64n]);

      // The signatures cover the real cleartext, so they recover to addresses outside the key network.
      await expect(smoke.prove(wearer.address, tampered, decrypted.decryptionProof)).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
      );
      expect(await smoke.proven(wearer.address)).to.deep.equal([false, 0n]);
    });

    it("rejects a proof made for another wearer's number", async function () {
      const handle = await draw();
      await smoke.connect(wearer).publish();
      const decrypted = await fhevm.publicDecrypt([handle]);

      // The reader wears a number too. The wearer's proof must not prove it.
      await smoke.connect(reader).draw(wearer.address);
      await smoke.connect(reader).publish();

      await expect(
        smoke.prove(reader.address, decrypted.abiEncodedClearValues, decrypted.decryptionProof),
      ).to.be.revertedWithCustomError(...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"));
    });

    it("rejects an empty proof", async function () {
      await draw();
      await smoke.connect(wearer).publish();
      const cleartexts = ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [7]);

      await expect(smoke.prove(wearer.address, cleartexts, "0x")).to.be.revertedWithCustomError(
        ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "EmptyDecryptionProof"),
      );
    });

    it("has nothing to publish or prove before a draw", async function () {
      await expect(smoke.connect(wearer).publish())
        .to.be.revertedWithCustomError(smoke, "NothingDrawn")
        .withArgs(wearer.address);
      await expect(smoke.prove(wearer.address, "0x", "0x"))
        .to.be.revertedWithCustomError(smoke, "NothingDrawn")
        .withArgs(wearer.address);
      expect(await smoke.proven(wearer.address)).to.deep.equal([false, 0n]);
    });
  });
});
