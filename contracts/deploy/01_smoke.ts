import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { deployFees } from "../config/fees";

/** Deploys Smoke, the standalone proof that a wearer cannot decrypt the number a reader can. */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  await deploy("Smoke", { from: deployer, log: true, ...(await deployFees(hre)) });
};

func.tags = ["Smoke"];

export default func;
