/**
 * Reading a proven night's opened values back out of the chain: the `NightProven` events say which
 * transaction proved each night, and that transaction's input carries the `cleartexts` the contract
 * checked against the key network's signatures. Pure: decoding only, no network.
 */
import { decodeEventLog, decodeFunctionData, encodeEventTopics, type Hex } from "viem";
import { nightAbi } from "../../abi/night.ts";
import type { RawLog } from "../logs.ts";

/** topic0 of `NightProven(uint256 indexed id, address indexed player, uint8 owed, bool funded)`. */
export const NIGHT_PROVEN_TOPIC: Hex = encodeEventTopics({ abi: nightAbi, eventName: "NightProven" })[0];

/** A transaction input that is not a `proveNight` call for the night asked about. */
export class ProveInputError extends Error {
  readonly code = "PROVE_INPUT";

  constructor(message: string) {
    super(message);
    this.name = "ProveInputError";
  }
}

/**
 * The `cleartexts` argument of a direct `proveNight(id, cleartexts, proof)` call.
 * @throws {ProveInputError} when `input` is another call (for instance a proof sent through another
 * contract) or proves a different night.
 */
export function cleartextsFromProveInput(input: Hex, id: bigint): Hex {
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: nightAbi, data: input });
  } catch {
    throw new ProveInputError("The proof transaction is not a direct proveNight call.");
  }
  if (decoded.functionName !== "proveNight") {
    throw new ProveInputError(`The proof transaction calls ${decoded.functionName}, not proveNight.`);
  }
  const [nightId, cleartexts] = decoded.args;
  if (nightId !== id) throw new ProveInputError(`The proof transaction proves night ${nightId}, not night ${id}.`);
  return cleartexts;
}

/**
 * Records, for each `NightProven` log among `logs`, the transaction that proved the night. Logs that
 * are not `NightProven` events, or that have no transaction yet, are skipped. A night is proven once,
 * so a later log never replaces an earlier one.
 */
export function collectProvenTxs(found: Map<bigint, Hex>, logs: readonly RawLog[]): void {
  for (const log of logs) {
    const [signature, ...rest] = log.topics;
    if (signature === undefined || signature.toLowerCase() !== NIGHT_PROVEN_TOPIC.toLowerCase()) continue;
    if (log.transactionHash === null) continue;
    let decoded;
    try {
      decoded = decodeEventLog({ abi: nightAbi, data: log.data, topics: [signature, ...rest] });
    } catch {
      continue;
    }
    if (decoded.eventName !== "NightProven") continue;
    if (!found.has(decoded.args.id)) found.set(decoded.args.id, log.transactionHash);
  }
}

/**
 * The block each known Night deployment was created in, so the event search starts there instead of
 * at block 0. Keyed by lowercase address. Sepolia's comes from contracts/deployments/sepolia/Night.json.
 */
const DEPLOY_BLOCKS: Readonly<Record<string, bigint>> = {
  "0x63dcd03dc6ac54889f0a8e64d81220f8eaaac50a": 12_335_682n,
};

/** Where to start searching a Night deployment's events: its creation block when known, else 0. */
export function searchStartBlock(night: string): bigint {
  return DEPLOY_BLOCKS[night.toLowerCase()] ?? 0n;
}
