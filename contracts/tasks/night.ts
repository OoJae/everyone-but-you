import { task } from "hardhat/config";

import { deployFees } from "../config/fees";
import { NIGHT_HOUSE_CHIPS_DEFAULT } from "../config/night";

/**
 * Tops up the house bankroll of the deployed Night through the faucet. Only the faucet's owner (the
 * deployer) may seed, and one call gives at most 1,000,000 chips.
 *
 *   npx hardhat night:seed --network sepolia [--chips 250000]
 */
task("night:seed", "Adds chips to the deployed Night's house bankroll through the faucet")
  .addOptionalParam("chips", "Chips to add, 1 to 1,000,000", String(NIGHT_HOUSE_CHIPS_DEFAULT))
  .setAction(async ({ chips }: { chips: string }, hre) => {
    const amount = Number(chips);
    if (!Number.isInteger(amount) || amount < 1 || amount > NIGHT_HOUSE_CHIPS_DEFAULT) {
      throw new Error(`--chips must be a whole number from 1 to ${NIGHT_HOUSE_CHIPS_DEFAULT}, got "${chips}"`);
    }

    const { deployer } = await hre.getNamedAccounts();
    const night = await hre.deployments.get("Night");
    const faucet = await hre.ethers.getContractAt(
      "Faucet",
      (await hre.deployments.get("Faucet")).address,
      await hre.ethers.getSigner(deployer),
    );

    const tx = await faucet.seed(night.address, amount, await deployFees(hre));
    console.log(`Seeding the Night at ${night.address} with ${amount.toLocaleString("en-US")} chips: ${tx.hash}`);
    const receipt = await tx.wait();
    console.log(`Mined in block ${receipt?.blockNumber}, ${receipt?.gasUsed.toLocaleString("en-US")} gas`);
  });
