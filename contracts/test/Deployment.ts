import { expect } from "chai";
import hre, { deployments, ethers, fhevm, getNamedAccounts } from "hardhat";

import { nightHouseChips } from "../config/night";
import { FAUCET_DRIP_CHIPS, LOCAL_TOKENS } from "../config/tokens";
import deployDuel from "../deploy/05_duel";
import type { ChipLedger, Duel, Faucet, Night, Smoke } from "../types";
import { chips, decryptAs, ledgerBalance } from "./helpers/bank";

/** Runs the hardhat-deploy scripts once, as `npx hardhat deploy` would, and checks what they built. */
describe("Deployment scripts", function () {
  let deployer: string;
  let smoke: Smoke;
  let ledger: ChipLedger;
  let faucet: Faucet;
  let night: Night;
  let duel: Duel;

  before(async function () {
    if (!fhevm.isMock) this.skip();

    // Called once for the whole run: a second call would restore a chain snapshot, which the FHEVM mock
    // does not support.
    await deployments.fixture();
    ({ deployer } = await getNamedAccounts());
    smoke = await ethers.getContractAt("Smoke", (await deployments.get("Smoke")).address);
    ledger = await ethers.getContractAt("ChipLedger", (await deployments.get("ChipLedger")).address);
    faucet = await ethers.getContractAt("Faucet", (await deployments.get("Faucet")).address);
    night = await ethers.getContractAt("Night", (await deployments.get("Night")).address);
    duel = await ethers.getContractAt("Duel", (await deployments.get("Duel")).address);
  });

  it("deploys the token mocks on a local network", async function () {
    const underlying = await deployments.get(LOCAL_TOKENS.underlying);
    const wrapper = await deployments.get(LOCAL_TOKENS.wrapper);
    const token = await ethers.getContractAt(LOCAL_TOKENS.wrapper, wrapper.address);

    expect(await token.underlying()).to.equal(underlying.address);
  });

  it("wires the ledger to the confidential token and the deployer", async function () {
    expect(await ledger.token()).to.equal((await deployments.get(LOCAL_TOKENS.wrapper)).address);
    expect(await ledger.owner()).to.equal(deployer);
  });

  it("wires the faucet to the tokens, the ledger and the deployer", async function () {
    expect(await faucet.underlying()).to.equal((await deployments.get(LOCAL_TOKENS.underlying)).address);
    expect(await faucet.token()).to.equal((await deployments.get(LOCAL_TOKENS.wrapper)).address);
    expect(await faucet.ledger()).to.equal(await ledger.getAddress());
    expect(await faucet.dripChips()).to.equal(BigInt(FAUCET_DRIP_CHIPS));
    expect(await faucet.owner()).to.equal(deployer);
  });

  it("deploys the Night on the ledger, registers it as a table and seeds its house bankroll", async function () {
    expect(await night.ledger()).to.equal(await ledger.getAddress());
    expect(await ledger.isTable(night)).to.equal(true);
    expect(await ledgerBalance(ledger, night)).to.equal(chips(nightHouseChips()));
    expect(await night.nightCount()).to.equal(0n);
  });

  it("deploys the Duel on the ledger and registers it as a table, with no bankroll", async function () {
    expect(await duel.ledger()).to.equal(await ledger.getAddress());
    expect(await ledger.isTable(duel)).to.equal(true);
    expect(await ledgerBalance(ledger, duel)).to.equal(0n);
    expect(await duel.tableCount()).to.equal(0n);
  });

  it("leaves the Duel as it is when its deploy script runs again", async function () {
    const before = (await deployments.get("Duel")).address;

    await deployDuel(hre);

    expect((await deployments.get("Duel")).address).to.equal(before);
    expect(await ledger.isTable(before)).to.equal(true);
  });

  it("produces contracts initialized for encrypted computation", async function () {
    await fhevm.assertCoprocessorInitialized(smoke, "Smoke");
    await fhevm.assertCoprocessorInitialized(ledger, "ChipLedger");
    await fhevm.assertCoprocessorInitialized(night, "Night");
    await fhevm.assertCoprocessorInitialized(duel, "Duel");
  });

  it("produces a faucet that drips into the ledger", async function () {
    const [, player] = await ethers.getSigners();

    await faucet.connect(player).drip();

    const balance = await ledger.balanceOf(player.address);
    expect(await decryptAs(balance, ledger, player)).to.equal(chips(FAUCET_DRIP_CHIPS));
  });
});
