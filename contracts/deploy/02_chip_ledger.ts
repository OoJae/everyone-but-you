import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { deployFees } from "../config/fees";
import { getTokenAddresses } from "../config/tokens";

/** Deploys the ChipLedger over the network's confidential token, owned by the deployer. */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;
  const { wrapper } = await getTokenAddresses(hre);

  await deploy("ChipLedger", {
    from: deployer,
    args: [wrapper, deployer],
    log: true,
    ...(await deployFees(hre)),
  });
};

func.tags = ["ChipLedger"];
func.dependencies = ["Tokens"];

export default func;
