/**
 * The values a finished night opens, in the canonical order of `handlesToOpen` (docs/ARCHITECTURE.md,
 * "Canonical order of opened values"), and how they become a `RevealedNight` for the rules engine.
 * Pure: no network, so the decoding is unit tested and shared by the flip, the verify page and the
 * break-it panel.
 *
 *   0       number
 *   1..6    ghostA, ghostB for rooms 0, 1, 2   (A0, B0, A1, B1, A2, B2)
 *   7..12   coinA, coinB for rooms 0, 1, 2     (same order)
 *   13..15  stay for rooms 0, 1, 2
 *   16..18  call for rooms 0, 1, 2
 *   19      funded
 *   20      owed
 */
import { MAX_OWED, type Choice, type Deal, type Move, type RevealedNight, type RoomResult } from "@rules";
import type { Hex } from "viem";

export const OPENED_COUNT = 21;

/** Where each opened value sits. Rooms are 0 to 2. */
export const OPENED_INDEX = {
  number: 0,
  ghostA: (room: number) => 1 + 2 * room,
  ghostB: (room: number) => 2 + 2 * room,
  coinA: (room: number) => 7 + 2 * room,
  coinB: (room: number) => 8 + 2 * room,
  stay: (room: number) => 13 + room,
  call: (room: number) => 16 + room,
  funded: 19,
  owed: 20,
} as const;

/** A short label for each position, for tables that list the raw opened values. */
export function openedLabel(index: number): string {
  if (index === OPENED_INDEX.number) return "number";
  if (index === OPENED_INDEX.funded) return "funded";
  if (index === OPENED_INDEX.owed) return "owed";
  if (index >= 1 && index <= 6) return `ghost${index % 2 === 1 ? "A" : "B"}, room ${Math.floor((index - 1) / 2)}`;
  if (index >= 7 && index <= 12) return `coin${index % 2 === 1 ? "A" : "B"}, room ${Math.floor((index - 7) / 2)}`;
  if (index >= 13 && index <= 15) return `stay, room ${index - 13}`;
  if (index >= 16 && index <= 18) return `call, room ${index - 16}`;
  throw new RangeError(`There is no opened value at position ${index}.`);
}

/** The public counters that say which opened values are real. */
export interface OpenedCounts {
  /** Rooms dealt, 1 to 3. */
  readonly dealt: number;
  /** Rooms acted in, 0 to 3. */
  readonly acted: number;
}

export interface DecodedNight {
  readonly revealed: RevealedNight;
  /** The amount owed as the contract opened it. */
  readonly owed: number;
  /** Whether the escrow actually moved. */
  readonly funded: boolean;
}

const WORD_HEX_CHARS = 64;

/**
 * Splits ABI-encoded cleartexts (one 32-byte word per handle, the `cleartexts` argument of
 * `proveNight`) into numbers. Positional, so two handles that happen to be equal (two encryptions of
 * zero) still each get their own word.
 */
export function decodeWords(abiEncoded: Hex, expected: number = OPENED_COUNT): bigint[] {
  const body = abiEncoded.slice(2);
  if (body.length !== expected * WORD_HEX_CHARS) {
    throw new Error(`Expected ${expected} opened values (${expected * 32} bytes), got ${body.length / 2} bytes.`);
  }
  const words: bigint[] = [];
  for (let i = 0; i < expected; i += 1) {
    words.push(BigInt(`0x${body.slice(i * WORD_HEX_CHARS, (i + 1) * WORD_HEX_CHARS)}`));
  }
  return words;
}

/** Re-encodes words, for instance after changing one of them. */
export function encodeWords(words: readonly bigint[]): Hex {
  return `0x${words.map((word) => word.toString(16).padStart(WORD_HEX_CHARS, "0")).join("")}`;
}

/** The same cleartexts with one value replaced: what a cheater would submit. */
export function tamperWord(abiEncoded: Hex, index: number, value: bigint): Hex {
  const words = decodeWords(abiEncoded, (abiEncoded.length - 2) / WORD_HEX_CHARS);
  if (index < 0 || index >= words.length) throw new RangeError(`There is no opened value at position ${index}.`);
  words[index] = value;
  return encodeWords(words);
}

/**
 * A different value for the opened value at `index` that the rules would still accept, so a forged
 * night looks plausible and only the signatures can catch it: a flag flips, a number or call moves by
 * one within 0 to 63, a coin within 0 to 3, and the owed amount moves by one within 0 to MAX_OWED.
 */
export function tamperedValue(index: number, word: bigint): bigint {
  openedLabel(index); // throws for a position that does not exist
  if (index === OPENED_INDEX.funded || (index >= OPENED_INDEX.stay(0) && index <= OPENED_INDEX.stay(2))) {
    return word === 0n ? 1n : 0n;
  }
  if (index >= OPENED_INDEX.coinA(0) && index <= OPENED_INDEX.coinB(2)) return (word + 1n) % 4n;
  if (index === OPENED_INDEX.owed) return word >= BigInt(MAX_OWED) ? word - 1n : word + 1n;
  return (word + 1n) % 64n;
}

function small(word: bigint, what: string): number {
  if (word < 0n || word > 255n) throw new RangeError(`${what} opened as ${word}, which does not fit in 8 bits.`);
  return Number(word);
}

function flag(word: bigint, what: string): boolean {
  if (word !== 0n && word !== 1n) throw new RangeError(`${what} opened as ${word}, which is not a boolean.`);
  return word === 1n;
}

function checkCounts(counts: OpenedCounts): void {
  const { dealt, acted } = counts;
  if (!Number.isInteger(dealt) || dealt < 0 || dealt > 3) throw new RangeError(`dealt must be 0 to 3, got ${dealt}.`);
  if (!Number.isInteger(acted) || acted < 0 || acted > dealt) {
    throw new RangeError(`acted must be 0 to dealt (${dealt}), got ${acted}.`);
  }
}

/**
 * Builds what the rules engine replays from the 21 opened values: only the first `dealt` deals and
 * the first `acted` moves are real, the rest are encryptions of zero and are dropped. Values are not
 * range-checked against the rules here; `replayNight` does that and throws on anything malformed.
 */
export function decodeOpened(words: readonly bigint[], counts: OpenedCounts): DecodedNight {
  if (words.length !== OPENED_COUNT) throw new Error(`Expected ${OPENED_COUNT} opened values, got ${words.length}.`);
  checkCounts(counts);
  const at = (index: number) => words[index] as bigint;

  const deals: Deal[] = [];
  for (let room = 0; room < counts.dealt; room += 1) {
    deals.push({
      ghostA: small(at(OPENED_INDEX.ghostA(room)), `room ${room} ghostA`),
      ghostB: small(at(OPENED_INDEX.ghostB(room)), `room ${room} ghostB`),
      coinA: small(at(OPENED_INDEX.coinA(room)), `room ${room} coinA`),
      coinB: small(at(OPENED_INDEX.coinB(room)), `room ${room} coinB`),
    });
  }

  const moves: Move[] = [];
  for (let room = 0; room < counts.acted; room += 1) {
    const choice: Choice = flag(at(OPENED_INDEX.stay(room)), `room ${room} stay`) ? "stay" : "pass";
    moves.push({ choice, call: small(at(OPENED_INDEX.call(room)), `room ${room} call`) });
  }

  return {
    revealed: { number: small(at(OPENED_INDEX.number), "number"), deals, moves },
    funded: flag(at(OPENED_INDEX.funded), "funded"),
    owed: small(at(OPENED_INDEX.owed), "owed"),
  };
}

/** The room result handle's value: 0 passed, 1 lost, 2 tied, 3 won. */
export function roomResultFromCode(code: bigint | number): RoomResult {
  switch (Number(code)) {
    case 0:
      return "passed";
    case 1:
      return "lost";
    case 2:
      return "tied";
    case 3:
      return "won";
    default:
      throw new RangeError(`A room result must be 0 to 3, got ${code}.`);
  }
}

/** The choice a result implies. The player cannot decrypt their own stay flag, but "passed" is a pass. */
export function choiceFromResult(result: RoomResult): Choice {
  return result === "passed" ? "pass" : "stay";
}
