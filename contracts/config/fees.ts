import type { HardhatRuntimeEnvironment } from "hardhat/types";

const GWEI = 1_000_000_000n;

/** Explicit EIP-1559 fees for a transaction. */
export type Fees = {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
};

function gweiFromEnv(name: string): bigint | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;

  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number of gwei, got "${raw}"`);
  }
  return BigInt(Math.round(value * Number(GWEI)));
}

/**
 * Low explicit fees for a live network: a small tip on top of twice the current base fee, which survives
 * six consecutive full blocks. Sepolia's base fee sits far below 1 gwei, so wallets' default suggestions
 * overpay by orders of magnitude.
 *
 * Override with SEPOLIA_PRIORITY_FEE_GWEI (default 0.05) and SEPOLIA_MAX_FEE_GWEI (default 2 x base + tip).
 */
export async function lowFees(hre: HardhatRuntimeEnvironment): Promise<Fees> {
  const block = await hre.ethers.provider.getBlock("latest");
  const baseFee = block?.baseFeePerGas ?? 0n;

  const maxPriorityFeePerGas = gweiFromEnv("SEPOLIA_PRIORITY_FEE_GWEI") ?? GWEI / 20n;
  const maxFeePerGas = gweiFromEnv("SEPOLIA_MAX_FEE_GWEI") ?? 2n * baseFee + maxPriorityFeePerGas;
  if (maxFeePerGas < maxPriorityFeePerGas) {
    throw new Error("SEPOLIA_MAX_FEE_GWEI must not be below the priority fee");
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/**
 * Fee overrides for a deployment or a transaction: explicit low fees on live networks, the defaults on local
 * ones. Decimal strings, which both hardhat-deploy (ethers 5) and ethers 6 accept.
 */
export async function deployFees(
  hre: HardhatRuntimeEnvironment,
): Promise<{ maxFeePerGas?: string; maxPriorityFeePerGas?: string }> {
  if (!hre.network.live) return {};
  const fees = await lowFees(hre);
  return { maxFeePerGas: fees.maxFeePerGas.toString(), maxPriorityFeePerGas: fees.maxPriorityFeePerGas.toString() };
}
