/**
 * Reads of the Night contract shared by the chain driver, the verify page and the break-it panel:
 * a night's public facts, its handles, its opened values with their proof, and its transactions.
 * Nothing here signs anything.
 */
import { decodeEventLog, pad, toHex, type Address, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { deployed, NIGHT_GAS } from "../contracts.ts";
import { decryptPublic, DecryptRefusedError, publicReader, type PublicDecryption } from "../fhe/index.ts";
import { kmsVerifierAbi } from "../fhe/protocol.ts";
import type { Guest } from "../guest.ts";
import { sendTx, type TxResult } from "../tx.ts";
import { scanLogs, type RawLog } from "../logs.ts";
import { isTransientError, withRetry, type RetryOptions } from "../retry.ts";
import { decodeOpened, decodeWords, OPENED_COUNT, type DecodedNight } from "./opened.ts";

/** The public facts of a night, as `nightInfo` returns them, with plain numbers. */
export interface NightFacts {
  readonly id: bigint;
  readonly player: Address;
  readonly dealt: number;
  readonly acted: number;
  /** Seconds since the epoch. */
  readonly lastActionAt: number;
  readonly finished: boolean;
  readonly expired: boolean;
  readonly proven: boolean;
  /** Meaningful only when `proven`. */
  readonly owed: number;
  /** Meaningful only when `proven`. */
  readonly funded: boolean;
}

/** The handles of one room the player may decrypt. `result` is zero until the player acted. */
export interface RoomHandles {
  readonly ghostA: Hex;
  readonly ghostB: Hex;
  readonly boltA: Hex;
  readonly boltB: Hex;
  readonly result: Hex;
}

export const ZERO_HANDLE: Hex = `0x${"0".repeat(64)}`;

export function nightContract() {
  return deployed("night");
}

export async function readNightFacts(id: bigint): Promise<NightFacts> {
  const night = nightContract();
  const info = await withRetry(() =>
    publicClient.readContract({ ...night, functionName: "nightInfo", args: [id] }),
  );
  return {
    id,
    player: info.player,
    dealt: info.dealt,
    acted: info.acted,
    lastActionAt: info.lastActionAt,
    finished: info.finished,
    expired: info.expired,
    proven: info.proven,
    owed: info.owed,
    funded: info.funded,
  };
}

export async function readRoomHandles(id: bigint, room: number): Promise<RoomHandles> {
  const night = nightContract();
  const [ghostA, ghostB, boltA, boltB, result] = await withRetry(() =>
    publicClient.readContract({ ...night, functionName: "roomHandles", args: [id, room] }),
  );
  return { ghostA, ghostB, boltA, boltB, result };
}

export async function readHandlesToOpen(id: bigint): Promise<Hex[]> {
  const night = nightContract();
  const handles = await withRetry(() =>
    publicClient.readContract({ ...night, functionName: "handlesToOpen", args: [id] }),
  );
  if (handles.length !== OPENED_COUNT) {
    throw new Error(`handlesToOpen returned ${handles.length} handles; the canonical order has ${OPENED_COUNT}.`);
  }
  return [...handles];
}

export async function readNightInProgress(player: Address): Promise<bigint> {
  const night = nightContract();
  return withRetry(() => publicClient.readContract({ ...night, functionName: "nightInProgress", args: [player] }));
}

export async function readLastNightOf(player: Address): Promise<bigint> {
  const night = nightContract();
  return withRetry(() => publicClient.readContract({ ...night, functionName: "lastNightOf", args: [player] }));
}

/** The handle of a night's number. No account is on its access list while the night is in progress. */
export async function readNumberHandle(id: bigint): Promise<Hex> {
  const night = nightContract();
  return withRetry(() => publicClient.readContract({ ...night, functionName: "numberHandle", args: [id] }));
}

/**
 * Sends `proveNight` for an opened night from `guest`, who pays the gas. The KMS verifier's errors
 * are added to the ABI so a refused proof is named (they bubble up through `FHE.checkSignatures`).
 */
export function sendProveNight(guest: Guest, opened: OpenedNight): Promise<TxResult> {
  const night = nightContract();
  return sendTx({
    guest,
    address: night.address,
    abi: [...night.abi, ...kmsVerifierAbi],
    functionName: "proveNight",
    args: [opened.facts.id, opened.abiEncodedCleartexts, opened.decryptionProof],
    gas: NIGHT_GAS.prove,
  });
}

export async function readNightCount(): Promise<bigint> {
  const night = nightContract();
  return withRetry(() => publicClient.readContract({ ...night, functionName: "nightCount" }));
}

/** A finished night's opened values, decoded, with everything `proveNight` needs. */
export interface OpenedNight extends DecodedNight {
  readonly facts: NightFacts;
  /** The 21 handles in canonical order. */
  readonly handles: readonly Hex[];
  /** The 21 opened values in canonical order, as the key network signed them. */
  readonly words: readonly bigint[];
  /** The `cleartexts` argument of `proveNight`. */
  readonly abiEncodedCleartexts: Hex;
  /** The `proof` argument of `proveNight`: the key network's signatures. */
  readonly decryptionProof: Hex;
}

/** The night is not finished, so nothing about it is open yet. */
export class NightNotOpenError extends Error {
  readonly code = "NIGHT_NOT_OPEN";
  readonly nightId: bigint;

  constructor(nightId: bigint) {
    super(`Night ${nightId} is still being played. Its values open when it finishes.`);
    this.name = "NightNotOpenError";
    this.nightId = nightId;
  }
}

/**
 * Patience for a public decryption just after the night finished: the key network can only answer
 * once the ciphertexts exist, and an endpoint a block behind can still say "not public". Both pass.
 */
const OPENING_RETRY: RetryOptions = {
  attempts: 8,
  baseDelayMs: 2_000,
  maxDelayMs: 10_000,
  isTransient: (error) => isTransientError(error) || (error instanceof DecryptRefusedError && error.kind === "public"),
};

/**
 * Fetches a finished night's opened values from the key network, with the proof, and decodes them.
 * Anyone may call it; `reader` only carries the request and defaults to a throwaway key.
 * @throws {NightNotOpenError} when the night is not finished.
 */
export async function openNight(id: bigint, reader: Guest = publicReader()): Promise<OpenedNight> {
  const facts = await readNightFacts(id);
  if (!facts.finished) throw new NightNotOpenError(id);
  const handles = await readHandlesToOpen(id);
  const decryption: PublicDecryption = await withRetry(() => decryptPublic(reader, handles), OPENING_RETRY);
  const words = decodeWords(decryption.abiEncodedCleartexts);
  return {
    ...decodeOpened(words, facts),
    facts,
    handles,
    words,
    abiEncodedCleartexts: decryption.abiEncodedCleartexts,
    decryptionProof: decryption.decryptionProof,
  };
}

// ---------------------------------------------------------------------------
// Transactions of a night, from its events
// ---------------------------------------------------------------------------

export interface NightTx {
  readonly hash: Hex;
  readonly blockNumber: bigint;
}

/** Where each event of a night was emitted. Missing entries were not found in the scanned range. */
export interface NightTxs {
  readonly entered: NightTx | null;
  /** By room. */
  readonly acted: readonly (NightTx | null)[];
  readonly finished: NightTx | null;
  readonly proven: (NightTx & { readonly owed: number; readonly funded: boolean }) | null;
  /** False when the endpoints refused the log queries; the night's facts are still valid. */
  readonly complete: boolean;
}

/** About two weeks of Sepolia blocks, in chunks of `LOG_CHUNK`. */
const LOG_CHUNKS_MAX = 10;

type Found = {
  entered: NightTx | null;
  acted: (NightTx | null)[];
  finished: NightTx | null;
  proven: NightTxs["proven"];
};

/**
 * Finds a night's transactions by scanning its events backward from the latest block until the
 * `NightOpened` event appears. Every Night event carries the id as its first indexed topic, so each
 * query returns only this night's handful of logs.
 */
export async function findNightTxs(id: bigint): Promise<NightTxs> {
  const night = nightContract();
  const found: Found = { entered: null, acted: [null, null, null], finished: null, proven: null };
  try {
    const latest = await withRetry(() => publicClient.getBlockNumber());
    await scanLogs({
      address: night.address,
      topics: [null, pad(toHex(id), { size: 32 })],
      fromBlock: 0n,
      toBlock: latest,
      newestFirst: true,
      maxChunks: LOG_CHUNKS_MAX,
      onLogs: (logs) => {
        for (const log of logs) record(found, log);
        return found.entered !== null;
      },
    });
  } catch {
    // The endpoints refused the range: the facts stand, only the links are missing.
  }
  return { ...found, complete: found.entered !== null };
}

function record(found: Found, log: RawLog): void {
  if (log.transactionHash === null || log.blockNumber === null) return;
  const tx: NightTx = { hash: log.transactionHash, blockNumber: BigInt(log.blockNumber) };
  const [signature, ...rest] = log.topics;
  if (signature === undefined) return;
  let decoded;
  try {
    decoded = decodeEventLog({ abi: nightContract().abi, data: log.data, topics: [signature, ...rest] });
  } catch {
    return;
  }
  switch (decoded.eventName) {
    case "NightOpened":
      found.entered = tx;
      break;
    case "Acted":
      found.acted[decoded.args.room] = tx;
      break;
    case "NightFinished":
      found.finished = tx;
      break;
    case "NightProven":
      found.proven = { ...tx, owed: decoded.args.owed, funded: decoded.args.funded };
      break;
    default:
      break;
  }
}

/** The transaction hashes of a night in play order: enter, then each act that was found. */
export function playTxs(txs: NightTxs): Hex[] {
  const hashes: Hex[] = [];
  if (txs.entered !== null) hashes.push(txs.entered.hash);
  for (const act of txs.acted) if (act !== null) hashes.push(act.hash);
  return hashes;
}
