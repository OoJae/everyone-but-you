import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import * as dotenv from "dotenv";
import "hardhat-deploy";
import "hardhat-gas-reporter";
import type { HardhatUserConfig } from "hardhat/config";
import type { HttpNetworkAccountsUserConfig } from "hardhat/types";
import { resolve } from "path";
import "solidity-coverage";

import "./tasks/accounts";
import "./tasks/night";
import "./tasks/verify-deployments";

// The repository keeps one .env at its root, shared by the contracts and the app.
dotenv.config({ path: resolve(__dirname, "..", ".env"), quiet: true });

/** Well-known Hardhat test mnemonic. It only ever holds local test ether. */
const TEST_MNEMONIC = "test test test test test test test test test test test junk";
const PUBLIC_SEPOLIA_RPC_URL = "https://ethereum-sepolia-rpc.publicnode.com";

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Sepolia signs with DEPLOYER_PRIVATE_KEY when it holds a well-formed key and with the test mnemonic
 * otherwise, so that a missing or malformed key never breaks local commands.
 */
function sepoliaAccounts(): HttpNetworkAccountsUserConfig {
  const key = env("DEPLOYER_PRIVATE_KEY");
  if (key !== undefined && /^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
    return [key.startsWith("0x") ? key : `0x${key}`];
  }
  return { mnemonic: TEST_MNEMONIC, path: "m/44'/60'/0'/0/", count: 10 };
}

const ETHERSCAN_API_KEY = env("ETHERSCAN_API_KEY");

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  namedAccounts: {
    deployer: 0,
  },
  // `hardhat verify` tries every enabled service. Etherscan needs a key; Blockscout does not. Sourcify is
  // off because hardhat-verify 2.x still calls Sourcify's v1 API, which Sourcify has removed.
  etherscan: {
    apiKey: ETHERSCAN_API_KEY ?? "",
    enabled: ETHERSCAN_API_KEY !== undefined,
  },
  sourcify: {
    enabled: false,
  },
  blockscout: {
    enabled: true,
  },
  gasReporter: {
    enabled: env("REPORT_GAS") !== undefined,
    currency: "USD",
    offline: true,
    excludeContracts: [],
  },
  networks: {
    hardhat: {
      accounts: {
        mnemonic: TEST_MNEMONIC,
      },
      chainId: 31337,
    },
    // A Hardhat node (`npm run chain`). The FHEVM plugin requires port 8545; when IPv4 port 8545 is taken,
    // serve the node on the IPv6 loopback (`npm run chain -- --hostname ::1`) and set
    // LOCALHOST_RPC_URL=http://[::1]:8545.
    localhost: {
      url: env("LOCALHOST_RPC_URL") ?? "http://127.0.0.1:8545",
    },
    anvil: {
      accounts: {
        mnemonic: TEST_MNEMONIC,
        path: "m/44'/60'/0'/0/",
        count: 10,
      },
      chainId: 31337,
      url: "http://localhost:8545",
    },
    sepolia: {
      accounts: sepoliaAccounts(),
      chainId: 11155111,
      url: env("SEPOLIA_RPC_URL") ?? PUBLIC_SEPOLIA_RPC_URL,
    },
  },
  paths: {
    artifacts: "./artifacts",
    cache: "./cache",
    sources: "./contracts",
    tests: "./test",
  },
  solidity: {
    version: "0.8.27",
    settings: {
      metadata: {
        // Not including the metadata hash
        // https://github.com/paulrberg/hardhat-template/issues/31
        bytecodeHash: "none",
      },
      // Same optimizer settings as the official Sepolia tokens the contracts integrate with.
      optimizer: {
        enabled: true,
        runs: 800,
      },
      evmVersion: "cancun",
    },
  },
  typechain: {
    outDir: "types",
    target: "ethers-v6",
  },
};

export default config;
