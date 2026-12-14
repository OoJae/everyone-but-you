/**
 * The stats page's `StatsSources` on the configured network: the Night's reads from night/onchain.ts,
 * one event search for the proof transactions, and the key network's public decryption through the
 * same FHE backend the verify page uses. Browser only; nothing here signs anything.
 */
import { pad, toHex, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { decryptPublic, DecryptRefusedError, publicReader } from "../fhe/index.ts";
import { scanLogs } from "../logs.ts";
import { nightContract, readHandlesToOpen, readNightCount, readNightFacts } from "../night/onchain.ts";
import { isTransientError, withRetry, type RetryOptions } from "../retry.ts";
import type { StatsSources } from "./load.ts";
import { cleartextsFromProveInput, collectProvenTxs, NIGHT_PROVEN_TOPIC, ProveInputError, searchStartBlock } from "./proof.ts";

/**
 * The event search stops once every proven night's transaction is found, or after this many chunks
 * of `LOG_CHUNK` blocks (about 80 days of Sepolia blocks), whichever comes first.
 */
const PROOF_SEARCH_CHUNKS = 60;

/**
 * Patience with the key network for one night. Shorter than the verify page's, which waits for a
 * night that has only just finished; a night on this page finished earlier, so a refusal that
 * persists is real and the next night should not wait behind it.
 */
const DECRYPT_RETRY: RetryOptions = {
  attempts: 3,
  baseDelayMs: 2_000,
  maxDelayMs: 6_000,
  isTransient: (error) => isTransientError(error) || (error instanceof DecryptRefusedError && error.kind === "public"),
};

export function chainSources(): StatsSources {
  return {
    nightCount: readNightCount,
    nightFacts: readNightFacts,
    provenTxs: findProvenTxs,
    provenCleartexts,
    publicCleartexts,
  };
}

async function findProvenTxs(ids: readonly bigint[]): Promise<ReadonlyMap<bigint, Hex>> {
  const night = nightContract().address;
  const wanted = new Set(ids);
  const found = new Map<bigint, Hex>();
  const latest = await withRetry(() => publicClient.getBlockNumber());
  // A single id narrows the query further; several ids are matched by topic0 alone.
  const only = ids.length === 1 ? ids[0] : undefined;
  await scanLogs({
    address: night,
    topics: only === undefined ? [NIGHT_PROVEN_TOPIC] : [NIGHT_PROVEN_TOPIC, pad(toHex(only), { size: 32 })],
    fromBlock: searchStartBlock(night),
    toBlock: latest,
    newestFirst: true,
    maxChunks: PROOF_SEARCH_CHUNKS,
    onLogs: (logs) => {
      collectProvenTxs(found, logs);
      return [...wanted].every((id) => found.has(id));
    },
  });
  return found;
}

async function provenCleartexts(txHash: Hex, id: bigint): Promise<Hex> {
  const tx = await withRetry(() => publicClient.getTransaction({ hash: txHash }));
  if (tx.to?.toLowerCase() !== nightContract().address.toLowerCase()) {
    throw new ProveInputError("The proof was sent through another contract, so its input is not a proveNight call.");
  }
  return cleartextsFromProveInput(tx.input, id);
}

async function publicCleartexts(id: bigint): Promise<Hex> {
  const handles = await readHandlesToOpen(id);
  const decryption = await withRetry(() => decryptPublic(publicReader(), handles), DECRYPT_RETRY);
  return decryption.abiEncodedCleartexts;
}
