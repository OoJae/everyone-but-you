import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { deployFees } from "../config/fees";

/**
 * Deploys the Duel on the ChipLedger and registers it as a table. The deployer owns the ledger.
 *
 * The Duel needs no house bankroll: a two-seat table pays out exactly what its two seats escrowed, and party
 * tables move no chips. Safe to run again: the Duel is deployed once, and registered only if it is not a table
 * yet.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute, get, read } = hre.deployments;
  const fees = await deployFees(hre);
  const ledger = await get("ChipLedger");

  const duel = await deploy("Duel", {
    from: deployer,
    args: [ledger.address],
    log: true,
    ...fees,
  });

  if (!(await read("ChipLedger", "isTable", duel.address))) {
    await execute("ChipLedger", { from: deployer, log: true, ...fees }, "registerTable", duel.address);
  }
};

func.tags = ["Duel"];
func.dependencies = ["ChipLedger"];

export default func;
