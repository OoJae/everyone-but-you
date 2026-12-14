/**
 * One night as the stats page loads it: still loading, still being played, finished with its values
 * on the way, opened, or unavailable because an endpoint failed. Types and a few small helpers; the
 * loader (load.ts) fills them in and compute.ts turns them into figures.
 */
import type { Hex } from "viem";
import type { NightFacts } from "../night/onchain.ts";

/**
 * Where a night's opened values came from: the `cleartexts` of the `proveNight` transaction that the
 * contract accepted (its signatures were checked on chain), or the key network's answer to a public
 * decryption, as the verify page fetches it.
 */
export type ValuesSource = "proof" | "keyNetwork";

export type NightRecord =
  | { readonly kind: "pending"; readonly id: bigint }
  | { readonly kind: "live"; readonly id: bigint; readonly facts: NightFacts }
  /** Finished, facts read, opened values on their way. */
  | { readonly kind: "opening"; readonly id: bigint; readonly facts: NightFacts }
  | OpenRecord
  | {
      readonly kind: "unavailable";
      readonly id: bigint;
      /** Null when even the night's public facts could not be read. */
      readonly facts: NightFacts | null;
      readonly reason: string;
    };

export interface OpenRecord {
  readonly kind: "open";
  readonly id: bigint;
  readonly facts: NightFacts;
  /** The 21 opened values in canonical order (see night/opened.ts). */
  readonly words: readonly bigint[];
  readonly source: ValuesSource;
  /** The `proveNight` transaction, when the values came from it. */
  readonly proofTx: Hex | null;
  /** Why a proven night's values came from the key network instead of its proof, if they did. */
  readonly fallbackReason: string | null;
}

/** Placeholders for nights 1 to `count`, in id order: index i holds night i + 1. */
export function pendingRecords(count: bigint): NightRecord[] {
  const records: NightRecord[] = [];
  for (let id = 1n; id <= count; id += 1n) records.push({ kind: "pending", id });
  return records;
}

/** `records` with `record` in its night's place. Records are in id order from night 1. */
export function withRecord(records: readonly NightRecord[], record: NightRecord): NightRecord[] {
  const index = Number(record.id - 1n);
  if (index < 0 || index >= records.length) return [...records];
  const next = [...records];
  next[index] = record;
  return next;
}

/** The first line of an error's message, short enough for a table cell. */
export function shortReason(error: unknown, limit = 160): string {
  const raw = error instanceof Error ? error.message : String(error);
  const line = raw.split("\n").find((part) => part.trim() !== "")?.trim() ?? "Unknown error.";
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}
