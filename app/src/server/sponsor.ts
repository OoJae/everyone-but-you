/**
 * The gas sponsor: sends a small fixed amount of ETH to a guest whose balance is too low to play.
 * Server only. The sponsor key is read from the environment and never leaves this module.
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { mnemonicToAccount, privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { isLocal, publicClient } from "../lib/chain.ts";
import { parseOptionalPrivateKey, parsePositiveInt, parseWei } from "../lib/envParse.ts";
import { maxTxCost } from "../lib/feeMath.ts";
import { currentFees, signAndBroadcast } from "../lib/tx.ts";
import { createFundLedger, type FundLedger, type LimitCode } from "./fundLimits.ts";

/**
 * Gas for a transfer when the node cannot estimate it. A plain transfer to an existing account costs
 * 21,000, but Sepolia charges for creating an account: a first transfer to a fresh guest key measured
 * 207,391 gas (December 14, 2026). Every guest is a fresh key, so a fixed 21,000 always fails.
 */
const FALLBACK_TRANSFER_GAS = 300_000n;

/** Headroom on the node's estimate, in percent. */
const TRANSFER_GAS_MARGIN = 20n;

async function transferGas(from: Address, to: Address, value: bigint): Promise<bigint> {
  try {
    const estimate = await publicClient.estimateGas({ account: from, to, value });
    return (estimate * (100n + TRANSFER_GAS_MARGIN)) / 100n;
  } catch {
    return FALLBACK_TRANSFER_GAS;
  }
}

/** After this long without a send, the chain's view of the sponsor's nonce is trusted again. */
const NONCE_MEMORY_MS = 60_000;

/**
 * The well-known Hardhat test mnemonic, the same one contracts/hardhat.config.ts uses. Public by
 * design and worthless: its first account only ever holds ether on a local node, which is the only
 * place it sponsors anything.
 */
const HARDHAT_TEST_MNEMONIC = "test test test test test test test test test test test junk";

export type FundErrorCode =
  | "INVALID_REQUEST"
  | "INVALID_ADDRESS"
  | "CROSS_ORIGIN"
  | "SPONSOR_NOT_CONFIGURED"
  | "SPONSOR_EMPTY"
  | "ALREADY_IN_PROGRESS"
  | "NETWORK_ERROR"
  | LimitCode;

const STATUS: Readonly<Record<FundErrorCode, number>> = {
  INVALID_REQUEST: 400,
  INVALID_ADDRESS: 400,
  CROSS_ORIGIN: 403,
  ALREADY_IN_PROGRESS: 409,
  ADDRESS_LIMIT: 429,
  IP_LIMIT: 429,
  DAILY_LIMIT: 429,
  NETWORK_ERROR: 502,
  SPONSOR_NOT_CONFIGURED: 503,
  SPONSOR_EMPTY: 503,
};

/** A refusal with a stable code for programs and a sentence for people. */
export class FundError extends Error {
  readonly code: FundErrorCode;
  readonly status: number;

  constructor(code: FundErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FundError";
    this.code = code;
    this.status = STATUS[code];
  }
}

export type FundOutcome =
  | { readonly funded: true; readonly txHash: Hex; readonly amountWei: string }
  | { readonly funded: false; readonly reason: "BALANCE_SUFFICIENT"; readonly balanceWei: string };

interface SponsorConfig {
  readonly account: LocalAccount | undefined;
  readonly amountWei: bigint;
  readonly thresholdWei: bigint;
  readonly trustedProxies: number;
  readonly ledger: FundLedger;
}

let config: SponsorConfig | undefined;

/** Read on first use, not at import, so a build without the secrets still succeeds. */
function sponsorConfig(): SponsorConfig {
  if (config !== undefined) return config;

  const key = parseOptionalPrivateKey("SPONSOR_PRIVATE_KEY", process.env.SPONSOR_PRIVATE_KEY);
  const account =
    key !== undefined
      ? privateKeyToAccount(key)
      : isLocal
        ? mnemonicToAccount(HARDHAT_TEST_MNEMONIC)
        : undefined;

  config = {
    account,
    amountWei: parseWei("FUND_AMOUNT_WEI", process.env.FUND_AMOUNT_WEI, 5_000_000_000_000_000n),
    thresholdWei: parseWei("FUND_THRESHOLD_WEI", process.env.FUND_THRESHOLD_WEI, 2_000_000_000_000_000n),
    trustedProxies: parsePositiveInt("FUND_TRUSTED_PROXIES", process.env.FUND_TRUSTED_PROXIES, 1),
    ledger: createFundLedger({
      perAddressPerDay: parsePositiveInt(
        "FUND_MAX_PER_ADDRESS_PER_DAY",
        process.env.FUND_MAX_PER_ADDRESS_PER_DAY,
        2,
      ),
      perIpPerDay: parsePositiveInt("FUND_MAX_PER_IP_PER_DAY", process.env.FUND_MAX_PER_IP_PER_DAY, 5),
      perDay: parsePositiveInt("FUND_MAX_PER_DAY", process.env.FUND_MAX_PER_DAY, 100),
    }),
  };
  return config;
}

/** How many proxies to trust when reading the caller's address from `X-Forwarded-For`. */
export function trustedProxies(): number {
  return sponsorConfig().trustedProxies;
}

const LIMIT_MESSAGES: Readonly<Record<LimitCode, string>> = {
  ADDRESS_LIMIT: "This account has already been sponsored as often as one account may be today.",
  IP_LIMIT: "This network address has reached today's sponsorship limit.",
  DAILY_LIMIT: "The sponsor has given out everything it gives in one day. Try again tomorrow.",
};

const inFlight = new Set<Address>();
let sendQueue: Promise<unknown> = Promise.resolve();
let lastNonce: { value: number; at: number } | undefined;

/** Runs sponsor sends one at a time: they all spend from one account and must not share a nonce. */
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = sendQueue.then(task);
  sendQueue = result.catch(() => undefined);
  return result;
}

async function transfer(sponsor: LocalAccount, to: Address, amountWei: bigint): Promise<Hex> {
  const [fees, balance, pendingNonce, gas] = await Promise.all([
    currentFees(),
    publicClient.getBalance({ address: sponsor.address }),
    publicClient.getTransactionCount({ address: sponsor.address, blockTag: "pending" }),
    transferGas(sponsor.address, to, amountWei),
  ]);

  if (balance < maxTxCost(gas, fees, amountWei)) {
    throw new FundError("SPONSOR_EMPTY", "The sponsor account is out of ETH. Play resumes once it is topped up.");
  }

  // A send from a moment ago may not show in this endpoint's pending count yet.
  const remembered =
    lastNonce !== undefined && Date.now() - lastNonce.at < NONCE_MEMORY_MS ? lastNonce.value + 1 : 0;
  const nonce = Math.max(pendingNonce, remembered);

  const hash = await signAndBroadcast(sponsor, { to, value: amountWei, gas, nonce, fees });
  lastNonce = { value: nonce, at: Date.now() };
  return hash;
}

/**
 * Sponsors one guest, if it needs it and the limits allow it. Returns as soon as the transfer is
 * broadcast: the caller watches the guest's balance for its arrival.
 *
 * @param rawAddress The guest address as the caller sent it.
 * @param ip The caller's network address, for the per-address limit.
 * @throws {FundError} for every refusal.
 */
export async function fundGuest(rawAddress: unknown, ip: string): Promise<FundOutcome> {
  if (typeof rawAddress !== "string" || !isAddress(rawAddress, { strict: false })) {
    throw new FundError("INVALID_ADDRESS", "Send the guest address as a 20-byte hex string.");
  }
  const address = getAddress(rawAddress);
  const { account, amountWei, thresholdWei, ledger } = sponsorConfig();

  if (account === undefined) {
    throw new FundError("SPONSOR_NOT_CONFIGURED", "The server has no sponsor key (SPONSOR_PRIVATE_KEY).");
  }
  if (inFlight.has(address)) {
    throw new FundError("ALREADY_IN_PROGRESS", "A sponsorship for this account is already on its way.");
  }

  inFlight.add(address);
  try {
    const balance = await publicClient.getBalance({ address });
    if (balance >= thresholdWei) {
      return { funded: false, reason: "BALANCE_SUFFICIENT", balanceWei: balance.toString() };
    }

    const reservation = ledger.reserve(address, ip);
    if (!reservation.ok) throw new FundError(reservation.code, LIMIT_MESSAGES[reservation.code]);

    try {
      const txHash = await inTurn(() => transfer(account, address, amountWei));
      return { funded: true, txHash, amountWei: amountWei.toString() };
    } catch (error) {
      // No endpoint accepted the transfer, so the attempt does not count against anyone.
      reservation.release();
      throw error;
    }
  } catch (error) {
    if (error instanceof FundError) throw error;
    throw new FundError("NETWORK_ERROR", "The sponsor could not reach the network. Try again shortly.", {
      cause: error,
    });
  } finally {
    inFlight.delete(address);
  }
}
