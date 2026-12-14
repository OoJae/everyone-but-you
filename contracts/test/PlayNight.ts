import { expect } from "chai";
import hre, { ethers, fhevm } from "hardhat";

import { playNight } from "../scripts/play-night";
import { deployBank, ledgerBalance } from "./helpers/bank";
import { deployNight, engine } from "./helpers/night";

/**
 * Runs scripts/play-night.ts in the test runner's local mock: the script the Sepolia rehearsal uses, end to
 * end, from an account without chips to a proven night.
 */
describe("scripts/play-night.ts", function () {
  before(function () {
    if (!fhevm.isMock) this.skip();
  });

  it("drips, plays a whole night on the player's own reading of the ghosts, and proves it", async function () {
    const bank = await deployBank();
    const night = await deployNight(bank);
    const [, , , , , , , , , , , , , , player] = await ethers.getSigners();
    const lines: string[] = [];

    const played = await playNight(hre, {
      player,
      addresses: {
        night: await night.getAddress(),
        ledger: await bank.ledger.getAddress(),
        faucet: await bank.faucet.getAddress(),
      },
      log: (line) => lines.push(line),
    });

    // A drip, an enter, three acts and the proof, each logged with its hash.
    expect(played.transactions.map((t) => t.step)).to.deep.equal([
      "faucet drip",
      "enter",
      "act, room 0",
      "act, room 1",
      "act, room 2",
      "proveNight",
    ]);
    for (const t of played.transactions) expect(lines.join("\n")).to.include(t.hash);

    const info = await night.nightInfo(played.id);
    expect([info.finished, info.proven, info.owed, info.funded]).to.deep.equal([true, true, BigInt(played.owed), true]);
    expect(played.replay.owed).to.equal(played.owed);
    // What the player decrypted is what the engine says they were shown.
    expect(played.rooms).to.deep.equal(engine.observe(played.revealed, played.revealed.moves));
    // The drip's chips, less the escrow, plus what the night paid.
    const drip = await bank.faucet.dripChips();
    expect(await ledgerBalance(bank.ledger, player.address)).to.equal(
      (drip - BigInt(engine.ESCROW) + BigInt(played.owed)) * 1_000_000n,
    );
  });

  it("resumes a night already in progress where it stopped", async function () {
    const bank = await deployBank();
    const night = await deployNight(bank);
    const [, , , , , , , , , , , , , , , player] = await ethers.getSigners();
    const addresses = {
      night: await night.getAddress(),
      ledger: await bank.ledger.getAddress(),
      faucet: await bank.faucet.getAddress(),
    };
    await bank.faucet.connect(player).drip();
    await night.connect(player).enter();
    const input = await fhevm.createEncryptedInput(addresses.night, player.address).addBool(false).add8(7).encrypt();
    await night.connect(player).act(input.handles[0], input.handles[1], input.inputProof);

    const played = await playNight(hre, { player, addresses, choices: ["pass", "stay", "pass"], log: () => {} });

    expect(played.transactions.map((t) => t.step)).to.deep.equal(["act, room 1", "act, room 2", "proveNight"]);
    expect(played.rooms.map((r) => r.choice)).to.deep.equal(["pass", "stay", "pass"]);
    expect(played.replay.rooms.map((r) => r.choice)).to.deep.equal(["pass", "stay", "pass"]);
    expect((await night.nightInfo(played.id)).proven).to.equal(true);
  });
});
