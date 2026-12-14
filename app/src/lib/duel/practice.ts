/**
 * Practice: the Duel against the house bot, entirely in the browser on the rules engine.
 *
 * The human takes seat 0 and the house fills every other seat. Numbers are drawn locally with the
 * browser's cryptographic randomness (`drawDuel`); the house seals its play the moment each lap opens
 * (`botPlay`, from what it can see: every number but its own), so a lap closes as soon as the human
 * plays. The table settles with `settleDuel`, exactly as the verify page replays a chain table.
 *
 * The house never glances and never shows. Practice handles are stand-ins shaped like Sepolia's;
 * nothing here is encrypted, and the screens say so.
 */
import {
  DUEL,
  botPlay,
  drawDuel,
  glanceBit,
  settleDuel,
  type DuelPlay,
  type DuelRules,
} from "@rules/duel";
import type { Address, Hex } from "viem";
import { emptySnapshot, SnapshotStore } from "./store.ts";
import type {
  DuelDriver,
  DuelFlip,
  DuelSnapshot,
  DuelStage,
  DuelStatus,
  OwnAnswer,
  ProofOutcome,
  TableFacts,
} from "./types.ts";

/** A source of uniform integers: returns 0 to range - 1. */
export type Draw = (range: number) => number;

interface StagePause {
  readonly stage: DuelStage;
  readonly ms: number;
}

/** Milliseconds spent in each stage, so practice keeps the rhythm of a chain table. Zero for tests. */
export interface DuelPacing {
  readonly open: readonly StagePause[];
  readonly play: readonly StagePause[];
  readonly glance: readonly StagePause[];
  readonly show: readonly StagePause[];
  readonly settle: readonly StagePause[];
  readonly flip: readonly StagePause[];
}

export const DUEL_PRACTICE_PACING: DuelPacing = {
  open: [
    { stage: { kind: "sending", what: "open" }, ms: 450 },
    { stage: { kind: "decrypting" }, ms: 450 },
  ],
  play: [
    { stage: { kind: "sealing" }, ms: 400 },
    { stage: { kind: "sending", what: "play" }, ms: 450 },
    { stage: { kind: "decrypting" }, ms: 350 },
  ],
  glance: [
    { stage: { kind: "sending", what: "glance" }, ms: 400 },
    { stage: { kind: "decrypting" }, ms: 300 },
  ],
  show: [{ stage: { kind: "sending", what: "show" }, ms: 400 }],
  settle: [{ stage: { kind: "sending", what: "settle" }, ms: 500 }],
  flip: [{ stage: { kind: "opening" }, ms: 700 }],
};

export const NO_DUEL_PACING: DuelPacing = { open: [], play: [], glance: [], show: [], settle: [], flip: [] };

/** Uniform integers from `crypto.getRandomValues`, with rejection so any range is exactly uniform. */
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

export interface PracticeDuelOptions {
  readonly draw?: Draw;
  readonly pacing?: DuelPacing;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly rules?: DuelRules;
}

/** Stand-in accounts for the practice seats; never used on chain. */
function practiceAccount(seat: number): Address {
  return `0x${(seat + 1).toString(16).padStart(40, "0")}` as Address;
}

/** The Duel against the house, with no chain. One driver plays one table. */
export class PracticeDuelDriver implements DuelDriver {
  readonly mode = "practice" as const;

  readonly #draw: Draw;
  readonly #pacing: DuelPacing;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #rules: DuelRules;
  readonly #store = new SnapshotStore(emptySnapshot("practice"));

  #numbers: number[] = [];
  /** [lap][seat] */
  #plays: (DuelPlay | null)[][] = [];
  #glanceLap: (number | null)[] = [];
  #showTarget: (number | null)[] = [];
  #lap = 0;
  #status: DuelStatus = "filling";
  #seats = 0;
  #acted: number[] = [0, 0, 0];
  #handles: Hex[] = [];
  #flip: DuelFlip | null = null;

  constructor(options: PracticeDuelOptions = {}) {
    this.#draw = options.draw ?? cryptoDraw;
    this.#pacing = options.pacing ?? DUEL_PRACTICE_PACING;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#rules = options.rules ?? DUEL;
  }

  snapshot(): DuelSnapshot {
    return this.#store.get();
  }

  subscribe(listener: () => void): () => void {
    return this.#store.subscribe(listener);
  }

  async refresh(): Promise<void> {
    // Nothing changes behind the page's back in practice.
  }

  async open(seats: number, onStage?: (stage: DuelStage) => void): Promise<bigint> {
    if (this.#seats !== 0) throw new Error("This practice table is already open.");
    if (!Number.isInteger(seats) || seats < this.#rules.minSeats || seats > this.#rules.maxSeats) {
      throw new RangeError(`A table has ${this.#rules.minSeats} to ${this.#rules.maxSeats} seats, not ${seats}.`);
    }
    await this.#pause(this.#pacing.open, onStage);
    this.#seats = seats;
    this.#numbers = drawDuel(seats, this.#draw);
    this.#plays = Array.from({ length: this.#rules.lapCount }, () => new Array<DuelPlay | null>(seats).fill(null));
    this.#glanceLap = new Array<number | null>(seats).fill(null);
    this.#showTarget = new Array<number | null>(seats).fill(null);
    this.#handles = Array.from({ length: seats }, () => standInHandle(FHE_TYPE.euint8));
    this.#status = "playing";
    this.#lap = 0;
    this.#housePlays();
    this.#publish({ txs: [] });
    return 0n;
  }

  async sit(): Promise<void> {
    throw new Error("A practice table is full the moment it opens: the house takes every other seat.");
  }

  async play(stay: boolean, call: number, onStage?: (stage: DuelStage) => void): Promise<void> {
    this.#requirePlaying();
    if (!Number.isInteger(call) || call < 0 || call >= this.#rules.numberCount) {
      throw new RangeError(`A call is 0 to ${this.#rules.numberCount - 1}, got ${call}.`);
    }
    const row = this.#plays[this.#lap] as (DuelPlay | null)[];
    if (row[0] !== null) throw new Error(`You already sealed your play for lap ${this.#lap + 1}.`);
    await this.#pause(this.#pacing.play, onStage);
    row[0] = { stay, call: this.#lap === this.#rules.lapCount - 1 ? call : 0 };
    const mine = [...this.snapshot().mine];
    mine[this.#lap] = { stay, call };
    this.#closeLap();
    this.#publish({ mine });
  }

  async glance(onStage?: (stage: DuelStage) => void): Promise<void> {
    this.#requirePlaying();
    if (this.#glanceLap[0] !== null) throw new Error("You have already used your glance.");
    await this.#pause(this.#pacing.glance, onStage);
    this.#glanceLap[0] = this.#lap;
    this.#publish({ glance: glanceBit(this.#numbers[0] as number, this.#rules) });
  }

  async show(target: number, onStage?: (stage: DuelStage) => void): Promise<void> {
    this.#requirePlaying();
    if (this.#showTarget[0] !== null) throw new Error("You have already used your Show.");
    if (!Number.isInteger(target) || target <= 0 || target >= this.#seats) {
      throw new RangeError(`Seat ${target + 1} is not another seat at this table.`);
    }
    await this.#pause(this.#pacing.show, onStage);
    this.#showTarget[0] = target;
    this.#publish({});
  }

  /** Closes the open lap now; the human, if it has not played, passes. */
  async closeLap(): Promise<void> {
    this.#requirePlaying();
    this.#closeLap();
    this.#publish({});
  }

  async settle(onStage?: (stage: DuelStage) => void): Promise<void> {
    if (this.#status !== "settling") throw new Error("The table is not waiting to be settled.");
    await this.#pause(this.#pacing.settle, onStage);
    this.#status = "settled";
    this.#publish({});
  }

  async flip(onStage?: (stage: DuelStage) => void): Promise<DuelFlip> {
    if (this.#flip !== null) return this.#flip;
    if (this.#status !== "settled") throw new Error("Settle the table before the flip.");
    await this.#pause(this.#pacing.flip, onStage);
    const table = {
      seats: this.#seats,
      numbers: [...this.#numbers],
      plays: this.#plays.map((row) => row.map((play) => (play === null ? null : { ...play }))),
      glanceLap: [...this.#glanceLap],
    };
    const settled = settleDuel(table, this.#rules);
    this.#flip = {
      table,
      owed: settled.owed,
      funded: this.#seats === 2 ? new Array<boolean>(this.#seats).fill(true) : null,
      chain: null,
    };
    this.#publish({ flip: this.#flip });
    return this.#flip;
  }

  async prove(): Promise<ProofOutcome> {
    return { status: "failed", message: "A practice table is not on chain, so there is nothing to prove." };
  }

  async cancel(): Promise<void> {
    throw new Error("A practice table cannot be cancelled: start another one instead.");
  }

  async askOwn(): Promise<OwnAnswer> {
    return {
      refused: true,
      detail:
        "In practice nothing is encrypted. On Sepolia this button really asks the key network, and it refuses: your number is on every other seat's access list and not on yours.",
      refusedBy: null,
    };
  }

  /** The house seals its play for the open lap from every number but its own. */
  #housePlays(): void {
    const row = this.#plays[this.#lap] as (DuelPlay | null)[];
    for (let seat = 1; seat < this.#seats; seat += 1) {
      const seen = this.#numbers.filter((_, other) => other !== seat);
      const play = botPlay(this.#lap, seen, this.#rules);
      row[seat] = { stay: play.stay, call: this.#lap === this.#rules.lapCount - 1 ? play.call : 0 };
    }
  }

  #closeLap(): void {
    const row = this.#plays[this.#lap] as (DuelPlay | null)[];
    let mask = 0;
    row.forEach((play, seat) => {
      if (play !== null) mask |= 1 << seat;
    });
    this.#acted[this.#lap] = mask;
    this.#lap += 1;
    if (this.#lap >= this.#rules.lapCount) {
      this.#status = "settling";
    } else {
      this.#housePlays();
    }
  }

  #requirePlaying(): void {
    if (this.#status !== "playing") throw new Error("The table is not being played.");
  }

  #facts(): TableFacts {
    const row = this.#status === "playing" ? (this.#plays[this.#lap] ?? []) : [];
    let playedMask = 0;
    row.forEach((play, seat) => {
      if (play !== null) playedMask |= 1 << seat;
    });
    return {
      id: 0n,
      players: Array.from({ length: this.#seats }, (_, seat) => practiceAccount(seat)),
      seats: this.#seats,
      filled: this.#seats,
      staked: this.#seats === 2,
      status: this.#status,
      lap: this.#lap,
      openedAt: 0,
      deadline: 0,
      playedMask,
      actedMasks: [...this.#acted],
      glanceLap: [...this.#glanceLap],
      showTarget: [...this.#showTarget],
      proven: false,
      owed: new Array<number>(this.#seats).fill(0),
      allFunded: true,
    };
  }

  /** What seat 0 may know: every other number, and every choice of a closed lap. */
  #publish(extra: Partial<DuelSnapshot>): void {
    const facts = this.#facts();
    const stays = this.#plays.map((row, lap) =>
      lap < this.#lap ? row.map((play) => play !== null && play.stay) : row.map(() => null),
    );
    this.#store.update({
      facts,
      me: 0,
      numbers: this.#numbers.map((number, seat) => (seat === 0 ? null : number)),
      numberHandles: [...this.#handles],
      stays,
      loaded: true,
      ...extra,
    });
  }

  async #pause(pauses: readonly StagePause[], onStage?: (stage: DuelStage) => void): Promise<void> {
    for (const { stage, ms } of pauses) {
      onStage?.(stage);
      if (ms > 0) await this.#sleep(ms);
    }
  }
}

/** Encrypted type codes as the protocol writes them into a handle's 31st byte. */
const FHE_TYPE = { ebool: 0, euint8: 2 } as const;

/** A handle shaped like a Sepolia one: 21 random bytes, an index byte, the chain id, the type, a version. */
function standInHandle(type: number): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes.subarray(0, 21));
  bytes[21] = 0xff;
  let chainId = 11155111n;
  for (let i = 29; i >= 22; i -= 1) {
    bytes[i] = Number(chainId & 0xffn);
    chainId >>= 8n;
  }
  bytes[30] = type;
  bytes[31] = 0;
  let hex = "0x";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex as Hex;
}
