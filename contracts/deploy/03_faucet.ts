import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { deployFees } from "../config/fees";
import { FAUCET_DRIP_CHIPS, getTokenAddresses } from "../config/tokens";

/** Deploys the Faucet for the network's tokens and the ChipLedger, owned by the deployer. */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, get } = hre.deployments;
  const { underlying, wrapper } = await getTokenAddresses(hre);
  const ledger = await get("ChipLedger");

  await deploy("Faucet", {
    from: deployer,
    args: [underlying, wrapper, ledger.address, FAUCET_DRIP_CHIPS, deployer],
    log: true,
    ...(await deployFees(hre)),
  });
};

func.tags = ["Faucet"];
func.dependencies = ["Tokens", "ChipLedger"];

export default func;
