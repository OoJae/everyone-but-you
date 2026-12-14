/**
 * Server-side reads for the per-game link previews: whether a game is proven and, when it is, its
 * opened values from its proof transaction. A preview must never fail, so both readers resolve to the
 * game's open card on any error and after `DEADLINE_MS`.
 *
 * Through the app's shared failover client (chain.ts), a preview costs: the game's facts and the latest
 * block, in parallel; one `eth_getLogs` for the proof event, starting from the block the game was last
 * played in (a later chunk only for a proof sent long after); and the proof transaction. A proven
 * card never changes, so it is kept in memory and costs nothing the next time.
 */
import { pad, toHex, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { deployed } from "../contracts.ts";
import { factsFromInfo } from "../duel/facts.ts";
import { DUEL_PROVEN_TOPIC, duelSearchStartBlock, provenTxOf } from "../duel/proof.ts";
import { scanLogs } from "../logs.ts";
import { withRetry, type RetryOptions } from "../retry.ts";
import { collectProvenTxs, NIGHT_PROVEN_TOPIC, searchStartBlock } from "../stats/proof.ts";
import { duelCardFromProof, nightCardFromProof, type DuelCard, type NightCard } from "./cards.ts";

/** How long a preview waits for the chain before it settles for the open card. */
export const DEADLINE_MS = 5_000;

/** Chunks of `LOG_CHUNK` blocks searched for the proof after the game's last move: about two weeks. */
const PROOF_CHUNKS = 10;

/** Seconds per Sepolia slot. A missed slot only makes blocks rarer, never more frequent. */
const SECONDS_PER_BLOCK = 12n;

/** Blocks of slack under the estimate, for clock skew between the game's timestamp and the block's. */
const BLOCK_MARGIN = 64n;

/** One quick retry: the failover transport already tries every endpoint before an error gets here. */
const QUICK: RetryOptions = { attempts: 2, baseDelayMs: 250, maxDelayMs: 250 };

const provenNights = new Map<string, NightCard>();
const provenDuels = new Map<string, DuelCard>();

/**
 * A block at or before the moment `timestamp` (seconds), from the latest block: Sepolia makes at most
 * one block per 12-second slot, so stepping back by elapsed time / 12 never lands after it. Never
 * below `floor` (the contract's creation block) nor above the latest block.
 */
export function blockAtOrBefore(timestamp: number, latest: { number: bigint; timestamp: bigint }, floor: bigint): bigint {
  const elapsed = latest.timestamp - BigInt(Math.max(0, Math.floor(timestamp)));
  const back = (elapsed > 0n ? elapsed / SECONDS_PER_BLOCK + 1n : 0n) + BLOCK_MARGIN;
  const estimate = latest.number - back;
  if (estimate < floor) return floor < latest.number ? floor : latest.number;
  return estimate;
}

/** Resolves to `task`'s value, or to `fallback` when it fails or takes longer than `ms`. Never rejects. */
export function settle<T>(task: () => Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    let running: Promise<T>;
    try {
      running = task();
    } catch {
      running = Promise.resolve(fallback);
    }
    running.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/** Night `id`'s preview: its opened values once proven, else its open card. Never throws. */
export function readNightCard(id: bigint): Promise<NightCard> {
  return settle(() => nightCard(id), DEADLINE_MS, { kind: "open", id });
}

/** Table `id`'s preview: every seat's number once proven, else its open card. Never throws. */
export function readDuelCard(id: bigint): Promise<DuelCard> {
  return settle(() => duelCard(id), DEADLINE_MS, { kind: "open", id });
}

async function nightCard(id: bigint): Promise<NightCard> {
  const open: NightCard = { kind: "open", id };
  const night = deployed("night");
  const key = `${night.address.toLowerCase()}:${id}`;
  const known = provenNights.get(key);
  if (known !== undefined) return known;

  const [info, latest] = await Promise.all([
    withRetry(() => publicClient.readContract({ ...night, functionName: "nightInfo", args: [id] }), QUICK),
    withRetry(() => publicClient.getBlock(), QUICK),
  ]);
  if (!info.finished || !info.proven) return open;

  const found = new Map<bigint, Hex>();
  await scanLogs({
    address: night.address,
    topics: [NIGHT_PROVEN_TOPIC, pad(toHex(id), { size: 32 })],
    fromBlock: blockAtOrBefore(Number(info.lastActionAt), latest, searchStartBlock(night.address)),
    toBlock: latest.number,
    maxChunks: PROOF_CHUNKS,
    onLogs: (logs) => {
      collectProvenTxs(found, logs);
      return found.has(id);
    },
  });
  const hash = found.get(id);
  if (hash === undefined) return open;

  const tx = await withRetry(() => publicClient.getTransaction({ hash }), QUICK);
  if (tx.to?.toLowerCase() !== night.address.toLowerCase()) return open;
  const card = nightCardFromProof(id, { dealt: info.dealt, acted: info.acted }, tx.input);
  provenNights.set(key, card);
  return card;
}

async function duelCard(id: bigint): Promise<DuelCard> {
  const open: DuelCard = { kind: "open", id };
  const duel = deployed("duel");
  const key = `${duel.address.toLowerCase()}:${id}`;
  const known = provenDuels.get(key);
  if (known !== undefined) return known;

  const [info, latest] = await Promise.all([
    withRetry(() => publicClient.readContract({ ...duel, functionName: "tableInfo", args: [id] }), QUICK),
    withRetry(() => publicClient.getBlock(), QUICK),
  ]);
  const facts = factsFromInfo(id, info);
  if (facts.status !== "settled" || !facts.proven) return open;

  const found: { hash: Hex | null } = { hash: null };
  await scanLogs({
    address: duel.address,
    topics: [DUEL_PROVEN_TOPIC, pad(toHex(id), { size: 32 })],
    // A table is proven after it settles, and it settles after it opened.
    fromBlock: blockAtOrBefore(facts.openedAt, latest, duelSearchStartBlock(duel.address)),
    toBlock: latest.number,
    maxChunks: PROOF_CHUNKS,
    onLogs: (logs) => {
      found.hash = provenTxOf(logs, id);
      return found.hash !== null;
    },
  });
  const hash = found.hash;
  if (hash === null) return open;

  const tx = await withRetry(() => publicClient.getTransaction({ hash }), QUICK);
  if (tx.to?.toLowerCase() !== duel.address.toLowerCase()) return open;
  const card = duelCardFromProof(id, facts, tx.input);
  provenDuels.set(key, card);
  return card;
}
