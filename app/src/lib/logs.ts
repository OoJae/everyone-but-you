/**
 * Event scans over block ranges that public endpoints accept.
 *
 * Measured on the default Sepolia endpoints (December 2026), the widest `eth_getLogs` range each
 * answers: publicnode 50,000 blocks (wider asks get JSON-RPC error -32701 "exceed maximum block
 * range: 50000"), Tenderly's gateway 50,000, drpc's free tier 100 and 1rpc 50. The failover transport
 * (chain.ts) tries them in env.ts's order and moves to the next endpoint on any error that is not a
 * revert or a refusal by the user, a range refusal included. So a chunk of `LOG_CHUNK` blocks is
 * answered by publicnode, and when publicnode is down or rate-limiting it passes drpc and 1rpc (which
 * refuse it) to Tenderly. Only when both publicnode and Tenderly fail does a chunk fail, and then the
 * whole pass is retried with backoff. Keep `LOG_CHUNK` at or under 50,000.
 * Queries always filter by address and topics, so each answer is a handful of logs.
 */
import { toHex, type Address, type Hex } from "viem";
import { publicClient } from "./chain.ts";
import { withRetry } from "./retry.ts";

/** The fields of a JSON-RPC log that callers read. */
export interface RawLog {
  readonly address: Address;
  readonly transactionHash: Hex | null;
  readonly blockNumber: Hex | null;
  readonly data: Hex;
  readonly topics: readonly Hex[];
}

/** The widest `eth_getLogs` range publicnode and Tenderly accept, the two endpoints that serve log scans. */
export const LOG_RANGE_LIMIT = 50_000n;

export const LOG_CHUNK = 10_000n;

export interface ScanRequest {
  readonly address: Address;
  /** Topic filters by position; null matches anything. */
  readonly topics: readonly (Hex | readonly Hex[] | null)[];
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  /** Scan newest first, for "find the most recent" questions. Oldest first by default. */
  readonly newestFirst?: boolean;
  /** Stop after this many chunks. */
  readonly maxChunks?: number;
  /** Called with each chunk's logs; return true to stop scanning. */
  readonly onLogs: (logs: readonly RawLog[]) => boolean | void;
}

/**
 * Runs `eth_getLogs` chunk by chunk over the range.
 * @returns True when the whole range (or everything up to the stop) was scanned, false when the
 * chunk budget ran out first.
 * @throws When the endpoints refuse a chunk after retries.
 */
export async function scanLogs(request: ScanRequest): Promise<boolean> {
  const { address, topics, fromBlock, toBlock, onLogs } = request;
  const maxChunks = request.maxChunks ?? Number.POSITIVE_INFINITY;
  if (toBlock < fromBlock) return true;

  let chunks = 0;
  let low = fromBlock;
  let high = toBlock;
  while (low <= high) {
    if (chunks >= maxChunks) return false;
    const from = request.newestFirst ? (high - LOG_CHUNK + 1n > low ? high - LOG_CHUNK + 1n : low) : low;
    const to = request.newestFirst ? high : (low + LOG_CHUNK - 1n < high ? low + LOG_CHUNK - 1n : high);
    const logs = (await withRetry(() =>
      publicClient.request({
        method: "eth_getLogs",
        params: [{ address, topics: topics as (Hex | Hex[] | null)[], fromBlock: toHex(from), toBlock: toHex(to) }],
      }),
    )) as readonly RawLog[];
    chunks += 1;
    if (onLogs(logs) === true) return true;
    if (request.newestFirst) high = from - 1n;
    else low = to + 1n;
  }
  return true;
}
