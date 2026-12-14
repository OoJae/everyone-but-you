/**
 * The public configuration, read once. Safe to import anywhere: nothing here is secret.
 *
 * Each variable is written out as a literal `process.env.NEXT_PUBLIC_…` access because that is the
 * only form Next.js replaces in the browser bundle.
 */
import {
  parseChainMode,
  parseOptionalAddress,
  parseUrl,
  parseUrlList,
  parseWei,
} from "./envParse.ts";

export type { ChainMode } from "./envParse.ts";

/** Public Sepolia endpoints, tried in this order. All three answered when this was written. */
export const DEFAULT_SEPOLIA_RPC_URLS = [
  "https://sepolia.gateway.tenderly.co",
  "https://sepolia.drpc.org",
  "https://1rpc.io/sepolia",
] as const;

export const DEFAULT_LOCAL_RPC_URL = "http://127.0.0.1:8545";

/** Sepolia test tokens: the confidential USDT mock (ERC-7984 wrapper) and the mintable USDT under it. */
const SEPOLIA_CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
const SEPOLIA_USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";

const chainMode = parseChainMode(process.env.NEXT_PUBLIC_CHAIN);

export const env = {
  /** Which network the app talks to: Sepolia, or a Hardhat node on this machine. */
  chainMode,
  sepoliaRpcUrls: parseUrlList(
    "NEXT_PUBLIC_SEPOLIA_RPC_URLS",
    process.env.NEXT_PUBLIC_SEPOLIA_RPC_URLS,
    DEFAULT_SEPOLIA_RPC_URLS,
  ),
  localRpcUrl: parseUrl(
    "NEXT_PUBLIC_LOCAL_RPC_URL",
    process.env.NEXT_PUBLIC_LOCAL_RPC_URL,
    DEFAULT_LOCAL_RPC_URL,
  ),
  /**
   * Contract addresses. Each one is optional: when unset, the address recorded for the current
   * chain by the contracts' export script (src/abi/*.ts) is used, and when there is none either,
   * the screens that need the contract say so.
   */
  smokeAddress: parseOptionalAddress(
    "NEXT_PUBLIC_SMOKE_ADDRESS",
    process.env.NEXT_PUBLIC_SMOKE_ADDRESS,
  ),
  nightAddress: parseOptionalAddress(
    "NEXT_PUBLIC_NIGHT_ADDRESS",
    process.env.NEXT_PUBLIC_NIGHT_ADDRESS,
  ),
  chipLedgerAddress: parseOptionalAddress(
    "NEXT_PUBLIC_CHIP_LEDGER_ADDRESS",
    process.env.NEXT_PUBLIC_CHIP_LEDGER_ADDRESS,
  ),
  faucetAddress: parseOptionalAddress(
    "NEXT_PUBLIC_FAUCET_ADDRESS",
    process.env.NEXT_PUBLIC_FAUCET_ADDRESS,
  ),
  duelAddress: parseOptionalAddress(
    "NEXT_PUBLIC_DUEL_ADDRESS",
    process.env.NEXT_PUBLIC_DUEL_ADDRESS,
  ),
  cusdtAddress: parseOptionalAddress(
    "NEXT_PUBLIC_CUSDT_ADDRESS",
    process.env.NEXT_PUBLIC_CUSDT_ADDRESS || (chainMode === "sepolia" ? SEPOLIA_CUSDT : ""),
  ),
  usdtAddress: parseOptionalAddress(
    "NEXT_PUBLIC_USDT_ADDRESS",
    process.env.NEXT_PUBLIC_USDT_ADDRESS || (chainMode === "sepolia" ? SEPOLIA_USDT : ""),
  ),
  /** Tip per gas offered to the block proposer. */
  priorityFeeWei: parseWei(
    "NEXT_PUBLIC_PRIORITY_FEE_WEI",
    process.env.NEXT_PUBLIC_PRIORITY_FEE_WEI,
    1_000_000n,
  ),
  /** The most the app will ever offer per gas. A transaction is refused rather than sent above it. */
  maxFeeCapWei: parseWei(
    "NEXT_PUBLIC_MAX_FEE_CAP_WEI",
    process.env.NEXT_PUBLIC_MAX_FEE_CAP_WEI,
    2_000_000_000n,
  ),
} as const;
