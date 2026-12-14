/**
 * Reading a proven table's opened values back out of the chain: the `DuelProven` event says which
 * transaction proved the table, and that transaction's input carries the `cleartexts` the contract
 * checked against the key network's signatures. The Duel's counterpart of stats/proof.ts. Pure:
 * decoding only, no network.
 */
import { decodeEventLog, decodeFunctionData, encodeEventTopics, type Hex } from "viem";
import { duelAbi } from "../../abi/duel.ts";
import type { RawLog } from "../logs.ts";
import { ProveInputError } from "../stats/proof.ts";

/** topic0 of `DuelProven(uint256 indexed id, uint8[] owed, bool allFunded)`. */
export const DUEL_PROVEN_TOPIC: Hex = encodeEventTopics({ abi: duelAbi, eventName: "DuelProven" })[0];

/**
 * The `cleartexts` argument of a direct `proveDuel(id, cleartexts, proof)` call.
 * @throws {ProveInputError} when `input` is another call (for instance a proof sent through another
 * contract) or proves a different table.
 */
export function cleartextsFromProveDuelInput(input: Hex, id: bigint): Hex {
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: duelAbi, data: input });
  } catch {
    throw new ProveInputError("The proof transaction is not a direct proveDuel call.");
  }
  if (decoded.functionName !== "proveDuel") {
    throw new ProveInputError(`The proof transaction calls ${decoded.functionName}, not proveDuel.`);
  }
  const [tableId, cleartexts] = decoded.args;
  if (tableId !== id) throw new ProveInputError(`The proof transaction proves table ${tableId}, not table ${id}.`);
  return cleartexts;
}

/**
 * The transaction that proved table `id`, from the first `DuelProven` log for it among `logs`, or null.
 * Other events, other tables and logs with no transaction yet are skipped.
 */
export function provenTxOf(logs: readonly RawLog[], id: bigint): Hex | null {
  for (const log of logs) {
    const [signature, ...rest] = log.topics;
    if (signature === undefined || signature.toLowerCase() !== DUEL_PROVEN_TOPIC.toLowerCase()) continue;
    if (log.transactionHash === null) continue;
    let decoded;
    try {
      decoded = decodeEventLog({ abi: duelAbi, data: log.data, topics: [signature, ...rest] });
    } catch {
      continue;
    }
    if (decoded.eventName === "DuelProven" && decoded.args.id === id) return log.transactionHash;
  }
  return null;
}

/**
 * The block each known Duel deployment was created in, so an event search can stop there instead of at
 * block 0. Keyed by lowercase address. Sepolia's comes from contracts/deployments/sepolia/Duel.json.
 */
const DEPLOY_BLOCKS: Readonly<Record<string, bigint>> = {
  "0x45f6e85d69184de355ab870a9d8d9ad9ea1f3fcb": 12_336_397n,
};

/** Where to start searching a Duel deployment's events: its creation block when known, else 0. */
export function duelSearchStartBlock(duel: string): bigint {
  return DEPLOY_BLOCKS[duel.toLowerCase()] ?? 0n;
}
