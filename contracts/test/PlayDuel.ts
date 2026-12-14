import { expect } from "chai";
import hre, { ethers, fhevm } from "hardhat";

import { chooseMove, playDuel } from "../scripts/play-duel";
import { chips, deployBank, ledgerBalance } from "./helpers/bank";
import { RULES, deployDuel, play } from "./helpers/duel";

/**
 * Runs scripts/play-duel.ts in the test runner's local mock: the script the Sepolia rehearsal uses, end to end,
 * from two accounts without chips to a proven duel.
 */
describe("scripts/play-duel.ts", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  async function setUp() {
    const bank = await deployBank();
    const duel = await deployDuel(bank);
    const addresses = {
      duel: await duel.getAddress(),
      ledger: await bank.ledger.getAddress(),
      faucet: await bank.faucet.getAddress(),
    };
    return { bank, duel, addresses };
  }

  it("drips for both seats, plays three laps with a glance, settles and proves", async function () {
    const { bank, duel, addresses } = await setUp();
    const signers = await ethers.getSigners();
    const [first, second] = [signers[16], signers[17]];
    const lines: string[] = [];

    const played = await playDuel(hre, { first, second, addresses, log: (line) => lines.push(line) });

    expect(played.transactions.map((t) => t.step)).to.deep.equal([
      "faucet drip, seat 0",
      "open",
      "faucet drip, seat 1",
      "sit",
      "glance, seat 0",
      "play, lap 0, seat 0",
      "play, lap 0, seat 1",
      "play, lap 1, seat 0",
      "play, lap 1, seat 1",
      "play, lap 2, seat 0",
      "play, lap 2, seat 1",
      "settle",
      "proveDuel",
    ]);
    for (const t of played.transactions) expect(lines.join("\n")).to.include(t.hash);

    // Each seat saw the other's number, was refused its own, and the flip opened what they saw.
    expect(played.ownRefused).to.deep.equal([true, true]);
    expect([played.opened.numbers[1], played.opened.numbers[0]]).to.deep.equal(played.seen);
    expect(played.glance).to.equal(played.opened.numbers[0] >= RULES.glanceLine);
    // What seat 0 decrypted after each lap is what opened, and what the strategy chose.
    expect(played.choices).to.deep.equal(played.opened.stays);
    for (let lap = 0; lap < 3; lap++) {
      expect(played.choices[lap][0]).to.equal(chooseMove(lap, played.seen[0], played.glance).stay);
      expect(played.choices[lap][1]).to.equal(chooseMove(lap, played.seen[1], null).stay);
    }

    const info = await duel.tableInfo(played.id);
    expect([info.proven, info.allFunded]).to.deep.equal([true, true]);
    expect(info.owed.map(Number).slice(0, 2)).to.deep.equal(played.opened.owed);
    // The drip's chips, less the escrow, plus what the duel paid.
    const drip = Number(await bank.faucet.dripChips());
    for (const seat of [0, 1]) {
      const balance = await ledgerBalance(bank.ledger, played.players[seat]);
      expect(balance).to.equal(chips(drip - RULES.escrow + played.opened.owed[seat]));
    }
  });

  it("derives seat 1 from seat 0, sends it gas, and finds the same account again", async function () {
    const { duel, addresses } = await setUp();
    const first = (await ethers.getSigners())[18];

    const played = await playDuel(hre, { first, addresses, log: () => {} });
    expect(played.transactions[0].step).to.equal("ETH for seat 1");
    expect((await duel.tableInfo(played.id)).proven).to.equal(true);

    const again = await playDuel(hre, { first, addresses, log: () => {} });
    expect(again.players).to.deep.equal(played.players);
    expect(again.transactions.map((t) => t.step)).to.not.include("ETH for seat 1");
    expect(again.id).to.equal(played.id + 1n);
  });

  it("resumes a duel already in progress where it stopped", async function () {
    const { bank, duel, addresses } = await setUp();
    const signers = await ethers.getSigners();
    const [first, second] = [signers[16], signers[17]];
    await bank.faucet.connect(first).drip();
    await bank.faucet.connect(second).drip();
    await duel.connect(first).open(2);
    await duel.connect(second).sit(1n);
    await play(duel, second, true);

    const played = await playDuel(hre, { first, second, addresses, log: () => {} });

    expect(played.transactions.map((t) => t.step)).to.deep.equal([
      "glance, seat 0",
      "play, lap 0, seat 0",
      "play, lap 1, seat 0",
      "play, lap 1, seat 1",
      "play, lap 2, seat 0",
      "play, lap 2, seat 1",
      "settle",
      "proveDuel",
    ]);
    expect(played.choices[0][1]).to.equal(true);
    expect((await duel.tableInfo(played.id)).proven).to.equal(true);
  });
});
