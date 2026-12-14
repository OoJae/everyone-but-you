import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { deployFees } from "../config/fees";
import { nightHouseChips } from "../config/night";

/**
 * Deploys the Night on the ChipLedger, registers it as a table and seeds its house bankroll through the
 * faucet. The deployer owns both the ledger and the faucet.
 *
 * Safe to run again: registration happens only if the Night is not a table yet, and the bankroll is seeded
 * only when the Night is newly deployed. Top it up later with `npx hardhat night:seed --network <network>`.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute, get, log, read } = hre.deployments;
  const fees = await deployFees(hre);
  const ledger = await get("ChipLedger");

  const night = await deploy("Night", {
    from: deployer,
    args: [ledger.address],
    log: true,
    ...fees,
  });

  if (!(await read("ChipLedger", "isTable", night.address))) {
    await execute("ChipLedger", { from: deployer, log: true, ...fees }, "registerTable", night.address);
  }

  if (night.newlyDeployed) {
    const chips = nightHouseChips();
    await execute("Faucet", { from: deployer, log: true, ...fees }, "seed", night.address, chips);
    log(`Seeded the Night's house bankroll with ${chips.toLocaleString("en-US")} chips`);
  } else {
    log("Night already deployed: its house bankroll was not seeded again");
  }
};

func.tags = ["Night"];
func.dependencies = ["ChipLedger", "Faucet"];

export default func;
