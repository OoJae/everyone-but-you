import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import type { ContractTransactionReceipt, ContractTransactionResponse } from "ethers";
import { ethers, fhevm } from "hardhat";

import type { ChipLedger, ConfidentialUSDTMock, TableMock } from "../types";
import { aclOf } from "./helpers/acl";
import {
  type Bank,
  HISTORY_HOLDER,
  chips,
  decryptAs,
  deployBank,
  deposit,
  encryptAmount,
  expectRefused,
  fundPlayer,
  ledgerBalance,
  mintAndWrap,
  reveal,
  tokenBalance,
} from "./helpers/bank";

describe("ChipLedger", function () {
  let bank: Bank;
  let ledger: ChipLedger;
  let token: ConfidentialUSDTMock;
  let table: TableMock;
  let owner: HardhatEthersSigner;
  let alice: HardhatEthersSigner;
  let bob: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;

  /** The names of the encrypted operations a transaction asked the coprocessor for, in order. */
  function operations(receipt: ContractTransactionReceipt): string[] {
    return fhevm.parseCoprocessorEvents(receipt.logs).map((event) => event.eventName);
  }

  /** What an observer sees of a transaction's logs: who emitted what, with how many topics and bytes. */
  function logShape(receipt: ContractTransactionReceipt): string[] {
    return receipt.logs.map((log) => `${log.address}:${log.topics[0]}:${log.topics.length}:${log.data.length}`);
  }

  async function mined(tx: Promise<ContractTransactionResponse>): Promise<ContractTransactionReceipt> {
    const receipt = await (await tx).wait();
    return receipt!;
  }

  function withdraw(account: HardhatEthersSigner, units: bigint) {
    return encryptAmount(ledger, account, units).then(({ handle, proof }) =>
      ledger.connect(account).withdraw(handle, proof),
    );
  }

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  beforeEach(async function () {
    bank = await deployBank();
    ({ ledger, token, table, owner, alice, bob, stranger } = bank);
  });

  describe("deployment", function () {
    it("records the token, the owner and the chip size", async function () {
      expect(await ledger.token()).to.equal(await token.getAddress());
      expect(await ledger.owner()).to.equal(owner.address);
      expect(await ledger.CHIP()).to.equal(1_000_000n);
      expect(chips(1)).to.equal(10n ** (await token.decimals()));
    });

    it("refuses a zero token", async function () {
      const factory = await ethers.getContractFactory("ChipLedger");

      await expect(factory.deploy(ethers.ZeroAddress, owner.address)).to.be.revertedWithCustomError(
        factory,
        "ZeroAddress",
      );
    });

    it("starts every account without a balance", async function () {
      expect(await ledger.balanceOf(alice.address)).to.equal(ethers.ZeroHash);
    });

    it("emits addresses and handles only", async function () {
      const events = ledger.interface.fragments.filter((fragment) => fragment.type === "event");

      expect(events.map((event) => (event as unknown as { name: string }).name)).to.include.members([
        "Deposited",
        "Withdrawn",
        "Escrowed",
        "Paid",
        "TableRegistered",
        "TableUnregistered",
      ]);
      for (const event of events) {
        for (const input of event.inputs) {
          expect(["address", "bytes32"], `${event.format()}`).to.include(input.type);
        }
      }
    });
  });

  describe("deposit", function () {
    beforeEach(async function () {
      await mintAndWrap(bank, alice, chips(50));
    });

    it("credits the sender when the callback data is empty", async function () {
      const tx = await deposit(bank, alice, chips(20));

      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(20));
      expect(await tokenBalance(token, ledger)).to.equal(chips(20));
      expect(await tokenBalance(token, alice.address)).to.equal(chips(30));

      const receipt = await tx.wait();
      const deposited = receipt!.logs
        .filter((log) => log.address === ledger.target)
        .map((log) => ledger.interface.parseLog(log))
        .find((log) => log?.name === "Deposited");
      expect(deposited!.args.from).to.equal(alice.address);
      expect(deposited!.args.beneficiary).to.equal(alice.address);
      expect(await reveal(deposited!.args.amount)).to.equal(chips(20));
    });

    it("credits the beneficiary named in the callback data", async function () {
      const tx = await deposit(bank, alice, chips(20), bob.address);

      await expect(tx).to.emit(ledger, "Deposited");
      expect(await decryptAs(await ledger.balanceOf(bob.address), ledger, bob)).to.equal(chips(20));
      expect(await ledger.balanceOf(alice.address)).to.equal(ethers.ZeroHash);
    });

    it("lets anyone top up a table's house bankroll", async function () {
      await deposit(bank, alice, chips(20), table);

      expect(await ledgerBalance(ledger, table)).to.equal(chips(20));
    });

    it("adds up successive deposits", async function () {
      await deposit(bank, alice, chips(20));
      await deposit(bank, alice, chips(5));

      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(25));
    });

    it("credits what actually arrived: nothing when the sender is short", async function () {
      await deposit(bank, alice, chips(20));

      // Alice holds 30 more tokens. Sending 31 moves an encrypted zero.
      const tx = await deposit(bank, alice, chips(31));

      await expect(tx).to.emit(ledger, "Deposited");
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(20));
      expect(await tokenBalance(token, ledger)).to.equal(chips(20));
      expect(await tokenBalance(token, alice.address)).to.equal(chips(30));
    });

    it("looks the same whether the deposit arrived or not", async function () {
      await deposit(bank, alice, chips(1));

      const arrived = await mined(deposit(bank, alice, chips(10)));
      const short = await mined(deposit(bank, alice, chips(1000)));

      expect(operations(short)).to.deep.equal(operations(arrived));
      expect(logShape(short)).to.deep.equal(logShape(arrived));
    });

    it("rejects the callback from anyone but the token", async function () {
      const { handle } = await encryptAmount(ledger, stranger, chips(1));

      await expect(
        ledger.connect(stranger).onConfidentialTransferReceived(stranger.address, stranger.address, handle, "0x"),
      )
        .to.be.revertedWithCustomError(ledger, "OnlyToken")
        .withArgs(stranger.address);
    });

    it("rejects deposits of another token", async function () {
      const otherToken = await (await ethers.getContractFactory("ConfidentialUSDTMock")).deploy(bank.usdt);
      await mintAndWrap({ usdt: bank.usdt, token: otherToken }, alice, chips(5));

      await expect(deposit({ token: otherToken, ledger }, alice, chips(5)))
        .to.be.revertedWithCustomError(ledger, "OnlyToken")
        .withArgs(await otherToken.getAddress());
    });

    it("rejects callback data that is not one ABI-encoded address", async function () {
      const send = async (data: string) => {
        const { handle, proof } = await encryptAmount(token, alice, chips(1));
        return token
          .connect(alice)
          ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](ledger, handle, proof, data);
      };

      // 20 bytes is the packed form the wrapper uses for its own ERC-1363 data. The ledger wants 32.
      for (const data of [bob.address, "0x00", ethers.zeroPadValue(bob.address, 64)]) {
        await expect(send(data))
          .to.be.revertedWithCustomError(ledger, "InvalidDepositData")
          .withArgs(ethers.dataLength(data));
      }
      await expect(send(ethers.ZeroHash)).to.be.revertedWithCustomError(ledger, "ZeroAddress");
      expect(await tokenBalance(token, ledger)).to.equal(0n);
    });

    it("credits nobody for a plain transfer, which skips the callback", async function () {
      const { handle, proof } = await encryptAmount(token, alice, chips(5));

      await token.connect(alice)["confidentialTransfer(address,bytes32,bytes)"](ledger, handle, proof);

      expect(await tokenBalance(token, ledger)).to.equal(chips(5));
      expect(await ledger.balanceOf(alice.address)).to.equal(ethers.ZeroHash);
    });
  });

  describe("who can decrypt a balance", function () {
    beforeEach(async function () {
      await fundPlayer(bank, alice, chips(40));
      await mintAndWrap(bank, bob, chips(15));
      await deposit(bank, bob, chips(15), table);
    });

    it("lets an account decrypt its own balance", async function () {
      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(40));
    });

    it("refuses everybody else, the owner included", async function () {
      const balance = await ledger.balanceOf(alice.address);

      await expectRefused(balance, ledger, bob);
      await expectRefused(balance, ledger, owner);
      await expectRefused(balance, ledger, stranger);
    });

    it("lists only the ledger and the account on a balance's access list", async function () {
      const acl = await aclOf(await ledger.getAddress());
      const others = [bob.address, owner.address, table.target];

      const afterDeposit = await ledger.balanceOf(alice.address);
      expect(await acl.persistAllowed(afterDeposit, ledger)).to.equal(true);
      expect(await acl.persistAllowed(afterDeposit, alice.address)).to.equal(true);
      for (const other of others) {
        expect(await acl.persistAllowed(afterDeposit, other)).to.equal(false);
      }
      expect(await acl.isAllowedForDecryption(afterDeposit)).to.equal(false);

      // A handle is a hash of the computation behind it. Alice's deposit was the first the ledger ever
      // received, so the ledger computed "zero plus the amount sent", which is also how the token computed
      // the ledger's own token balance: one ciphertext, one handle, and the token is on its list. It holds
      // the same value in its own books anyway. From the first ledger-only operation on, a balance is the
      // ledger's alone.
      expect(await acl.persistAllowed(afterDeposit, token.target)).to.equal(true);
      await table.escrow(alice.address, 10);
      const afterEscrow = await ledger.balanceOf(alice.address);
      for (const other of [...others, token.target]) {
        expect(await acl.persistAllowed(afterEscrow, other)).to.equal(false);
      }
    });

    it("lists only the ledger and the table on a house bankroll's access list", async function () {
      const acl = await aclOf(await ledger.getAddress());
      const bankroll = await ledger.balanceOf(table);

      expect(await acl.persistAllowed(bankroll, ledger)).to.equal(true);
      expect(await acl.persistAllowed(bankroll, table)).to.equal(true);
      for (const other of [alice.address, bob.address, owner.address]) {
        expect(await acl.persistAllowed(bankroll, other)).to.equal(false);
      }
    });

    it("keeps the rule after every kind of balance change", async function () {
      await table.escrow(alice.address, 10);
      await expectRefused(await ledger.balanceOf(alice.address), ledger, bob);
      await expectRefused(await ledger.balanceOf(table), ledger, alice);

      await table.payUnits(alice.address, chips(3));
      await expectRefused(await ledger.balanceOf(alice.address), ledger, bob);

      await withdraw(alice, chips(1));
      await expectRefused(await ledger.balanceOf(alice.address), ledger, bob);
      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(32));
    });
  });

  describe("withdraw", function () {
    beforeEach(async function () {
      await fundPlayer(bank, alice, chips(40));
    });

    it("pays the requested amount by confidential transfer", async function () {
      const tx = await withdraw(alice, chips(15));

      expect(await decryptAs(await ledger.balanceOf(alice.address), ledger, alice)).to.equal(chips(25));
      expect(await decryptAs(await token.confidentialBalanceOf(alice.address), token, alice)).to.equal(chips(15));
      expect(await tokenBalance(token, ledger)).to.equal(chips(25));

      const receipt = await tx.wait();
      const withdrawn = receipt!.logs
        .filter((log) => log.address === ledger.target)
        .map((log) => ledger.interface.parseLog(log))
        .find((log) => log?.name === "Withdrawn");
      expect(withdrawn!.args.account).to.equal(alice.address);
      // The handle in the event is the token's own "transferred" amount, which the recipient may decrypt.
      expect(await decryptAs(withdrawn!.args.amount, token, alice)).to.equal(chips(15));
      await expectRefused(withdrawn!.args.amount, token, bob);
    });

    it("pays the whole balance when asked for exactly that", async function () {
      await withdraw(alice, chips(40));

      expect(await ledgerBalance(ledger, alice.address)).to.equal(0n);
      expect(await tokenBalance(token, alice.address)).to.equal(chips(40));
    });

    it("pays zero, without reverting, when asked for more than the balance", async function () {
      const tx = await withdraw(alice, chips(40) + 1n);

      await expect(tx).to.emit(ledger, "Withdrawn");
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(40));
      expect(await tokenBalance(token, alice.address)).to.equal(0n);
      expect(await tokenBalance(token, ledger)).to.equal(chips(40));
    });

    it("pays zero to an account that never had a balance", async function () {
      await expect(withdraw(bob, chips(1))).to.emit(ledger, "Withdrawn");

      expect(await ledgerBalance(ledger, bob.address)).to.equal(0n);
      expect(await tokenBalance(token, bob.address)).to.equal(0n);
      expect(await tokenBalance(token, ledger)).to.equal(chips(40));
    });

    it("looks the same whether it paid or not", async function () {
      const paid = await mined(withdraw(alice, chips(10)));
      const refused = await mined(withdraw(alice, chips(1000)));

      expect(operations(refused)).to.deep.equal(operations(paid));
      expect(logShape(refused)).to.deep.equal(logShape(paid));
    });

    it("cannot touch another account's balance", async function () {
      await withdraw(bob, chips(40));

      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(40));
      expect(await tokenBalance(token, bob.address)).to.equal(0n);
    });

    it("rejects an amount encrypted for somebody else", async function () {
      const { handle, proof } = await encryptAmount(ledger, bob, chips(1));

      await expect(ledger.connect(alice).withdraw(handle, proof)).to.be.reverted;
    });
  });

  describe("table registry", function () {
    it("lets the owner register a table contract", async function () {
      const other = await (await ethers.getContractFactory("TableMock")).deploy(ledger);
      expect(await ledger.isTable(other)).to.equal(false);

      await expect(ledger.registerTable(other)).to.emit(ledger, "TableRegistered").withArgs(other.target);

      expect(await ledger.isTable(other)).to.equal(true);
    });

    it("lets the owner unregister a table, which then loses its rights", async function () {
      await fundPlayer(bank, alice, chips(30));

      await expect(ledger.unregisterTable(table)).to.emit(ledger, "TableUnregistered").withArgs(table.target);

      expect(await ledger.isTable(table)).to.equal(false);
      await expect(table.escrow(alice.address, 1))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(table.target);
      await expect(table.payUnits(alice.address, 1n))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(table.target);
    });

    it("refuses registry changes from anyone but the owner", async function () {
      await expect(ledger.connect(stranger).registerTable(table))
        .to.be.revertedWithCustomError(ledger, "OwnableUnauthorizedAccount")
        .withArgs(stranger.address);
      await expect(ledger.connect(stranger).unregisterTable(table))
        .to.be.revertedWithCustomError(ledger, "OwnableUnauthorizedAccount")
        .withArgs(stranger.address);
    });

    it("refuses an address without code", async function () {
      await expect(ledger.registerTable(stranger.address))
        .to.be.revertedWithCustomError(ledger, "NotAContract")
        .withArgs(stranger.address);
      await expect(ledger.registerTable(ethers.ZeroAddress))
        .to.be.revertedWithCustomError(ledger, "NotAContract")
        .withArgs(ethers.ZeroAddress);
    });

    it("refuses to register twice or to unregister a non-table", async function () {
      await expect(ledger.registerTable(table))
        .to.be.revertedWithCustomError(ledger, "TableAlreadyRegistered")
        .withArgs(table.target);
      await expect(ledger.unregisterTable(stranger.address))
        .to.be.revertedWithCustomError(ledger, "TableNotRegistered")
        .withArgs(stranger.address);
    });
  });

  describe("escrow", function () {
    beforeEach(async function () {
      await fundPlayer(bank, alice, chips(30));
    });

    function funded(player: HardhatEthersSigner): Promise<boolean> {
      return table.lastFunded().then((handle) => fhevm.userDecryptEbool(handle, table, player));
    }

    it("moves the chips to the table when the player has them", async function () {
      const tx = await table.escrow(alice.address, 23);

      expect(await funded(alice)).to.equal(true);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(7));
      expect(await ledgerBalance(ledger, table)).to.equal(chips(23));
      await expect(tx)
        .to.emit(ledger, "Escrowed")
        .withArgs(table.target, alice.address, await table.lastFunded());
    });

    it("returns an unfunded bit and moves nothing when the player is short", async function () {
      const tx = await table.escrow(alice.address, 31);

      expect(await funded(alice)).to.equal(false);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(30));
      expect(await ledgerBalance(ledger, table)).to.equal(0n);
      await expect(tx)
        .to.emit(ledger, "Escrowed")
        .withArgs(table.target, alice.address, await table.lastFunded());
    });

    it("is funded at exactly the balance and unfunded one unit below the stake", async function () {
      await table.escrow(alice.address, 30);
      expect(await funded(alice)).to.equal(true);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(0n);

      // Bob holds one token unit less than a chip.
      await fundPlayer(bank, bob, chips(1) - 1n);
      await table.escrow(bob.address, 1);
      expect(await funded(bob)).to.equal(false);
      expect(await ledgerBalance(ledger, bob.address)).to.equal(chips(1) - 1n);
    });

    it("returns an unfunded bit for an account that never had a balance", async function () {
      await table.escrow(bob.address, 1);

      expect(await funded(bob)).to.equal(false);
      expect(await ledgerBalance(ledger, bob.address)).to.equal(0n);
      expect(await ledgerBalance(ledger, table)).to.equal(0n);
    });

    it("always funds an escrow of zero chips", async function () {
      await table.escrow(bob.address, 0);

      expect(await funded(bob)).to.equal(true);
    });

    it("hands the table a funded bit it can use in the same transaction", async function () {
      // Funded: 23 chips go in, 5 come straight back.
      await table.escrowThenPayIfFunded(alice.address, 23, chips(5));
      expect(await funded(alice)).to.equal(true);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(12));
      expect(await ledgerBalance(ledger, table)).to.equal(chips(18));

      // Unfunded: nothing goes in and, although the table holds chips, nothing comes back.
      await table.escrowThenPayIfFunded(alice.address, 23, chips(5));
      expect(await funded(alice)).to.equal(false);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(12));
      expect(await ledgerBalance(ledger, table)).to.equal(chips(18));
    });

    it("is indistinguishable onchain whether funded or not", async function () {
      // After one warm-up escrow every storage slot involved is in the same state for both calls.
      await table.escrow(alice.address, 1);

      const fundedReceipt = await mined(table.escrow(alice.address, 23));
      expect(await funded(alice)).to.equal(true);
      const unfundedReceipt = await mined(table.escrow(alice.address, 23));
      expect(await funded(alice)).to.equal(false);

      expect(operations(unfundedReceipt)).to.deep.equal(operations(fundedReceipt));
      expect(logShape(unfundedReceipt)).to.deep.equal(logShape(fundedReceipt));
      expect(unfundedReceipt.gasUsed).to.equal(fundedReceipt.gasUsed);
    });

    it("gives nobody but the caller access to the funded bit", async function () {
      const receipt = await mined(table.escrow(alice.address, 23));
      const acl = await aclOf(await ledger.getAddress());
      const bit = await table.lastFunded();

      // The ledger's own access was transient. What persists is what the table chose to grant.
      expect(await acl.persistAllowed(bit, ledger)).to.equal(false);
      expect(await acl.persistAllowed(bit, table)).to.equal(true);
      expect(await acl.persistAllowed(bit, bob.address)).to.equal(false);
      expect(receipt.status).to.equal(1);
    });

    it("refuses callers that are not tables", async function () {
      await expect(ledger.connect(stranger).escrow(alice.address, 1))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(stranger.address);
      await expect(ledger.connect(owner).escrow(alice.address, 1))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(owner.address);
      await expect(ledger.connect(alice).escrow(alice.address, 1))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(alice.address);
    });

    it("refuses a stake that does not fit in 64 bits of token units", async function () {
      const tooMany = (2n ** 64n - 1n) / chips(1) + 1n;

      await expect(table.escrow(alice.address, tooMany))
        .to.be.revertedWithCustomError(ledger, "EscrowTooLarge")
        .withArgs(tooMany);
    });
  });

  describe("pay", function () {
    beforeEach(async function () {
      await fundPlayer(bank, alice, chips(30));
      await table.escrow(alice.address, 23);
    });

    it("moves an encrypted amount from the table to the player", async function () {
      const { handle, proof } = await encryptAmount(table, owner, chips(9));

      const tx = await table.pay(alice.address, handle, proof);

      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(16));
      expect(await ledgerBalance(ledger, table)).to.equal(chips(14));
      expect(await decryptAs(await table.lastPaid(), table, alice)).to.equal(chips(9));
      await expect(tx)
        .to.emit(ledger, "Paid")
        .withArgs(table.target, alice.address, await table.lastPaid());
    });

    it("can pay an account that never had a balance", async function () {
      await table.payUnits(bob.address, chips(4));

      expect(await decryptAs(await ledger.balanceOf(bob.address), ledger, bob)).to.equal(chips(4));
      expect(await ledgerBalance(ledger, table)).to.equal(chips(19));
    });

    it("pays no more than the table holds", async function () {
      await table.payUnits(alice.address, chips(50));

      expect(await reveal(await table.lastPaid())).to.equal(chips(23));
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(30));
      expect(await ledgerBalance(ledger, table)).to.equal(0n);
    });

    it("pays zero from a table without a bankroll", async function () {
      const empty = await (await ethers.getContractFactory("TableMock")).deploy(ledger);
      await ledger.registerTable(empty);

      await empty.payUnits(alice.address, chips(5));

      expect(await reveal(await empty.lastPaid())).to.equal(0n);
      expect(await ledgerBalance(ledger, alice.address)).to.equal(chips(7));
    });

    it("looks the same whether the bankroll covered the payment or not", async function () {
      await table.payUnits(alice.address, chips(1));

      const covered = await mined(table.payUnits(alice.address, chips(2)));
      const capped = await mined(table.payUnits(alice.address, chips(99)));

      expect(operations(capped)).to.deep.equal(operations(covered));
      expect(logShape(capped)).to.deep.equal(logShape(covered));
    });

    it("refuses an amount the table has no access to", async function () {
      // The ledger can compute on Alice's balance, the table cannot. A table must not be able to use it.
      const foreign = await ledger.balanceOf(alice.address);

      await expect(table.payForeignHandle(bob.address, foreign))
        .to.be.revertedWithCustomError(ledger, "UnauthorizedUseOfEncryptedAmount")
        .withArgs(foreign, table.target);
      await expect(table.payForeignHandle(bob.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(ledger, "UnauthorizedUseOfEncryptedAmount")
        .withArgs(ethers.ZeroHash, table.target);
    });

    it("refuses to pay the zero address", async function () {
      await expect(table.payUnits(ethers.ZeroAddress, chips(1))).to.be.revertedWithCustomError(ledger, "ZeroAddress");
    });

    it("refuses callers that are not tables", async function () {
      const { handle } = await encryptAmount(ledger, stranger, chips(1));

      await expect(ledger.connect(stranger).pay(stranger.address, handle))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(stranger.address);
      await expect(ledger.connect(owner).pay(owner.address, handle))
        .to.be.revertedWithCustomError(ledger, "OnlyTable")
        .withArgs(owner.address);
    });
  });

  describe("solvency", function () {
    it("holds exactly the tokens its balances add up to, whatever happens", async function () {
      const second = await (await ethers.getContractFactory("TableMock")).deploy(ledger);
      await ledger.registerTable(second);
      const accounts = [alice.address, bob.address, stranger.address, table.target, second.target];

      const expectSolvent = async () => {
        let total = 0n;
        for (const account of accounts) total += await ledgerBalance(ledger, account);
        expect(await tokenBalance(token, ledger)).to.equal(total);
      };

      await fundPlayer(bank, alice, chips(60));
      await fundPlayer(bank, bob, chips(25));
      await expectSolvent();

      await mintAndWrap(bank, stranger, chips(10));
      await deposit(bank, stranger, chips(10), second); // bankroll top-up
      await deposit(bank, stranger, chips(99)); // arrives as zero
      await expectSolvent();

      await table.escrow(alice.address, 23); // funded
      await table.escrow(bob.address, 26); // unfunded
      await second.escrow(bob.address, 25); // funded, drains bob
      await expectSolvent();

      await table.payUnits(bob.address, chips(40)); // capped at 23
      await second.payUnits(alice.address, chips(8));
      await expectSolvent();

      await withdraw(alice, chips(45)); // paid
      await withdraw(bob, chips(24)); // refused: bob holds 23
      await withdraw(bob, chips(23)); // paid
      await expectSolvent();

      expect(await ledgerBalance(ledger, alice.address)).to.equal(0n);
      expect(await ledgerBalance(ledger, bob.address)).to.equal(0n);
      expect(await ledgerBalance(ledger, table)).to.equal(0n);
      expect(await ledgerBalance(ledger, second)).to.equal(chips(27));
      expect(await tokenBalance(token, alice.address)).to.equal(chips(45));
      expect(await tokenBalance(token, bob.address)).to.equal(chips(23));
      expect(await tokenBalance(token, HISTORY_HOLDER)).to.be.greaterThan(0n);
    });
  });
});
