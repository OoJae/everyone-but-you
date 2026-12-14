import { expect } from "chai";
import type { ContractTransactionResponse } from "ethers";
import { artifacts, ethers, fhevm } from "hardhat";

import { chips, deployBank, deposit, encryptAmount, fundPlayer, mintAndWrap } from "./helpers/bank";
import { deployNight, engine, fundNights, idle, openNight, seal } from "./helpers/night";

/**
 * Measures every state-changing function once on the path a player actually takes and prints one table
 * of gas and homomorphic compute units (HCU). `REPORT_GAS=true npx hardhat test` adds hardhat-gas-reporter's
 * table, which groups by the contract a transaction was sent to and therefore files the ledger's deposit,
 * escrow and pay under the token and the table.
 *
 * The numbers come from the local mock. It runs the real host contracts (access list, executor, HCU
 * limit), but it verifies inputs and decryption proofs against a single mock signer, so Sepolia costs more
 * wherever an input proof or a decryption proof is checked.
 */
describe("Costs", function () {
  // Budgets: the project's own gas ceiling per transaction, and the protocol's HCU limits per transaction.
  const GAS_BUDGET = 6_000_000n;
  const HCU_LIMIT = 20_000_000;
  const HCU_DEPTH_LIMIT = 5_000_000;

  type Row = { call: string; gas: bigint; hcu: number; depth: number };
  const rows: Row[] = [];

  async function measure(call: string, tx: Promise<ContractTransactionResponse>): Promise<void> {
    const receipt = await (await tx).wait();
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt!);
    rows.push({ call, gas: receipt!.gasUsed, hcu: globalHCU, depth: maxHCUDepth });

    expect(receipt!.gasUsed, `${call}: gas`).to.be.lessThan(GAS_BUDGET);
    expect(globalHCU, `${call}: HCU`).to.be.lessThan(HCU_LIMIT);
    expect(maxHCUDepth, `${call}: HCU depth`).to.be.lessThan(HCU_DEPTH_LIMIT);
  }

  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  after(function () {
    if (rows.length === 0) return;

    const width = Math.max(...rows.map((row) => row.call.length));
    const line = (call: string, gas: string, hcu: string, depth: string) =>
      `    ${call.padEnd(width)}  ${gas.padStart(10)}  ${hcu.padStart(10)}  ${depth.padStart(10)}`;

    console.log(`\n${line("Call (local mock)", "gas", "HCU", "HCU depth")}`);
    console.log(line("-".repeat(width), "-".repeat(10), "-".repeat(10), "-".repeat(10)));
    for (const row of rows) {
      console.log(
        line(
          row.call,
          row.gas.toLocaleString("en-US"),
          row.hcu.toLocaleString("en-US"),
          row.depth.toLocaleString("en-US"),
        ),
      );
    }
    console.log(
      `    Limits per transaction: ${GAS_BUDGET.toLocaleString("en-US")} gas (project budget), ` +
        `${HCU_LIMIT.toLocaleString("en-US")} HCU, ${HCU_DEPTH_LIMIT.toLocaleString("en-US")} HCU depth\n`,
    );
  });

  it("keeps every state-changing function within the gas and HCU budgets", async function () {
    const bank = await deployBank();
    const { ledger, faucet, table, token, alice, bob } = bank;
    const [, , , , wearer, reader] = await ethers.getSigners();

    // Smoke
    const smoke = await (await ethers.getContractFactory("Smoke")).deploy();
    await measure("Smoke.draw", smoke.connect(wearer).draw(reader.address));
    await measure("Smoke.publish", smoke.connect(wearer).publish());
    const decrypted = await fhevm.publicDecrypt([await smoke.numberOf(wearer.address)]);
    await measure(
      "Smoke.prove",
      smoke.prove(wearer.address, decrypted.abiEncodedClearValues, decrypted.decryptionProof),
    );

    // Faucet
    await measure("Faucet.drip (first chips of an account)", faucet.connect(alice).drip());
    await measure("Faucet.drip (another account)", faucet.connect(bob).drip());
    await measure("Faucet.seed", faucet.seed(table, 10_000));

    // ChipLedger, player side
    await mintAndWrap(bank, alice, chips(50));
    await measure("token.confidentialTransferAndCall -> ChipLedger deposit", deposit(bank, alice, chips(50)));
    const { handle, proof } = await encryptAmount(ledger, alice, chips(20));
    await measure("ChipLedger.withdraw", ledger.connect(alice).withdraw(handle, proof));

    // ChipLedger, table side, measured through the test table, which adds two access grants per call
    await measure("TableMock.escrow -> ChipLedger.escrow", table.escrow(alice.address, 23));
    await measure("TableMock.payUnits -> ChipLedger.pay", table.payUnits(alice.address, chips(30)));

    // ChipLedger, owner side
    const second = await (await ethers.getContractFactory("TableMock")).deploy(ledger);
    await measure("ChipLedger.registerTable", ledger.registerTable(second));
    await measure("ChipLedger.unregisterTable", ledger.unregisterTable(second));

    // The official token's own entry points, for reference
    const { usdt } = bank;
    await usdt.mint(alice.address, chips(5));
    await usdt.connect(alice).approve(token, chips(5));
    await measure("token.wrap", token.connect(alice).wrap(alice.address, chips(5)));

    // Night, on each account's first night, where every storage slot is written for the first time
    const night = await deployNight(bank);
    const [, , , , , , player, poor, idler] = await ethers.getSigners();
    await fundNights(bank, player, 2);
    const act = async (who: typeof player, stay: boolean, call: number) => {
      const sealed = await seal(night, who, stay, call);
      return night.connect(who).act(sealed.stay, sealed.call, sealed.proof);
    };
    await measure("Night.enter", night.connect(player).enter());
    await measure("Night.act, room 0 (resolve, deal room 1)", act(player, true, 10));
    await measure("Night.act, room 1 (resolve, deal room 2)", act(player, false, 20));
    await measure("Night.act, room 2 (resolve, score, pay, open 21)", act(player, true, 30));
    const playedId = await night.lastNightOf(player.address);
    const played = await openNight(night, playedId);
    await measure("Night.proveNight (played to the end)", night.proveNight(playedId, played.cleartexts, played.proof));
    await measure("Night.enter (an account without chips)", night.connect(poor).enter());

    // Expiry in each room, by a stranger
    await fundPlayer(bank, idler, chips(3 * engine.ESCROW));
    for (let room = 0; room < 3; room++) {
      await night.connect(idler).enter();
      for (let acted = 0; acted < room; acted++) await (await act(idler, true, acted)).wait();
      await idle();
      await measure(
        `Night.expire, room ${room}`,
        night.connect(bob).expire(await night.nightInProgress(idler.address)),
      );
    }
    const expired = await night.lastNightOf(idler.address);
    const opened = await openNight(night, expired);
    await measure("Night.proveNight (expired in room 2)", night.proveNight(expired, opened.cleartexts, opened.proof));
  });

  it("keeps every contract under the 24 KB code size limit and its creation code under 48 KB", async function () {
    // EIP-170 caps deployed code at 24,576 bytes; EIP-3860 caps creation code at twice that.
    const CODE_LIMIT = 24_576;
    const INITCODE_LIMIT = 2 * CODE_LIMIT;
    const contracts = ["Night", "ChipLedger", "Faucet", "Smoke", "PlantedNight", "NightRulesHarness"];

    console.log(`\n    ${"Contract".padEnd(20)}  ${"code (bytes)".padStart(12)}  ${"creation (bytes)".padStart(16)}`);
    for (const name of contracts) {
      const artifact = await artifacts.readArtifact(name);
      const code = (artifact.deployedBytecode.length - 2) / 2;
      const creation = (artifact.bytecode.length - 2) / 2;
      console.log(
        `    ${name.padEnd(20)}  ${code.toLocaleString("en-US").padStart(12)}  ${creation.toLocaleString("en-US").padStart(16)}`,
      );

      expect(code, `${name}: deployed code`).to.be.lessThan(CODE_LIMIT);
      expect(creation, `${name}: creation code`).to.be.lessThan(INITCODE_LIMIT);
    }
    console.log(
      `    Limits: ${CODE_LIMIT.toLocaleString("en-US")} bytes of code, ${INITCODE_LIMIT.toLocaleString("en-US")} of creation code\n`,
    );
  });
});
