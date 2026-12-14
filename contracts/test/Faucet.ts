import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import type { ChipLedger, ConfidentialUSDTMock, Faucet, TableMock, USDTMock } from "../types";
import {
  type Bank,
  DRIP_CHIPS,
  chips,
  decryptAs,
  deployBank,
  deployTokens,
  expectRefused,
  ledgerBalance,
  tokenBalance,
} from "./helpers/bank";

describe("Faucet", function () {
  const DAY = 24n * 60n * 60n;
  const MAX_CHIPS_PER_CALL = 1_000_000n;

  let bank: Bank;
  let faucet: Faucet;
  let ledger: ChipLedger;
  let token: ConfidentialUSDTMock;
  let usdt: USDTMock;
  let table: TableMock;
  let owner: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  beforeEach(async function () {
    bank = await deployBank();
    ({ faucet, ledger, token, usdt, table, owner, alice, bob, stranger } = bank);
  });

  describe("deployment", function () {
    it("records what it was given", async function () {
      expect(await faucet.underlying()).to.equal(await usdt.getAddress());
      expect(await faucet.token()).to.equal(await token.getAddress());
      expect(await faucet.ledger()).to.equal(await ledger.getAddress());
      expect(await faucet.dripChips()).to.equal(DRIP_CHIPS);
      expect(await faucet.owner()).to.equal(owner.address);
      expect(await faucet.COOLDOWN()).to.equal(DAY);
      expect(await faucet.MAX_CHIPS_PER_CALL()).to.equal(MAX_CHIPS_PER_CALL);
    });

    it("sizes its largest mint to the USDT mock's per-call limit", async function () {
      const mintLimit = (await usdt.MAX_MINT_AMOUNT_TOKENS()) * 10n ** (await usdt.decimals());

      expect(chips(MAX_CHIPS_PER_CALL)).to.equal(mintLimit);
    });

    it("refuses contracts that do not belong together", async function () {
      const factory = await ethers.getContractFactory("Faucet");
      const other = await deployTokens();
      const otherLedger = await (await ethers.getContractFactory("ChipLedger")).deploy(other.token, owner.address);

      // A wrapper of another underlying, and a ledger holding another token.
      await expect(factory.deploy(usdt, other.token, ledger, DRIP_CHIPS, owner.address)).to.be.revertedWithCustomError(
        factory,
        "TokenMismatch",
      );
      await expect(factory.deploy(usdt, token, otherLedger, DRIP_CHIPS, owner.address)).to.be.revertedWithCustomError(
        factory,
        "TokenMismatch",
      );
    });

    it("refuses a drip of zero chips or above the per-call limit", async function () {
      const factory = await ethers.getContractFactory("Faucet");

      await expect(factory.deploy(usdt, token, ledger, 0, owner.address))
        .to.be.revertedWithCustomError(factory, "InvalidChipAmount")
        .withArgs(0);
      await expect(factory.deploy(usdt, token, ledger, MAX_CHIPS_PER_CALL + 1n, owner.address))
        .to.be.revertedWithCustomError(factory, "InvalidChipAmount")
        .withArgs(MAX_CHIPS_PER_CALL + 1n);
    });
  });

  describe("drip", function () {
    it("puts chips in the caller's ledger balance in one transaction", async function () {
      const tx = await faucet.connect(alice).drip();

      await expect(tx).to.emit(faucet, "Dripped").withArgs(alice.address, DRIP_CHIPS);
      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(DRIP_CHIPS));
    });

    it("mints, wraps and deposits exactly the drip, leaving the faucet empty", async function () {
      const tx = await faucet.connect(alice).drip();

      // The freshly minted underlying ends up backing the wrapper, and the wrapped tokens in the ledger.
      await expect(tx).to.changeTokenBalances(usdt, [token, faucet, alice], [chips(DRIP_CHIPS), 0n, 0n]);
      expect(await tokenBalance(token, ledger)).to.equal(chips(DRIP_CHIPS));
      expect(await tokenBalance(token, faucet)).to.equal(0n);
      expect(await tokenBalance(token, alice.address)).to.equal(0n);
      expect(await usdt.allowance(faucet, token)).to.equal(0n);
    });

    it("emits a ledger deposit from the faucet for the caller", async function () {
      const tx = await faucet.connect(alice).drip();
      const receipt = await tx.wait();

      const deposited = receipt!.logs
        .filter((log) => log.address === ledger.target)
        .map((log) => ledger.interface.parseLog(log))
        .find((log) => log?.name === "Deposited");
      expect(deposited!.args.from).to.equal(faucet.target);
      expect(deposited!.args.beneficiary).to.equal(alice.address);
    });

    it("keeps the dripped balance readable by its owner only", async function () {
      await faucet.connect(alice).drip();
      await faucet.connect(bob).drip();

      const balance = await ledger.balanceOf(alice.address);
      await expectRefused(balance, ledger, bob);
      await expectRefused(balance, ledger, owner);
    });

    it("lets a dripped player escrow and withdraw", async function () {
      await faucet.connect(alice).drip();

      await table.escrow(alice.address, 23);

      expect(await fhevm.userDecryptEbool(await table.lastFunded(), table, alice)).to.equal(true);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(DRIP_CHIPS - 23n));
    });
  });

  describe("daily cap", function () {
    it("refuses a second drip from the same address within a day", async function () {
      await faucet.connect(alice).drip();
      const readyAt = BigInt(await time.latest()) + DAY;
      expect(await faucet.nextDripAt(alice.address)).to.equal(readyAt);

      await expect(faucet.connect(alice).drip())
        .to.be.revertedWithCustomError(faucet, "DripTooSoon")
        .withArgs(alice.address, readyAt);

      await time.increaseTo(readyAt - 2n);
      await expect(faucet.connect(alice).drip())
        .to.be.revertedWithCustomError(faucet, "DripTooSoon")
        .withArgs(alice.address, readyAt);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(DRIP_CHIPS));
    });

    it("allows the next drip once a day has passed", async function () {
      await faucet.connect(alice).drip();
      const readyAt = await faucet.nextDripAt(alice.address);

      await time.setNextBlockTimestamp(readyAt);
      await faucet.connect(alice).drip();

      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(2n * DRIP_CHIPS));
      expect(await faucet.nextDripAt(alice.address)).to.equal(readyAt + DAY);
    });

    it("counts each address separately", async function () {
      expect(await faucet.nextDripAt(bob.address)).to.equal(0n);

      await faucet.connect(alice).drip();
      await faucet.connect(bob).drip();

      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(DRIP_CHIPS));
      expect(await ledgerBalance(ledger, bob.address)).to.equal(chips(DRIP_CHIPS));
      expect(await tokenBalance(token, ledger)).to.equal(chips(2n * DRIP_CHIPS));
    });
  });

  describe("seed", function () {
    it("lets the owner fund a table's house bankroll", async function () {
      const tx = await faucet.seed(table, 5_000);

      await expect(tx).to.emit(faucet, "Seeded").withArgs(table.target, 5_000);
      expect(await ledgerBalance(ledger, table)).to.equal(chips(5_000));
      expect(await tokenBalance(token, ledger)).to.equal(chips(5_000));
      expect(await tokenBalance(token, faucet)).to.equal(0n);
    });

    it("can seed the per-call maximum, and again", async function () {
      await faucet.seed(table, MAX_CHIPS_PER_CALL);
      await faucet.seed(table, MAX_CHIPS_PER_CALL);

      expect(await ledgerBalance(ledger, table)).to.equal(chips(2n * MAX_CHIPS_PER_CALL));
    });

    it("is not subject to the drip cap", async function () {
      await faucet.seed(table, 10);
      await faucet.seed(table, 10);
      await faucet.connect(owner).drip();

      expect(await ledgerBalance(ledger, table)).to.equal(chips(20));
      expect(await ledgerBalance(ledger, owner.address)).to.equal(chips(DRIP_CHIPS));
    });

    it("refuses anyone but the owner", async function () {
      await expect(faucet.connect(stranger).seed(table, 10))
        .to.be.revertedWithCustomError(faucet, "OwnableUnauthorizedAccount")
        .withArgs(stranger.address);
    });

    it("refuses an address that is not a registered table", async function () {
      const unregistered = await (await ethers.getContractFactory("TableMock")).deploy(ledger);

      await expect(faucet.seed(unregistered, 10))
        .to.be.revertedWithCustomError(faucet, "NotATable")
        .withArgs(unregistered.target);
      await expect(faucet.seed(alice.address, 10))
        .to.be.revertedWithCustomError(faucet, "NotATable")
        .withArgs(alice.address);
    });

    it("refuses zero chips and more than one mint can cover", async function () {
      await expect(faucet.seed(table, 0)).to.be.revertedWithCustomError(faucet, "InvalidChipAmount").withArgs(0);
      await expect(faucet.seed(table, MAX_CHIPS_PER_CALL + 1n))
        .to.be.revertedWithCustomError(faucet, "InvalidChipAmount")
        .withArgs(MAX_CHIPS_PER_CALL + 1n);
    });
  });
});
