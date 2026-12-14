/**
 * The contract between the Duel's screens and whatever runs the table underneath.
 *
 * The screens talk to a `DuelDriver` and never to the chain or the rules engine directly.
 * `PracticeDuelDriver` plays against the house bot in the browser; `ChainDuelDriver` plays a real table
 * on Sepolia with one guest key. Both describe the table the same way: the public facts every seat and
 * every visitor can read (`TableFacts`), plus what this one seat may decrypt (`DuelSnapshot`).
 *
 * Numbers are raw, 0 to 63, as in the rules engine. Screens show raw + 1.
 */
import type { DuelPlay, DuelTable } from "@rules/duel";
import type { Address, Hex } from "viem";

export type DuelStatus = "filling" | "playing" | "settling" | "settled" | "cancelled";

/** `IDuel.Status` in contract order. */
export const DUEL_STATUSES: readonly DuelStatus[] = ["filling", "playing", "settling", "settled", "cancelled"];

/** A table's public facts, as `tableInfo` returns them, with plain numbers and only the seats that exist. */
export interface TableFacts {
  readonly id: bigint;
  /** One entry per seat, in seat order; null for a seat nobody has taken. */
  readonly players: readonly (Address | null)[];
  readonly seats: number;
  readonly filled: number;
  /** Two-seat tables escrow and pay chips; party tables play for points. */
  readonly staked: boolean;
  readonly status: DuelStatus;
  /** The open lap while playing, 0 to 2; 3 once every lap is closed. */
  readonly lap: number;
  /** Seconds since the epoch. */
  readonly openedAt: number;
  /** While filling: when anyone may cancel. While playing: when anyone may close the open lap. */
  readonly deadline: number;
  /** Seats that have sealed a play in the open lap. Bit i is seat i. */
  readonly playedMask: number;
  /** For each closed lap, the seats that played in it. */
  readonly actedMasks: readonly number[];
  /** For each seat, the lap it glanced in, or null. */
  readonly glanceLap: readonly (number | null)[];
  /** For each seat, the seat it showed its number to, or null. */
  readonly showTarget: readonly (number | null)[];
  readonly proven: boolean;
  /** Clear amounts owed per seat, recorded by `proveDuel`. Meaningful only when `proven`. */
  readonly owed: readonly number[];
  /** Meaningful only when `proven` and `staked`. */
  readonly allFunded: boolean;
}

/** What this seat sealed in one lap. The call is unknown after a reload: only the contract may read it. */
export interface MinePlay {
  readonly stay: boolean;
  readonly call: number | null;
}

/** A transaction this page sent or found, with a short label for the screens. */
export interface DuelTxRef {
  readonly label: string;
  readonly hash: Hex;
}

/** Everything one seat knows about its table at one moment. */
export interface DuelSnapshot {
  readonly mode: "practice" | "chain";
  /** Null until a table is opened or loaded. Practice tables have id 0. */
  readonly facts: TableFacts | null;
  /** This seat's index at the table, or null for a visitor who has not sat. */
  readonly me: number | null;
  /** The account behind this seat (the guest key), or null in practice. */
  readonly account: Address | null;
  /** Raw numbers this seat has decrypted, per seat. Its own entry is null unless a Show granted it. */
  readonly numbers: readonly (number | null)[];
  /** The handle of every seat's number, once dealt. Practice handles are stand-ins. */
  readonly numberHandles: readonly (Hex | null)[];
  /** This seat's own number, once another seat showed it. */
  readonly shownToMe: number | null;
  /** This seat's glance bit (is my raw number >= the glance line?), once it glanced. */
  readonly glance: boolean | null;
  /** [lap][seat]: true STAY, false PASS (a seat that did not play passed), null not known yet. */
  readonly stays: readonly (readonly (boolean | null)[])[];
  /** What this seat sealed, by lap. */
  readonly mine: readonly (MinePlay | null)[];
  readonly flip: DuelFlip | null;
  readonly proof: ProofOutcome | null;
  /** This seat's transactions known to the page, oldest first. */
  readonly txs: readonly DuelTxRef[];
  /** True once the table has been read at least once. */
  readonly loaded: boolean;
}

/** Everything opened at the flip, ready for the rules engine's `settleDuel`. */
export interface DuelFlip {
  readonly table: DuelTable;
  /** `owed` per seat as the contract opened it (practice: as the engine computed it). */
  readonly owed: readonly number[];
  /** Whether each escrow moved, on two-seat tables; null on party tables. Practice: all true. */
  readonly funded: readonly boolean[] | null;
  /** Where the values came from. Null in practice. */
  readonly chain: OpenedRef | null;
}

/** The opened values of a settled table with the proof `proveDuel` needs. */
export interface OpenedRef {
  readonly tableId: bigint;
  readonly contract: Address;
  /** `handlesToOpen(id)`, in order. */
  readonly handles: readonly Hex[];
  /** The opened values in the same order, as the key network signed them. */
  readonly words: readonly bigint[];
  readonly abiEncodedCleartexts: Hex;
  readonly decryptionProof: Hex;
}

/** What happened to `proveDuel`. */
export type ProofOutcome =
  | { readonly status: "proven"; readonly txHash: Hex | null }
  | { readonly status: "failed"; readonly message: string };

/** The answer when a seat asks to decrypt its own number. */
export interface OwnAnswer {
  /** True while no Show has granted it: the rule doing its job. */
  readonly refused: boolean;
  /** The refusal as the key network or the SDK worded it, or the value when it was granted. */
  readonly detail: string;
  /** Which layer refused, for the screens. */
  readonly refusedBy: string | null;
}

/** Something a driver is waiting on, so the screens can say what is happening. */
export type DuelStage =
  | { readonly kind: "funding" } // gas from the sponsor, chips from the faucet
  | { readonly kind: "sealing" } // encrypting the play in the browser
  | { readonly kind: "sending"; readonly what: DuelAction } // transaction sent, waiting for a block
  | { readonly kind: "decrypting" } // asking the key network for what this seat may read
  | { readonly kind: "opening" } // public decryption of every hidden value
  | { readonly kind: "proving" }; // proveDuel on chain

export type DuelAction = "open" | "sit" | "play" | "glance" | "show" | "closeLap" | "settle" | "flip" | "prove" | "cancel";

export interface DuelDriver {
  readonly mode: "practice" | "chain";
  /** The seat's knowledge now. The same object until something changes. */
  snapshot(): DuelSnapshot;
  /** Calls `listener` whenever the snapshot changes. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Reads the table again and decrypts whatever this seat has newly been granted. */
  refresh(): Promise<void>;
  /** Opens a table of `seats` and takes seat 0. Resolves to its id. */
  open(seats: number, onStage?: (stage: DuelStage) => void): Promise<bigint>;
  /** Takes the next seat at the loaded table. */
  sit(onStage?: (stage: DuelStage) => void): Promise<void>;
  /** Seals STAY (true) or PASS and a call (raw 0..63; counted in the last lap only). */
  play(stay: boolean, call: number, onStage?: (stage: DuelStage) => void): Promise<void>;
  glance(onStage?: (stage: DuelStage) => void): Promise<void>;
  show(target: number, onStage?: (stage: DuelStage) => void): Promise<void>;
  closeLap(onStage?: (stage: DuelStage) => void): Promise<void>;
  settle(onStage?: (stage: DuelStage) => void): Promise<void>;
  /** After settle: opens every hidden value. */
  flip(onStage?: (stage: DuelStage) => void): Promise<DuelFlip>;
  /** Checks the opened values on chain with `proveDuel`. */
  prove(onStage?: (stage: DuelStage) => void): Promise<ProofOutcome>;
  cancel(onStage?: (stage: DuelStage) => void): Promise<void>;
  /** Really asks to decrypt this seat's own number, to show the refusal. Never throws for a refusal. */
  askOwn(): Promise<OwnAnswer>;
}

/** Re-exported so screens import table shapes from one place. */
export type { DuelPlay, DuelTable };
