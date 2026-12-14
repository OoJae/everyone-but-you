/**
 * Practice mode: the Night played entirely in the browser on the rules engine.
 *
 * `PracticeDriver` draws a night with the browser's cryptographic randomness, hands the screens exactly
 * what a chain night would let the player decrypt (`observe` from the rules engine) and settles the night
 * with `settleNight` at the flip. It pauses briefly at each stage so practice keeps the rhythm of a chain
 * night, only faster.
 *
 * It also produces stand-in ciphertext handles, shaped like Sepolia's, so the "what the chain sees" view
 * has something to show. They are labelled as practice handles on screen: nothing is encrypted here.
 */

import {
  NUMBER_COUNT,
  ROOM_COUNT,
  drawNight,
  observe,
  settleNight,
  type Choice,
  type HiddenNight,
  type Move,
  type RoomObservation,
} from "@rules";
import type { ActView, FlipView, NightDriver, NightStage, RoomView } from "./types.ts";
import type { HandleBook, HandleSource, RoomHandles } from "./useNight.ts";

/** A source of uniform integers: returns 0 to range - 1. */
export type Draw = (range: number) => number;

/** Milliseconds spent in each stage. Zero for tests. */
export interface PracticePacing {
  readonly enter: readonly StagePause[];
  readonly act: readonly StagePause[];
  readonly flip: readonly StagePause[];
}

interface StagePause {
  readonly stage: NightStage;
  readonly ms: number;
}

/** Short pauses with the same stages a chain night goes through, at about a tenth of the wait. */
export const PRACTICE_PACING: PracticePacing = {
  enter: [
    { stage: { kind: "sending" }, ms: 450 },
    { stage: { kind: "dealing" }, ms: 650 },
    { stage: { kind: "decrypting" }, ms: 450 },
  ],
  act: [
    { stage: { kind: "sealing" }, ms: 500 },
    { stage: { kind: "sending" }, ms: 450 },
    { stage: { kind: "dealing" }, ms: 700 },
    { stage: { kind: "decrypting" }, ms: 400 },
  ],
  flip: [
    { stage: { kind: "opening" }, ms: 800 },
    { stage: { kind: "proving" }, ms: 600 },
  ],
};

/** No pauses at all, for tests and scripted runs. */
export const NO_PACING: PracticePacing = { enter: [], act: [], flip: [] };

/**
 * Uniform integers from `crypto.getRandomValues`, with rejection so any range is exactly uniform. Every
 * range the rules use is a power of two, which never rejects.
 */
export const cryptoDraw: Draw = (range) => {
  if (!Number.isInteger(range) || range < 1 || range > 2 ** 32) {
    throw new RangeError(`range must be a whole number from 1 to 2^32, got ${range}`);
  }
  const limit = 2 ** 32 - (2 ** 32 % range);
  const word = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(word);
    const value = word[0] ?? 0;
    if (value < limit) return value % range;
  }
};

export interface PracticeOptions {
  /** Defaults to `cryptoDraw`. Pass a seeded source to replay a night. */
  readonly draw?: Draw;
  /** Defaults to `PRACTICE_PACING`. */
  readonly pacing?: PracticePacing;
  /** Waits `ms` milliseconds. Defaults to `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** The Night on the rules engine, with no chain. One driver plays one night. */
export class PracticeDriver implements NightDriver, HandleSource {
  readonly mode = "practice" as const;

  private readonly draw: Draw;
  private readonly pacing: PracticePacing;
  private readonly sleep: (ms: number) => Promise<void>;

  private hidden: HiddenNight | null = null;
  private readonly moves: Move[] = [];
  private book: MutableHandleBook | null = null;

  constructor(options: PracticeOptions = {}) {
    this.draw = options.draw ?? cryptoDraw;
    this.pacing = options.pacing ?? PRACTICE_PACING;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async enter(onStage?: (stage: NightStage) => void): Promise<RoomView> {
    if (this.hidden !== null) throw new Error("This practice night has already begun.");
    await this.pause(this.pacing.enter, onStage);
    const hidden = drawNight(this.draw);
    this.hidden = hidden;
    this.book = newHandleBook();
    this.book.rooms.push(newRoomHandles());
    return roomView(0, this.seen()[0]);
  }

  async act(choice: Choice, call: number, onStage?: (stage: NightStage) => void): Promise<ActView> {
    const hidden = this.hidden;
    if (hidden === null) throw new Error("Enter the night before acting.");
    const room = this.moves.length;
    if (room >= ROOM_COUNT) throw new Error("Every room has been played. Flip the note.");
    if (choice !== "stay" && choice !== "pass") throw new RangeError(`choice must be "stay" or "pass"`);
    if (!Number.isInteger(call) || call < 0 || call >= NUMBER_COUNT) {
      throw new RangeError(`call must be a whole number from 0 to ${NUMBER_COUNT - 1}, got ${call}`);
    }

    await this.pause(this.pacing.act, onStage);
    this.moves.push({ choice, call });
    const seen = this.seen();
    const acted = seen[room];
    if (acted?.result === undefined) throw new Error(`room ${room} has no result`);

    const book = this.book;
    if (book !== null) {
      const handles = book.rooms[room];
      if (handles !== undefined) handles.result = randomHandle(FHE_TYPE.euint8);
      if (room + 1 < ROOM_COUNT) book.rooms.push(newRoomHandles());
    }

    const nextRoom = room + 1;
    const next = nextRoom < ROOM_COUNT ? roomView(nextRoom, seen[nextRoom]) : null;
    return { room, choice, result: acted.result, next };
  }

  async flip(onStage?: (stage: NightStage) => void): Promise<FlipView> {
    const hidden = this.hidden;
    if (hidden === null) throw new Error("Enter the night before flipping.");
    if (this.moves.length < ROOM_COUNT) throw new Error("Play every room before the flip.");
    await this.pause(this.pacing.flip, onStage);
    const moves = [...this.moves];
    const settled = settleNight(hidden, moves);
    return {
      revealed: { number: hidden.number, deals: hidden.deals, moves },
      owed: settled.owed,
      funded: true,
      chain: null,
    };
  }

  /** Stand-in handles for the values a chain night would hold, in the order they would appear. */
  handles(): HandleBook | null {
    const book = this.book;
    if (book === null) return null;
    return { simulated: true, number: book.number, rooms: book.rooms.map((room) => ({ ...room })) };
  }

  /** What the player has legitimately seen so far, from the rules engine. */
  private seen(): RoomObservation[] {
    if (this.hidden === null) return [];
    return observe(this.hidden, this.moves);
  }

  private async pause(pauses: readonly StagePause[], onStage?: (stage: NightStage) => void): Promise<void> {
    for (const { stage, ms } of pauses) {
      onStage?.(stage);
      if (ms > 0) await this.sleep(ms);
    }
  }
}

function roomView(room: number, seen: RoomObservation | undefined): RoomView {
  if (seen === undefined) throw new Error(`room ${room} was not dealt`);
  return { room, ghostA: seen.ghostA, ghostB: seen.ghostB, boltA: seen.boltA, boltB: seen.boltB };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Stand-in handles
// ---------------------------------------------------------------------------

/**
 * Encrypted type codes as the protocol writes them into the last bytes of a handle. A handle is
 * 21 bytes of hash, an index byte, the chain id in 8 bytes, the type byte and a version byte.
 */
const FHE_TYPE = { ebool: 0, euint8: 2 } as const;

/** Sepolia's chain id, so a stand-in handle reads like a Sepolia one. */
const SEPOLIA_CHAIN_ID = 11155111n;

interface MutableHandleBook {
  readonly number: `0x${string}`;
  readonly rooms: { -readonly [K in keyof RoomHandles]: RoomHandles[K] }[];
}

function newHandleBook(): MutableHandleBook {
  return { number: randomHandle(FHE_TYPE.euint8), rooms: [] };
}

function newRoomHandles(): { -readonly [K in keyof RoomHandles]: RoomHandles[K] } {
  return {
    ghostA: randomHandle(FHE_TYPE.euint8),
    ghostB: randomHandle(FHE_TYPE.euint8),
    boltA: randomHandle(FHE_TYPE.ebool),
    boltB: randomHandle(FHE_TYPE.ebool),
    result: null,
  };
}

function randomHandle(type: number): `0x${string}` {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes.subarray(0, 21));
  bytes[21] = 0xff; // computed in the contract, not an input
  let chainId = SEPOLIA_CHAIN_ID;
  for (let i = 29; i >= 22; i--) {
    bytes[i] = Number(chainId & 0xffn);
    chainId >>= 8n;
  }
  bytes[30] = type;
  bytes[31] = 0;
  let hex = "0x";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex as `0x${string}`;
}
