/**
 * Loads nights for the stats page, one record per night, through whatever `StatsSources` it is
 * given (sources.ts reads Sepolia; the tests pass fakes). A failure only ever costs the night it
 * happened in: that night is marked unavailable with the reason, and the others carry on.
 *
 * Steps, in order:
 *   1. facts:  `nightInfo` for every night.
 *   2. proofs: one event search for the `proveNight` transactions of the proven nights.
 *   3. values: each finished night's 21 opened values, from its proof transaction when there is one,
 *              otherwise (or if that fails) from the key network.
 */
import type { Hex } from "viem";
import type { NightFacts } from "../night/onchain.ts";
import { decodeWords } from "../night/opened.ts";
import { shortReason, type NightRecord } from "./records.ts";

export interface StatsSources {
  /** `Night.nightCount()`: nights 1 to this exist. */
  nightCount(): Promise<bigint>;
  /** `Night.nightInfo(id)`. */
  nightFacts(id: bigint): Promise<NightFacts>;
  /** The transaction that proved each of `ids`, where found. Missing ids were not found. */
  provenTxs(ids: readonly bigint[]): Promise<ReadonlyMap<bigint, Hex>>;
  /** The ABI-encoded cleartexts the given `proveNight` transaction carried for night `id`. */
  provenCleartexts(txHash: Hex, id: bigint): Promise<Hex>;
  /** The ABI-encoded cleartexts of a finished night, from the key network's public decryption. */
  publicCleartexts(id: bigint): Promise<Hex>;
}

export type LoadPhase = "facts" | "proofs" | "values" | "done";

export interface LoadOptions {
  /** Called every time a night's record changes. */
  readonly onRecord: (record: NightRecord) => void;
  readonly onPhase?: (phase: LoadPhase) => void;
  /** Nights read at once. Default 4. */
  readonly concurrency?: number;
  /** Stops scheduling new work; work already started still reports. */
  readonly signal?: AbortSignal;
}

export const DEFAULT_CONCURRENCY = 4;

/** Loads the given nights. Never throws: every failure lands in a record. */
export async function loadNights(sources: StatsSources, ids: readonly bigint[], options: LoadOptions): Promise<void> {
  const { onRecord, onPhase, signal } = options;
  const limit = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  onPhase?.("facts");
  const finished: NightFacts[] = [];
  await forEachLimit(
    ids,
    limit,
    async (id) => {
      let facts: NightFacts;
      try {
        facts = await sources.nightFacts(id);
      } catch (error) {
        onRecord({ kind: "unavailable", id, facts: null, reason: `Its public facts could not be read: ${shortReason(error)}` });
        return;
      }
      if (facts.finished) {
        finished.push(facts);
        onRecord({ kind: "opening", id, facts });
      } else {
        onRecord({ kind: "live", id, facts });
      }
    },
    signal,
  );
  if (signal?.aborted) return;
  finished.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  onPhase?.("proofs");
  const provenIds = finished.filter((facts) => facts.proven).map((facts) => facts.id);
  let proofTxs: ReadonlyMap<bigint, Hex> = new Map();
  let searchNote = "Its proof transaction was not found in the blocks searched.";
  if (provenIds.length > 0) {
    try {
      proofTxs = await sources.provenTxs(provenIds);
    } catch (error) {
      searchNote = `The search for proof transactions failed: ${shortReason(error)}`;
    }
  }
  if (signal?.aborted) return;

  onPhase?.("values");
  await forEachLimit(finished, limit, async (facts) => onRecord(await openValues(sources, facts, proofTxs, searchNote)), signal);
  if (signal?.aborted) return;
  onPhase?.("done");
}

/** One finished night's opened values: from its proof first, then from the key network. */
async function openValues(
  sources: StatsSources,
  facts: NightFacts,
  proofTxs: ReadonlyMap<bigint, Hex>,
  searchNote: string,
): Promise<NightRecord> {
  const { id } = facts;
  let fallbackReason: string | null = null;
  if (facts.proven) {
    const proofTx = proofTxs.get(id);
    if (proofTx === undefined) {
      fallbackReason = searchNote;
    } else {
      try {
        const words = decodeWords(await sources.provenCleartexts(proofTx, id));
        return { kind: "open", id, facts, words, source: "proof", proofTx, fallbackReason: null };
      } catch (error) {
        fallbackReason = `Its proof transaction could not be read: ${shortReason(error)}`;
      }
    }
  }
  try {
    const words = decodeWords(await sources.publicCleartexts(id));
    return { kind: "open", id, facts, words, source: "keyNetwork", proofTx: null, fallbackReason };
  } catch (error) {
    return { kind: "unavailable", id, facts, reason: `Its opened values could not be fetched: ${shortReason(error)}` };
  }
}

/**
 * Runs `task` over `items` with at most `limit` running at once, in order of `items`. `task` must
 * not throw. Stops starting new tasks once `signal` is aborted.
 */
export async function forEachLimit<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && signal?.aborted !== true) {
      const item = items[next] as T;
      next += 1;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
}
