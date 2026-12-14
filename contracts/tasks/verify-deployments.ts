import { task } from "hardhat/config";

/**
 * Verifies every contract hardhat-deploy has recorded for the selected network, with the constructor
 * arguments stored in its deployment file. Runs each enabled service (Etherscan when ETHERSCAN_API_KEY is
 * set, Blockscout always) and keeps going when one contract fails. Blockscout rate-limits bursts: if a
 * contract fails with status 429, run `npx hardhat verify --network <network> <address> <args...>` for it.
 */
task("verify-deployments", "Verifies all recorded deployments of the selected network").setAction(
  async (_taskArgs, hre) => {
    const deployments = await hre.deployments.all();
    const names = Object.keys(deployments).sort();
    if (names.length === 0) {
      console.log(`No deployments recorded for network ${hre.network.name}.`);
      return;
    }

    const failed: string[] = [];
    for (const name of names) {
      const { address, args } = deployments[name];
      console.log(`\nVerifying ${name} at ${address}`);
      try {
        await hre.run("verify:verify", { address, constructorArguments: args ?? [] });
      } catch (error) {
        failed.push(name);
        console.error(`Verification of ${name} failed: ${(error as Error).message}`);
      }
    }

    if (failed.length > 0) {
      throw new Error(`Verification failed for: ${failed.join(", ")}`);
    }
  },
);
