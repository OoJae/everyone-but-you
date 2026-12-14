import type { DeployFunction } from "hardhat-deploy/types";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { LOCAL_TOKENS, usesMockTokens } from "../config/tokens";

/**
 * Local networks only: deploys the stand-ins for the official USDT mock and its confidential wrapper.
 * Networks with official tokens (Sepolia) skip this script and use the addresses in config/tokens.ts.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const underlying = await deploy(LOCAL_TOKENS.underlying, { from: deployer, log: true });
  await deploy(LOCAL_TOKENS.wrapper, { from: deployer, args: [underlying.address], log: true });
};

func.tags = ["Tokens"];
func.skip = async (hre: HardhatRuntimeEnvironment) => !usesMockTokens(Number(await hre.getChainId()));

export default func;
