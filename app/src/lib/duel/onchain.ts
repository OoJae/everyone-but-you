/**
 * Reads of the Duel contract shared by the chain driver and the verify page: a table's public facts,
 * its handles, its opened values with their proof, and its transactions from the event log. Nothing
 * here signs anything except `sendProveDuel`, which the caller's guest pays for.
 */
import { decodeEventLog, pad, toHex, type Address, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { deployed, DUEL_GAS } from "../contracts.ts";
import { decryptPublic, DecryptRefusedError, publicReader, type PublicDecryption } from "../fhe/index.ts";
import { kmsVerifierAbi } from "../fhe/protocol.ts";
import type { Guest } from "../guest.ts";
import { scanLogs, type RawLog } from "../logs.ts";
import { decodeWords } from "../night/opened.ts";
import { isTransientError, withRetry, type RetryOptions } from "../retry.ts";
import { sendTx, type TxResult } from "../tx.ts";
import { factsFromInfo } from "./facts.ts";
import { decodeOpened, openedLayout, type DecodedTable } from "./opened.ts";
import type { OpenedRef, TableFacts } from "./types.ts";

export const ZERO_HANDLE: Hex = `0x${"0".repeat(64)}`;

export function duelContract() {
  return deployed("duel");
}

export async function readTableFacts(id: bigint): Promise<TableFacts> {
  const duel = duelContract();
  const info = await withRetry(() => publicClient.readContract({ ...duel, functionName: "tableInfo", args: [id] }));
  return factsFromInfo(id, info);
}

/** The unfinished table `player` is at (filling, playing or settling), or 0. */
export function readTableOf(player: Address): Promise<bigint> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "tableOf", args: [player] }));
}

/** The last table `player` sat at, finished or not, or 0. */
export function readLastTableOf(player: Address): Promise<bigint> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "lastTableOf", args: [player] }));
}

export function readTableCount(): Promise<bigint> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "tableCount" }));
}

export function readNumberHandle(id: bigint, seat: number): Promise<Hex> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "numberHandle", args: [id, seat] }));
}

export function readStayHandle(id: bigint, lap: number, seat: number): Promise<Hex> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "stayHandle", args: [id, lap, seat] }));
}

export function readGlanceHandle(id: bigint, seat: number): Promise<Hex> {
  const duel = duelContract();
  return withRetry(() => publicClient.readContract({ ...duel, functionName: "glanceHandle", args: [id, seat] }));
}

export async function readHandlesToOpen(id: bigint): Promise<Hex[]> {
  const duel = duelContract();
  const handles = await withRetry(() => publicClient.readContract({ ...duel, functionName: "handlesToOpen", args: [id] }));
  return [...handles];
}

/** A settled table's opened values, decoded, with everything `proveDuel` needs. */
export interface OpenedTable extends DecodedTable {
  readonly facts: TableFacts;
  readonly ref: OpenedRef;
}

/** The table is not settled, so nothing about it is open yet. */
export class TableNotOpenError extends Error {
  readonly code = "TABLE_NOT_OPEN";
  readonly tableId: bigint;

  constructor(tableId: bigint) {
    super(`Table ${tableId} is not settled yet. Its values open when it settles.`);
    this.name = "TableNotOpenError";
    this.tableId = tableId;
  }
}

/** Patience for a public decryption just after `settle`: the ciphertexts and the endpoints may lag a block. */
const OPENING_RETRY: RetryOptions = {
  attempts: 8,
  baseDelayMs: 2_000,
  maxDelayMs: 10_000,
  isTransient: (error) => isTransientError(error) || (error instanceof DecryptRefusedError && error.kind === "public"),
};

/**
 * Fetches a settled table's opened values from the key network with the proof, and decodes them.
 * Anyone may call it; `reader` only carries the request.
 * @throws {TableNotOpenError} when the table is not settled.
 */
export async function openTable(id: bigint, reader: Guest = publicReader()): Promise<OpenedTable> {
  const facts = await readTableFacts(id);
  if (facts.status !== "settled") throw new TableNotOpenError(id);
  const handles = await readHandlesToOpen(id);
  const expected = openedLayout(facts).length;
  if (handles.length !== expected) {
    throw new Error(`handlesToOpen returned ${handles.length} handles; this table's layout has ${expected}.`);
  }
  const decryption: PublicDecryption = await withRetry(() => decryptPublic(reader, handles), OPENING_RETRY);
  const words = decodeWords(decryption.abiEncodedCleartexts, handles.length);
  return {
    ...decodeOpened(words, facts),
    facts,
    ref: {
      tableId: id,
      contract: duelContract().address,
      handles,
      words,
      abiEncodedCleartexts: decryption.abiEncodedCleartexts,
      decryptionProof: decryption.decryptionProof,
    },
  };
}

/**
 * Sends `proveDuel` for an opened table from `guest`. The KMS verifier's errors are added to the ABI
 * so a refused proof is named (they bubble up through `FHE.checkSignatures`).
 */
export function sendProveDuel(guest: Guest, ref: OpenedRef): Promise<TxResult> {
  const duel = duelContract();
  return sendTx({
    guest,
    address: duel.address,
    abi: [...duel.abi, ...kmsVerifierAbi],
    functionName: "proveDuel",
    args: [ref.tableId, ref.abiEncodedCleartexts, ref.decryptionProof],
    gas: DUEL_GAS.prove,
  });
}

// ---------------------------------------------------------------------------
// Transactions of a table, from its events
// ---------------------------------------------------------------------------

export type DuelEventName =
  | "TableOpened"
  | "Seated"
  | "Dealt"
  | "Played"
  | "LapClosed"
  | "Glanced"
  | "Shown"
  | "Settled"
  | "Cancelled"
  | "DuelProven";

/** One event of a table, with the transaction that emitted it. Seats and laps are raw (from 0). */
export interface DuelEvent {
  readonly name: DuelEventName;
  readonly txHash: Hex;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  /** The decoded arguments, with bigints for ids. */
  readonly args: Readonly<Record<string, unknown>>;
}

export interface DuelEvents {
  readonly events: readonly DuelEvent[];
  /** False when the endpoints refused the log queries or the scan stopped before `TableOpened`. */
  readonly complete: boolean;
}

/** About two weeks of Sepolia blocks, in chunks of `LOG_CHUNK`. */
const LOG_CHUNKS_MAX = 10;

/**
 * Finds a table's events by scanning backward from the latest block until `TableOpened` appears. Every
 * Duel event carries the table id as its first indexed topic, so each query returns only this table's
 * handful of logs.
 */
export async function findDuelEvents(id: bigint): Promise<DuelEvents> {
  const duel = duelContract();
  const events: DuelEvent[] = [];
  let opened = false;
  try {
    const latest = await withRetry(() => publicClient.getBlockNumber());
    await scanLogs({
      address: duel.address,
      topics: [null, pad(toHex(id), { size: 32 })],
      fromBlock: 0n,
      toBlock: latest,
      newestFirst: true,
      maxChunks: LOG_CHUNKS_MAX,
      onLogs: (logs) => {
        for (const log of logs) {
          const event = decodeDuelLog(log);
          if (event === null) continue;
          events.push(event);
          if (event.name === "TableOpened") opened = true;
        }
        return opened;
      },
    });
  } catch {
    // The endpoints refused the range: the facts stand, only the links are missing.
  }
  return { events: sortEvents(events), complete: opened };
}

/** Oldest first, in log order within a block. */
export function sortEvents(events: readonly DuelEvent[]): DuelEvent[] {
  return [...events].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
}

function decodeDuelLog(log: RawLog & { readonly logIndex?: Hex | null }): DuelEvent | null {
  if (log.transactionHash === null || log.blockNumber === null) return null;
  const [signature, ...rest] = log.topics;
  if (signature === undefined) return null;
  try {
    const decoded = decodeEventLog({ abi: duelContract().abi, data: log.data, topics: [signature, ...rest] });
    return {
      name: decoded.eventName as DuelEventName,
      txHash: log.transactionHash,
      blockNumber: BigInt(log.blockNumber),
      logIndex: log.logIndex === undefined || log.logIndex === null ? 0 : Number(BigInt(log.logIndex)),
      args: (decoded.args ?? {}) as Readonly<Record<string, unknown>>,
    };
  } catch {
    return null;
  }
}
