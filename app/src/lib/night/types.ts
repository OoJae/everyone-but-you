/**
 * The contract between the Night's screens and whatever runs the game underneath.
 *
 * The screens never talk to the chain or to the rules engine directly. They talk to a `NightDriver`:
 * `PracticeDriver` runs the rules engine in the browser with local randomness, and `ChainDriver` plays a
 * real night on Sepolia. Both produce exactly these shapes, so practice mode is the real game minus the
 * chain.
 *
 * Numbers here are raw, 0 to 63, as in the rules engine. Screens show raw + 1.
 */

import type { Choice, RevealedNight, RoomResult } from "@rules";

/** What the player may see the moment a room is dealt. */
export interface RoomView {
  /** 0, 1 or 2. */
  readonly room: number;
  readonly ghostA: number;
  readonly ghostB: number;
  readonly boltA: boolean;
  readonly boltB: boolean;
}

/** What the player learns after acting in a room. */
export interface ActView {
  /** The room just acted in. */
  readonly room: number;
  readonly choice: Choice;
  readonly result: RoomResult;
  /** The next room, or null after the last room. */
  readonly next: RoomView | null;
}

/** Everything opened at the flip, ready for the rules engine's `replayNight`. */
export interface FlipView {
  readonly revealed: RevealedNight;
  /** The amount owed as the contract opened it (practice: as the engine computed it). */
  readonly owed: number;
  /** Whether the escrow actually moved. Always true in practice. */
  readonly funded: boolean;
  /** Where the values came from, for the verify link. Null in practice. */
  readonly chain: ChainRef | null;
}

/** A finished night on chain. */
export interface ChainRef {
  readonly nightId: bigint;
  readonly contract: `0x${string}`;
  /** Transaction hashes in order: enter, then each act. */
  readonly txs: readonly `0x${string}`[];
}

/**
 * Something a driver is waiting on, so the screens can say what is happening during the 10 to 30 seconds a
 * chain step takes. Practice mode may emit them too, briefly, so the rhythm is the same.
 */
export type NightStage =
  | { readonly kind: "funding" }          // topping up the guest key with test ETH and chips
  | { readonly kind: "sealing" }          // encrypting the choice in the browser
  | { readonly kind: "sending" }          // transaction sent, waiting for a block
  | { readonly kind: "dealing" }          // block mined, ghosts being dealt
  | { readonly kind: "decrypting" }       // asking the key network for what the player may see
  | { readonly kind: "opening" }          // night finished, fetching the opened values and their proof
  | { readonly kind: "proving" };         // checking the proof on chain

export interface NightDriver {
  /** "practice" or "chain"; the screens label the table with it. */
  readonly mode: "practice" | "chain";
  /** Starts a night and returns room 0. */
  enter(onStage?: (stage: NightStage) => void): Promise<RoomView>;
  /** Acts in the current room. `call` is raw 0 to 63; only the last room's call scores. */
  act(choice: Choice, call: number, onStage?: (stage: NightStage) => void): Promise<ActView>;
  /** After the last act: opens every hidden value. */
  flip(onStage?: (stage: NightStage) => void): Promise<FlipView>;
}
