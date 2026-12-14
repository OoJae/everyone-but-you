import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { ConfidentialUSDTMock, ReceiverMock, USDTMock } from "../types";
import {
  decryptAs,
  deployTokens,
  encryptAmount,
  expectRefused,
  mintAndWrap,
  reveal,
  tokenBalance,
} from "./helpers/bank";

/**
 * The local mocks must behave like the two official Sepolia tokens wherever the game touches them. Each
 * expectation below was read off the verified source of
 * 0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0 (USDT mock) and
 * 0x4E7B06D78965594eB5EF5414c357ca21E1554491 (confidential wrapper).
 */
describe("Token mocks", function () {
  const ONE_TOKEN = 1_000_000n;
  const MAX_MINT = 1_000_000n * ONE_TOKEN;

  let usdt: USDTMock;
  let token: ConfidentialUSDTMock;
  let tokenAddress: string;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  beforeEach(async function () {
    [, alice, bob] = await ethers.getSigners();
    ({ usdt, token } = await deployTokens());
    tokenAddress = await token.getAddress();
  });

  describe("USDTMock", function () {
    it("carries the deployed token's metadata", async function () {
      expect(await usdt.name()).to.equal("Tether USD (Mock)");
      expect(await usdt.symbol()).to.equal("USDTMock");
      expect(await usdt.decimals()).to.equal(6n);
      expect(await usdt.MAX_MINT_AMOUNT_TOKENS()).to.equal(1_000_000n);
    });

    it("lets anyone mint to anyone", async function () {
      const supply = await usdt.totalSupply();

      await usdt.connect(alice).mint(bob.address, 5n * ONE_TOKEN);

      expect(await usdt.balanceOf(bob.address)).to.equal(5n * ONE_TOKEN);
      expect(await usdt.totalSupply()).to.equal(supply + 5n * ONE_TOKEN);
    });

    it("mints up to 1,000,000 tokens per call and no more", async function () {
      await usdt.mint(alice.address, MAX_MINT);
      expect(await usdt.balanceOf(alice.address)).to.equal(MAX_MINT);

      await expect(usdt.mint(alice.address, MAX_MINT + 1n))
        .to.be.revertedWithCustomError(usdt, "MintAmountExceedsMax")
        .withArgs(MAX_MINT + 1n, MAX_MINT);
    });

    it("has no cap across calls", async function () {
      await usdt.mint(alice.address, MAX_MINT);
      await usdt.mint(alice.address, MAX_MINT);

      expect(await usdt.balanceOf(alice.address)).to.equal(2n * MAX_MINT);
    });

    it("refuses to change a non-zero allowance, like the real USDT", async function () {
      await usdt.connect(alice).approve(bob.address, 10n);

      await expect(usdt.connect(alice).approve(bob.address, 20n)).to.be.revertedWithoutReason();

      await usdt.connect(alice).approve(bob.address, 0n);
      await usdt.connect(alice).approve(bob.address, 20n);
      expect(await usdt.allowance(alice.address, bob.address)).to.equal(20n);
    });
  });

  describe("ConfidentialUSDTMock", function () {
    it("carries the deployed token's metadata and wraps one to one", async function () {
      expect(await token.name()).to.equal("Confidential USDT (Mock)");
      expect(await token.symbol()).to.equal("cUSDTMock");
      expect(await token.decimals()).to.equal(6n);
      expect(await token.rate()).to.equal(1n);
      expect(await token.underlying()).to.equal(await usdt.getAddress());
      expect(await token.contractURI()).to.equal(
        "data:application/json;utf8," +
          '{"name":"Confidential USDT (Mock)","symbol":"cUSDTMock",' +
          '"description":"Confidential wrapper of USDT (Mock) shielding it into a confidential token"}',
      );
    });

    describe("wrap", function () {
      it("takes the underlying and mints the same amount, encrypted", async function () {
        const amount = 25n * ONE_TOKEN;
        await usdt.mint(alice.address, amount);
        await usdt.connect(alice).approve(token, amount);

        const tx = await token.connect(alice).wrap(alice.address, amount);

        await expect(tx).to.changeTokenBalances(usdt, [alice.address, tokenAddress], [-amount, amount]);
        const receipt = await tx.wait();
        const wrap = receipt!.logs.map((log) => token.interface.parseLog(log)).find((log) => log?.name === "Wrap");
        expect(wrap!.args.to).to.equal(alice.address);
        expect(wrap!.args.roundedAmount).to.equal(amount);
        expect(await reveal(wrap!.args.encryptedWrappedAmount)).to.equal(amount);
        expect(await decryptAs(await token.confidentialBalanceOf(alice.address), token, alice)).to.equal(amount);
      });

      it("can mint to another account", async function () {
        await usdt.mint(alice.address, ONE_TOKEN);
        await usdt.connect(alice).approve(token, ONE_TOKEN);

        await token.connect(alice).wrap(bob.address, ONE_TOKEN);

        expect(await tokenBalance(token, bob.address)).to.equal(ONE_TOKEN);
        expect(await tokenBalance(token, alice.address)).to.equal(0n);
      });

      it("keeps a balance readable by its holder only", async function () {
        await mintAndWrap({ usdt, token }, alice, ONE_TOKEN);
        const balance = await token.confidentialBalanceOf(alice.address);

        expect(await decryptAs(balance, token, alice)).to.equal(ONE_TOKEN);
        await expectRefused(balance, token, bob);
      });
    });

    describe("confidential transfer", function () {
      beforeEach(async function () {
        await mintAndWrap({ usdt, token }, alice, 10n * ONE_TOKEN);
      });

      it("moves the amount when the sender holds it", async function () {
        const { handle, proof } = await encryptAmount(token, alice, 4n * ONE_TOKEN);

        await token.connect(alice)["confidentialTransfer(address,bytes32,bytes)"](bob.address, handle, proof);

        expect(await tokenBalance(token, alice.address)).to.equal(6n * ONE_TOKEN);
        expect(await tokenBalance(token, bob.address)).to.equal(4n * ONE_TOKEN);
      });

      it("moves an encrypted zero, without reverting, when the sender is short", async function () {
        const { handle, proof } = await encryptAmount(token, alice, 10n * ONE_TOKEN + 1n);

        const tx = await token
          .connect(alice)
          ["confidentialTransfer(address,bytes32,bytes)"](bob.address, handle, proof);
        const receipt = await tx.wait();

        const transfer = receipt!.logs
          .map((log) => token.interface.parseLog(log))
          .find((log) => log?.name === "ConfidentialTransfer");
        expect(await reveal(transfer!.args.amount)).to.equal(0n);
        expect(await tokenBalance(token, alice.address)).to.equal(10n * ONE_TOKEN);
        expect(await tokenBalance(token, bob.address)).to.equal(0n);
      });
    });

    describe("transfer and call", function () {
      const amount = 3n * ONE_TOKEN;
      let accepting: ReceiverMock;
      let refusing: ReceiverMock;

      beforeEach(async function () {
        const factory = await ethers.getContractFactory("ReceiverMock");
        accepting = await factory.deploy(true);
        refusing = await factory.deploy(false);
        await mintAndWrap({ usdt, token }, alice, 10n * ONE_TOKEN);
      });

      async function transferAndCall(receiver: ReceiverMock, units: bigint, data: string) {
        const { handle, proof } = await encryptAmount(token, alice, units);
        return token
          .connect(alice)
          ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](receiver, handle, proof, data);
      }

      it("hands the receiver the sender, the amount moved and the data", async function () {
        const tx = await transferAndCall(accepting, amount, "0xc0ffee");
        const receipt = await tx.wait();

        const received = receipt!.logs
          .filter((log) => log.address === accepting.target)
          .map((log) => accepting.interface.parseLog(log))
          .find((log) => log?.name === "Received");
        expect(received!.args.operator).to.equal(alice.address);
        expect(received!.args.from).to.equal(alice.address);
        expect(received!.args.data).to.equal("0xc0ffee");
        expect(await reveal(received!.args.amount)).to.equal(amount);
      });

      it("leaves the tokens with a receiver that accepts", async function () {
        await transferAndCall(accepting, amount, "0x");

        expect(await tokenBalance(token, accepting)).to.equal(amount);
        expect(await tokenBalance(token, alice.address)).to.equal(7n * ONE_TOKEN);
      });

      it("refunds the sender when the receiver refuses", async function () {
        await transferAndCall(refusing, amount, "0x");

        expect(await tokenBalance(token, refusing)).to.equal(0n);
        expect(await tokenBalance(token, alice.address)).to.equal(10n * ONE_TOKEN);
      });

      it("hands the receiver an encrypted zero when the sender is short", async function () {
        const tx = await transferAndCall(accepting, 11n * ONE_TOKEN, "0x");
        const receipt = await tx.wait();

        const received = receipt!.logs
          .filter((log) => log.address === accepting.target)
          .map((log) => accepting.interface.parseLog(log))
          .find((log) => log?.name === "Received");
        expect(await reveal(received!.args.amount)).to.equal(0n);
        expect(await tokenBalance(token, accepting)).to.equal(0n);
        expect(await tokenBalance(token, alice.address)).to.equal(10n * ONE_TOKEN);
      });
    });

    describe("unwrap", function () {
      const held = 10n * ONE_TOKEN;

      beforeEach(async function () {
        await mintAndWrap({ usdt, token }, alice, held);
      });

      /** Requests an unwrap of `units` to bob and returns the request id, which is the burnt-amount handle. */
      async function requestUnwrap(units: bigint): Promise<string> {
        const { handle, proof } = await encryptAmount(token, alice, units);
        const tx = await token
          .connect(alice)
          ["unwrap(address,address,bytes32,bytes)"](alice.address, bob.address, handle, proof);
        const receipt = await tx.wait();

        const requested = receipt!.logs
          .map((log) => token.interface.parseLog(log))
          .find((log) => log?.name === "UnwrapRequested");
        expect(requested!.args.receiver).to.equal(bob.address);
        return requested!.args.unwrapRequestId;
      }

      it("burns at once and releases the underlying against the key network's proof", async function () {
        const requestId = await requestUnwrap(4n * ONE_TOKEN);
        expect(await tokenBalance(token, alice.address)).to.equal(6n * ONE_TOKEN);
        expect(await token.unwrapRequester(requestId)).to.equal(bob.address);
        expect(await usdt.balanceOf(bob.address)).to.equal(0n);

        const decrypted = await fhevm.publicDecrypt([requestId]);
        const cleartext = decrypted.clearValues[requestId as `0x${string}`] as bigint;
        expect(cleartext).to.equal(4n * ONE_TOKEN);

        await token.finalizeUnwrap(requestId, cleartext, decrypted.decryptionProof);

        expect(await usdt.balanceOf(bob.address)).to.equal(4n * ONE_TOKEN);
        expect(await token.unwrapRequester(requestId)).to.equal(ethers.ZeroAddress);
      });

      it("releases nothing for an unwrap above the balance", async function () {
        const requestId = await requestUnwrap(held + 1n);
        expect(await tokenBalance(token, alice.address)).to.equal(held);

        const decrypted = await fhevm.publicDecrypt([requestId]);
        await token.finalizeUnwrap(requestId, 0n, decrypted.decryptionProof);

        expect(await usdt.balanceOf(bob.address)).to.equal(0n);
      });

      it("rejects a cleartext the key network did not sign", async function () {
        const requestId = await requestUnwrap(4n * ONE_TOKEN);
        const decrypted = await fhevm.publicDecrypt([requestId]);

        await expect(token.finalizeUnwrap(requestId, held, decrypted.decryptionProof)).to.be.revertedWithCustomError(
          ...fhevm.revertedWithCustomErrorArgs("KMSVerifier", "KMSInvalidSigner"),
        );
      });

      it("rejects an unknown request", async function () {
        await expect(token.finalizeUnwrap(ethers.id("unknown"), 0n, "0x"))
          .to.be.revertedWithCustomError(token, "InvalidUnwrapRequest")
          .withArgs(ethers.id("unknown"));
      });
    });
  });
});
