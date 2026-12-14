import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import type { ContractTransactionResponse } from "ethers";
import { artifacts, ethers, fhevm } from "hardhat";

import { deployBank } from "./helpers/bank";
import { deployDuel, fundDuels, idleLap, mined, openDuel, play } from "./helpers/duel";

/**
 * Measures every state-changing function of the Duel at 2, 3 and 4 seats on the path a table actually takes,
 * and prints one table of gas and homomorphic compute units (HCU), like test/Costs.ts does for the Night.
 *
 * The numbers come from the local mock, which runs the real host contracts (access list, executor, HCU limit)
 * but charges less gas per encrypted operation than Sepolia: the Night's `act` costs 1.38M gas here and 3.98M
 * there. With Sepolia's block gas limit at 16,777,216, every Duel call must stay at or under 5,000,000 mock gas.
 */
describe("Duel costs", function () {
  const GAS_BUDGET = 5_000_000n;
  const HCU_LIMIT = 20_000_000;
  const HCU_DEPTH_LIMIT = 5_000_000;

  type Row = { call: string; gas: bigint; hcu: number; depth: number };
  const rows: Row[] = [];

  async function measure(call: string, tx: Promise<ContractTransactionResponse>): Promise<void> {
    const receipt = await mined(tx);
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
    rows.push({ call, gas: receipt.gasUsed, hcu: globalHCU, depth: maxHCUDepth });

    expect(receipt.gasUsed, `${call}: gas`).to.be.lessThanOrEqual(GAS_BUDGET);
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
      `    Limits per transaction: ${GAS_BUDGET.toLocaleString("en-US")} mock gas (project budget), ` +
        `${HCU_LIMIT.toLocaleString("en-US")} HCU, ${HCU_DEPTH_LIMIT.toLocaleString("en-US")} HCU depth\n`,
    );
  });

  it("keeps every Duel call at 2, 3 and 4 seats within the gas and HCU budgets", async function () {
    const bank = await deployBank();
    const duel = await deployDuel(bank);
    const signers = await ethers.getSigners();

    // A first escrow into the Duel creates its ledger balance; open and cancel one table so that the rows
    // below show what every later table pays.
    await fundDuels(bank, signers[19], 1);
    await duel.connect(signers[19]).open(2);
    await measure("Duel.cancel, 2 seats (refund)", duel.connect(signers[19]).cancel(1n));

    for (const seats of [2, 3, 4]) {
      const players = signers.slice(4 * seats, 4 * seats + seats);
      for (const player of players) await fundDuels(bank, player, 1);
      const tag = `${seats} seats`;

      await measure(`Duel.open, ${tag}`, duel.connect(players[0]).open(seats));
      const id = await duel.tableCount();
      for (let seat = 1; seat < seats - 1; seat++) {
        await measure(`Duel.sit, ${tag}`, duel.connect(players[seat]).sit(id));
      }
      await measure(`Duel.sit, ${tag}, fills the table (deal)`, duel.connect(players[seats - 1]).sit(id));

      await measure(`Duel.glance, ${tag}`, duel.connect(players[0]).glance());
      await measure(`Duel.show, ${tag}`, duel.connect(players[1]).show(0));

      for (let lap = 0; lap < 3; lap++) {
        for (let seat = 0; seat < seats - 1; seat++) {
          const sending = play(duel, players[seat], seat % 2 === 0, 10 * seat);
          if (lap === 0 && seat === 0) await measure(`Duel.play, ${tag}, not closing`, sending);
          else await mined(sending);
        }
        await measure(`Duel.play, ${tag}, closes lap ${lap}`, play(duel, players[seats - 1], lap !== 1, 33));
      }

      await measure(`Duel.settle, ${tag}${seats === 2 ? " (pay 2)" : ""}`, duel.connect(players[0]).settle(id));
      const opened = await openDuel(duel, id);
      await measure(`Duel.proveDuel, ${tag}`, duel.proveDuel(id, opened.cleartexts, opened.proof));

      // closeLap on a lap nobody played: the same encrypted operations as a closing play, without the inputs.
      const idle = await startIdle(duel, players);
      await idleLap();
      await measure(`Duel.closeLap, ${tag}`, duel.closeLap(idle));
    }
  });

  async function startIdle(duel: Awaited<ReturnType<typeof deployDuel>>, players: HardhatEthersSigner[]) {
    await mined(duel.connect(players[0]).open(players.length));
    const id = await duel.tableCount();
    for (const player of players.slice(1)) await mined(duel.connect(player).sit(id));
    return id;
  }

  it("keeps the Duel and its harnesses under the 24 KB code size limit", async function () {
    const CODE_LIMIT = 24_576;
    const INITCODE_LIMIT = 2 * CODE_LIMIT;

    console.log(`\n    ${"Contract".padEnd(20)}  ${"code (bytes)".padStart(12)}  ${"creation (bytes)".padStart(16)}`);
    for (const name of ["Duel", "PlantedDuel", "DuelRulesHarness"]) {
      const artifact = await artifacts.readArtifact(name);
      const code = (artifact.deployedBytecode.length - 2) / 2;
      const creation = (artifact.bytecode.length - 2) / 2;
      console.log(
        `    ${name.padEnd(20)}  ${code.toLocaleString("en-US").padStart(12)}  ${creation.toLocaleString("en-US").padStart(16)}`,
      );
      expect(code, `${name}: deployed code`).to.be.lessThan(CODE_LIMIT);
      expect(creation, `${name}: creation code`).to.be.lessThan(INITCODE_LIMIT);
    }
  });
});
