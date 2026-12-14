/**
 * Nights for the stats tests, built the way the contract opens them: the 21 words in canonical order,
 * zeros where nothing was dealt or played, `owed` from the rules engine. Used only by *.test.ts.
 */
import { settleNight, type HiddenNight, type Move } from "@rules";
import type { Address, Hex } from "viem";
import type { NightFacts } from "../night/onchain.ts";
import { OPENED_COUNT, OPENED_INDEX } from "../night/opened.ts";
import type { NightRecord, OpenRecord, ValuesSource } from "./records.ts";

export const PLAYER: Address = "0x00000000000000000000000000000000000000a1";

/** The 21 words a contract would open for this night. */
export function wordsFor(hidden: HiddenNight, moves: readonly Move[], owed: number, funded: boolean): bigint[] {
  const words = new Array<bigint>(OPENED_COUNT).fill(0n);
  words[OPENED_INDEX.number] = BigInt(hidden.number);
  hidden.deals.forEach((deal, room) => {
    words[OPENED_INDEX.ghostA(room)] = BigInt(deal.ghostA);
    words[OPENED_INDEX.ghostB(room)] = BigInt(deal.ghostB);
    words[OPENED_INDEX.coinA(room)] = BigInt(deal.coinA);
    words[OPENED_INDEX.coinB(room)] = BigInt(deal.coinB);
  });
  moves.forEach((move, room) => {
    words[OPENED_INDEX.stay(room)] = move.choice === "stay" ? 1n : 0n;
    words[OPENED_INDEX.call(room)] = BigInt(move.call);
  });
  words[OPENED_INDEX.funded] = funded ? 1n : 0n;
  words[OPENED_INDEX.owed] = BigInt(owed);
  return words;
}

export function factsFor(id: bigint, overrides: Partial<NightFacts> = {}): NightFacts {
  return {
    id,
    player: PLAYER,
    dealt: 3,
    acted: 3,
    lastActionAt: 1_800_000_000,
    finished: true,
    expired: false,
    proven: false,
    owed: 0,
    funded: false,
    ...overrides,
  };
}

export interface OpenOptions {
  readonly funded?: boolean;
  readonly proven?: boolean;
  readonly source?: ValuesSource;
  /** Replaces the opened `owed`, to fake a contract that paid the wrong amount. */
  readonly openedOwed?: number;
  /** Replaces what `nightInfo` recorded for a proven night. */
  readonly recordedOwed?: number;
  readonly fallbackReason?: string | null;
}

/** An opened night whose values the rules engine settles. */
export function openRecord(id: bigint, hidden: HiddenNight, moves: readonly Move[], options: OpenOptions = {}): OpenRecord {
  const funded = options.funded ?? true;
  const settled = settleNight(hidden, moves);
  const owed = options.openedOwed ?? settled.owed;
  const proven = options.proven ?? false;
  const source = options.source ?? (proven ? "proof" : "keyNetwork");
  const facts = factsFor(id, {
    dealt: hidden.deals.length,
    acted: moves.length,
    expired: moves.length < 3,
    proven,
    owed: proven ? (options.recordedOwed ?? owed) : 0,
    funded: proven ? funded : false,
  });
  const proofTx: Hex | null = source === "proof" ? `0x${id.toString(16).padStart(64, "0")}` : null;
  return {
    kind: "open",
    id,
    facts,
    words: wordsFor(hidden, moves, owed, funded),
    source,
    proofTx,
    fallbackReason: options.fallbackReason ?? null,
  };
}

export function liveRecord(id: bigint): NightRecord {
  return { kind: "live", id, facts: factsFor(id, { finished: false, dealt: 1, acted: 0 }) };
}

// Worked under the frozen constants (docs/RULES.md), as in night/explain.test.ts.
//
// Number 60 (shown 61). Room 0: A (10, coin 2) sees 60 >= 24 and is skittish: bolts. B (30, coin 0)
//   sees 60 >= 56 but is steady: holds. The player stays against 30 and wins 2 + 1 = +3.
// Room 1: both ghosts low and steady, both hold; the player passes: -1.
// Room 2: A (63, coin 0) holds; B (1, coin 3) sees 63 >= 56 and bolts. The player stays against 63
//   and loses -(8 + 2) = -10. The call 62 is two away: near, 4 - 6 = -2. Net -10, owed 10.
export const WORKED: { readonly hidden: HiddenNight; readonly moves: readonly Move[] } = {
  hidden: {
    number: 60,
    deals: [
      { ghostA: 10, ghostB: 30, coinA: 2, coinB: 0 },
      { ghostA: 5, ghostB: 6, coinA: 0, coinB: 0 },
      { ghostA: 63, ghostB: 1, coinA: 0, coinB: 3 },
    ],
  },
  moves: [
    { choice: "stay", call: 40 },
    { choice: "pass", call: 41 },
    { choice: "stay", call: 62 },
  ],
};

// Number 20 (shown 21). Room 0: A (60, coin 1) sees max(20, 30) = 30 >= 24, skittish: bolts. B (30,
//   coin 2) sees max(20, 60) = 60 >= 56, skittish: bolts. The player stays at an empty table: +2.
// Room 1: A (50, coin 2) sees max(20, 7) = 20 < 32: holds. B (7, coin 0) sees 50 < 56: holds. The
//   player stays against 50 and loses -(1 + 1) = -2.
// Room 2: A (0, coin 3) sees max(20, 59) = 59 >= 40: bolts. B (59, coin 1) sees max(20, 0) = 20 < 56:
//   holds. The player passes: -8. The call 20 is exact: 12 - 6 = +6. Net -2, owed 18.
export const EXACT: { readonly hidden: HiddenNight; readonly moves: readonly Move[] } = {
  hidden: {
    number: 20,
    deals: [
      { ghostA: 60, ghostB: 30, coinA: 1, coinB: 2 },
      { ghostA: 50, ghostB: 7, coinA: 2, coinB: 0 },
      { ghostA: 0, ghostB: 59, coinA: 3, coinB: 1 },
    ],
  },
  moves: [
    { choice: "stay", call: 0 },
    { choice: "stay", call: 0 },
    { choice: "pass", call: 20 },
  ],
};

// Expired after one move. Number 33 (shown 34). Room 0: A (12, coin 0) holds; B (44, coin 2) sees
//   max(33, 12) = 33 < 56: holds. The player passes: -1. Room 1 is dealt and never played: A (3, coin 1)
//   sees max(33, 9) = 33 >= 32, skittish: bolts; B (9, coin 2) holds; the missing choice is a pass, -1.
// Room 2 is never dealt: a pass against nobody, -8. The missing call scores as a miss: -6. Net -16, owed 4.
export const EXPIRED: { readonly hidden: HiddenNight; readonly moves: readonly Move[] } = {
  hidden: {
    number: 33,
    deals: [
      { ghostA: 12, ghostB: 44, coinA: 0, coinB: 2 },
      { ghostA: 3, ghostB: 9, coinA: 1, coinB: 2 },
    ],
  },
  moves: [{ choice: "pass", call: 0 }],
};
