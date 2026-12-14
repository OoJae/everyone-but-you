import type { HardhatRuntimeEnvironment } from "hardhat/types";

/** The two tokens the game stands on: a freely mintable ERC-20 and its ERC-7984 confidential wrapper. */
export type TokenAddresses = {
  /** USDT mock: plain ERC-20, 6 decimals, anyone may mint up to 1,000,000 tokens per call. */
  underlying: string;
  /** Confidential USDT mock: ERC-7984 wrapper of `underlying`, rate 1, 6 decimals. */
  wrapper: string;
};

/** Deployment names of the local stand-ins for the official tokens. */
export const LOCAL_TOKENS = {
  underlying: "USDTMock",
  wrapper: "ConfidentialUSDTMock",
} as const;

/** Official tokens per chain id. Source verified on https://eth-sepolia.blockscout.com. */
export const OFFICIAL_TOKENS: Readonly<Record<number, TokenAddresses>> = {
  11155111: {
    underlying: "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0",
    wrapper: "0x4E7B06D78965594eB5EF5414c357ca21E1554491",
  },
};

/** Chips one faucet drip gives. A night escrows 20, so one drip covers several nights. */
export const FAUCET_DRIP_CHIPS = 100;

/** Whether the network has no official tokens and gets the local mocks instead. */
export function usesMockTokens(chainId: number): boolean {
  return !(chainId in OFFICIAL_TOKENS);
}

/** The token addresses for the current network: official where they exist, the deployed mocks elsewhere. */
export async function getTokenAddresses(hre: HardhatRuntimeEnvironment): Promise<TokenAddresses> {
  const chainId = Number(await hre.getChainId());
  if (!usesMockTokens(chainId)) {
    return OFFICIAL_TOKENS[chainId];
  }
  return {
    underlying: (await hre.deployments.get(LOCAL_TOKENS.underlying)).address,
    wrapper: (await hre.deployments.get(LOCAL_TOKENS.wrapper)).address,
  };
}
