/**
 * ChainDriver: the Night played on chain with the browser's guest key.
 *
 * One `enter` and three `act` transactions, each sent with an explicit gas limit and explicit fees,
 * then the flip: every hidden value opened by the key network with its proof, and the proof checked
 * on chain by `proveNight`. The screens only see `NightDriver`; this file is the only one that knows
 * the night is on chain.
 *
 * Confidentiality: the player's number is never requested. Each step decrypts only what the access
 * list grants the guest (the ghosts' numbers and bolt flags of a dealt room, the result of a room
 * acted in), in one user-decryption request per step. Decrypted values live in this object's memory
 * and nowhere else: nothing is written to storage, and a reload rebuilds them from the chain.
 *
 * Failure: reads, relayer requests and rebroadcasts are retried with backoff (retry.ts, tx.ts). A
 * transaction is never signed twice for one step. After any failure the driver re-reads the night
 * from the chain before its next step, so a move that landed despite an error is never sent again.
 */
import { ESCROW, type Choice } from "@rules";
import { BaseError, parseEventLogs, type Address, type Hex, type TransactionReceipt } from "viem";
import { publicClient } from "../chain.ts";
import { deployed, missingContracts, NIGHT_GAS } from "../contracts.ts";
import { FeeTooHighError, maxTxCost } from "../feeMath.ts";
import {
  decryptPrivate,
  DecryptRefusedError,
  encryptInputs,
  warmUpFhe,
  type Cleartext,
  type HandleRef,
} from "../fhe/index.ts";
import { ensureFunded, FundRequestError } from "../fund.ts";
import type { Guest } from "../guest.ts";
import { isTransientError, withRetry, type RetryOptions } from "../retry.ts";
import { formatRevert, revertOf } from "../revert.ts";
import {
  currentFees,
  InsufficientFundsError,
  sendTx,
  TxNotConfirmedError,
  TxRevertedError,
  type TxResult,
} from "../tx.ts";
import {
  findNightTxs,
  openNight,
  playTxs,
  readNightFacts,
  readNightInProgress,
  readNumberHandle,
  readRoomHandles,
  sendProveNight,
  ZERO_HANDLE,
  type NightFacts,
  type OpenedNight,
  type RoomHandles,
} from "./onchain.ts";
import { choiceFromResult, roomResultFromCode } from "./opened.ts";
import type { ActView, FlipView, NightDriver, NightStage, RoomView } from "./types.ts";
// Types only: the optional driver capabilities the screens look for (handles, mirror, played).
import type { HandleBook, HandleSource, MirrorAnswer, MirrorSource, PlayedRoom, ResumeSource } from "./useNight.ts";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type NightChainErrorCode =
  | "NOT_CONFIGURED"
  | "BUSY"
  | "NO_NIGHT"
  | "NIGHT_NOT_OVER"
  | "NO_GAS"
  | "OUT_OF_CHIPS"
  | "FEE_TOO_HIGH"
  | "SPONSOR"
  | "REFUSED"
  | "REVERTED"
  | "NOT_CONFIRMED"
  | "NETWORK"
  | "UNEXPECTED";

export type NightStep = "prepare" | "enter" | "act" | "flip" | "prove";

/**
 * Everything the driver throws. `message` is a sentence for the player; `cause` keeps the raw error
 * for the console and for anyone who wants the details.
 */
export class NightChainError extends Error {
  readonly code: NightChainErrorCode;
  readonly step: NightStep;
  /** The transaction involved, when one was sent. */
  readonly txHash: Hex | undefined;
  /** True when trying the same step again may work. */
  readonly retryable: boolean;

  constructor(
    code: NightChainErrorCode,
    step: NightStep,
    message: string,
    options?: { cause?: unknown; txHash?: Hex; retryable?: boolean },
  ) {
    super(message, { cause: options?.cause });
    this.name = "NightChainError";
    this.code = code;
    this.step = step;
    this.txHash = options?.txHash;
    this.retryable = options?.retryable ?? false;
  }
}

/** Sentences for the contracts' own refusals. */
function revertSentence(name: string, args: readonly unknown[]): string | undefined {
  switch (name) {
    case "NightInProgress":
      return "This guest already has a night in progress. Reload the page to pick it up where it stopped.";
    case "NoNightInProgress":
      return "This guest has no night in progress: it may have been finished by expiry. Start a new night.";
    case "NightAlreadyFinished":
      return "This night is already over.";
    case "UnknownNight":
      return "There is no night with that number.";
    case "NightNotFinished":
      return "The night is not over yet, so its values are not open.";
    case "NightAlreadyProven":
      return "This night has already been proven on chain.";
    case "ReplayMismatch":
      return `The contract's own replay of the opened values gives ${String(args[2])} chips, not the ${String(args[1])} it opened.`;
    case "InvalidKMSSignatures":
    case "KMSInvalidSigner":
    case "KMSSignatureThresholdNotReached":
      return "The key network's signatures do not cover these values.";
    case "DripTooSoon": {
      const at = typeof args[1] === "bigint" ? new Date(Number(args[1]) * 1000).toLocaleString() : "tomorrow";
      return `The faucet already gave this guest chips today. More from ${at}.`;
    }
    default:
      return undefined;
  }
}

/** Turns anything thrown during a step into a `NightChainError` with a sentence a player can read. */
export function toNightChainError(error: unknown, step: NightStep): NightChainError {
  if (error instanceof NightChainError) return error;
  const options = { cause: error };

  if (error instanceof InsufficientFundsError) {
    return new NightChainError(
      "NO_GAS",
      step,
      "The guest key has run out of test ETH for gas, and the sponsor could not top it up. Try again later.",
      options,
    );
  }
  if (error instanceof FeeTooHighError) return new NightChainError("FEE_TOO_HIGH", step, error.message, options);
  if (error instanceof FundRequestError) {
    return new NightChainError("SPONSOR", step, `The gas sponsor said no: ${error.message}`, options);
  }
  if (error instanceof DecryptRefusedError) {
    return new NightChainError(
      "REFUSED",
      step,
      `The key network refused a decryption this guest should be allowed: ${error.networkMessage}`,
      options,
    );
  }
  if (error instanceof TxNotConfirmedError) {
    return new NightChainError(
      "NOT_CONFIRMED",
      step,
      "The transaction was sent but no block has included it yet. Try again in a minute: the night picks up from wherever the chain says it is.",
      { ...options, txHash: error.hash, retryable: true },
    );
  }
  if (error instanceof TxRevertedError) {
    const outOfGas = error.receipt.gasUsed > 0n && step !== "prove";
    return new NightChainError(
      "REVERTED",
      step,
      `The transaction was mined and reverted${outOfGas ? " (it may have run out of gas)" : ""}.`,
      { ...options, txHash: error.hash },
    );
  }
  const revert = revertOf(error);
  if (revert !== null) {
    return new NightChainError(
      "REVERTED",
      step,
      revertSentence(revert.name, revert.args) ?? `The contract refused: ${formatRevert(revert)}.`,
      options,
    );
  }
  if (isTransientError(error)) {
    return new NightChainError(
      "NETWORK",
      step,
      "Sepolia or the key network did not answer after several tries. Check the connection and try again.",
      { ...options, retryable: true },
    );
  }
  const detail = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
  return new NightChainError("UNEXPECTED", step, `Something went wrong: ${detail}`, options);
}

// ---------------------------------------------------------------------------
// Decryption helpers
// ---------------------------------------------------------------------------

/**
 * Patience for decrypting handles a transaction has just produced: the key network answers once the
 * ciphertexts exist, and a read endpoint one block behind can still answer "not allowed".
 */
const FRESH_HANDLES_RETRY: RetryOptions = {
  attempts: 6,
  baseDelayMs: 1_500,
  maxDelayMs: 10_000,
  isTransient: (error) =>
    isTransientError(error) ||
    (error instanceof DecryptRefusedError && error.kind === "private") ||
    (error instanceof Error && /not (yet )?(ready|available|found)|no ciphertext/i.test(error.message)),
};

function asNumber(value: Cleartext | undefined, what: string): number {
  if (typeof value !== "bigint") throw new Error(`The key network returned no number for ${what}.`);
  return Number(value);
}

function asBoolean(value: Cleartext | undefined, what: string): boolean {
  if (typeof value !== "boolean") throw new Error(`The key network returned no flag for ${what}.`);
  return value;
}

/** A room's handles as dealt, before the player acted in it. */
function dealtHandles(handles: Pick<RoomHandles, "ghostA" | "ghostB" | "boltA" | "boltB">): RoomHandles {
  return { ghostA: handles.ghostA, ghostB: handles.ghostB, boltA: handles.boltA, boltB: handles.boltB, result: ZERO_HANDLE };
}

function roomView(room: number, handles: Pick<RoomHandles, "ghostA" | "ghostB" | "boltA" | "boltB">, values: Readonly<Record<Hex, Cleartext>>): RoomView {
  return {
    room,
    ghostA: asNumber(values[handles.ghostA], `room ${room} ghost A`),
    ghostB: asNumber(values[handles.ghostB], `room ${room} ghost B`),
    boltA: asBoolean(values[handles.boltA], `room ${room} bolt A`),
    boltB: asBoolean(values[handles.boltB], `room ${room} bolt B`),
  };
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

/** The Night's events in a receipt, ignoring logs from the ledger and the token. */
function nightEvents(receipt: TransactionReceipt, address: Address) {
  const own = receipt.logs.filter((log) => log.address.toLowerCase() === address.toLowerCase());
  return parseEventLogs({ abi: deployed("night").abi, logs: own });
}

// ---------------------------------------------------------------------------
// The driver
// ---------------------------------------------------------------------------

/** What happened to `proveNight` at the last flip. */
export type ProofOutcome =
  | { readonly status: "proven"; readonly txHash: Hex }
  | { readonly status: "already"; readonly txHash: null }
  | { readonly status: "failed"; readonly error: NightChainError };

/** A night this guest left unfinished, as the chain records it. Nothing is decrypted to know this. */
export interface ResumableNight {
  readonly nightId: bigint;
  /** The room waiting for the player's move. */
  readonly room: number;
  /** Seconds since the epoch of the last move; anyone may expire the night ten minutes after it. */
  readonly lastActionAt: number;
}

export class ChainDriver implements NightDriver, HandleSource, MirrorSource, ResumeSource {
  readonly mode = "chain" as const;
  readonly guest: Guest;

  #busy = false;
  /** Set after any failure: the next step re-reads the night from the chain before doing anything. */
  #stale = false;
  #nightId: bigint | null = null;
  #current: RoomView | null = null;
  #history: ActView[] = [];
  /** Every room dealt so far, by room, as the player saw it. */
  #views: RoomView[] = [];
  /** The handles behind each dealt room, by room. `result` is zero until the player acted there. */
  #roomHandles: RoomHandles[] = [];
  /** The handle of the player's number, which no account may decrypt until the night is over. */
  #number: Hex | null = null;
  /** The calls sent from this page, by room. Unknown for rooms played before a reload: they are sealed. */
  #calls: (number | undefined)[] = [];
  #txs: Hex[] = [];
  #finished = false;
  #flip: FlipView | null = null;
  #proof: ProofOutcome | null = null;
  /** Chips in the guest's ledger balance as this page last knew them. Null until first decrypted. */
  #chips: number | null = null;
  #chipUnits: bigint | null = null;

  constructor(guest: Guest) {
    this.guest = guest;
  }

  /** The night being played or last played in this page, if any. */
  get nightId(): bigint | null {
    return this.#nightId;
  }

  /** The room waiting for a move, or null when there is none. */
  get current(): RoomView | null {
    return this.#current;
  }

  /** The rooms acted in so far in the current night, in order. Rebuilt from the chain on resume. */
  get history(): readonly ActView[] {
    return this.#history;
  }

  /** Transactions of the current night known to this page: enter, then each act. */
  get txs(): readonly Hex[] {
    return this.#txs;
  }

  /** The chips this page believes the guest holds, or null when it has not looked yet. */
  get chips(): number | null {
    return this.#chips;
  }

  /** What happened to the on-chain proof at the last flip. */
  get proof(): ProofOutcome | null {
    return this.#proof;
  }

  /** Starts the slow one-time work (the FHE runtime, the encryption key, the permit) in the background. */
  warmUp(): Promise<void> {
    const night = deployed("night").address;
    const ledger = deployed("chipLedger").address;
    return warmUpFhe(this.guest, { contractAddresses: [night, ledger], encryption: true });
  }

  /**
   * Why this driver cannot play, or null when nothing stands in the way. Reads only: the network
   * answers, the Night has code, and the ledger lets it escrow.
   */
  async check(): Promise<string | null> {
    const missing = missingContracts(["night", "chipLedger", "faucet"]);
    if (missing.length > 0) return "The Night is not deployed on this network yet, so only practice is open.";
    const night = deployed("night");
    const ledger = deployed("chipLedger");
    try {
      const [chainId, code, isTable] = await withRetry(() =>
        Promise.all([
          publicClient.getChainId(),
          publicClient.getCode({ address: night.address }),
          publicClient.readContract({ ...ledger, functionName: "isTable", args: [night.address] }),
        ]),
      );
      if (chainId !== publicClient.chain.id) {
        return `The network answered as chain ${chainId}, not ${publicClient.chain.id}. Check the RPC settings.`;
      }
      if (code === undefined || code === "0x") return "There is no Night contract at the configured address.";
      if (!isTable) return "The Night is not registered with the chip ledger yet, so it cannot take a stake.";
      return null;
    } catch {
      return "Sepolia is not answering right now, so only practice is open.";
    }
  }

  /** The night this guest left unfinished, without decrypting anything. */
  async resumable(): Promise<ResumableNight | null> {
    const id = await readNightInProgress(this.guest.address);
    if (id === 0n) return null;
    const facts = await readNightFacts(id);
    return { nightId: id, room: facts.acted, lastActionAt: facts.lastActionAt };
  }

  // -------------------------------------------------------------------------
  // Optional capabilities the screens look for (see useNight.ts)
  // -------------------------------------------------------------------------

  /** The handles behind the current night so far: what the chain holds where the player sees numbers. */
  handles(): HandleBook | null {
    if (this.#nightId === null) return null;
    return {
      simulated: false,
      number: this.#number,
      rooms: this.#roomHandles.map((room) => ({
        ghostA: room.ghostA,
        ghostB: room.ghostB,
        boltA: room.boltA,
        boltB: room.boltB,
        result: room.result === ZERO_HANDLE ? null : room.result,
      })),
    };
  }

  /** Every room of the current night dealt so far, oldest first, with the choice and result once acted. */
  played(): readonly PlayedRoom[] {
    return this.#views.map((view, room) => {
      const acted = this.#history[room];
      if (acted === undefined) return { view };
      const call = this.#calls[room];
      return call === undefined
        ? { view, choice: acted.choice, result: acted.result }
        : { view, choice: acted.choice, call, result: acted.result };
    });
  }

  /**
   * Really asks to decrypt the player's own number, to show the refusal. Nothing changes on chain and
   * nothing is signed but the guest's decryption permit. Never throws for a refusal: that is the answer.
   */
  async mirror(): Promise<MirrorAnswer> {
    const night = deployed("night").address;
    try {
      let handle = this.#number;
      if (handle === null) {
        const id = this.#nightId ?? (await readNightInProgress(this.guest.address));
        if (id === 0n) {
          return { refused: true, reason: "there is no night in progress, so there is no number to read yet." };
        }
        handle = await readNumberHandle(id);
      }
      const values = await withRetry(() => decryptPrivate(this.guest, [{ handle, contractAddress: night }]));
      const value = values[handle];
      // Unreachable while the access list is empty. Reported as it is rather than hidden if it ever happens.
      return { refused: false, reason: `the key network answered ${typeof value === "bigint" ? Number(value) + 1 : String(value)}.` };
    } catch (error) {
      if (error instanceof DecryptRefusedError) {
        return { refused: true, reason: `${error.networkMessage} (refused by ${error.refusedBy}).` };
      }
      throw toNightChainError(error, "act");
    }
  }

  // -------------------------------------------------------------------------
  // NightDriver
  // -------------------------------------------------------------------------

  /**
   * Starts a night and returns room 0. When the guest already has a night in progress (a reload, a
   * second tab, a step that failed after its transaction landed) it continues that night instead and
   * returns the room waiting for a move; `history` then holds the rooms already played.
   */
  enter(onStage?: (stage: NightStage) => void): Promise<RoomView> {
    return this.#exclusive("enter", async () => {
      const stage = safeStage(onStage);
      const resumed = await this.#resume(stage);
      if (resumed !== null) return resumed;

      await this.#prepare(stage);

      const night = deployed("night");
      stage({ kind: "sending" });
      const tx = await sendTx({ guest: this.guest, ...night, functionName: "enter", args: [], gas: NIGHT_GAS.enter });

      stage({ kind: "dealing" });
      const events = nightEvents(tx.receipt, night.address);
      const opened = events.find((event) => event.eventName === "NightOpened");
      const id = opened?.eventName === "NightOpened" ? opened.args.id : await readNightInProgress(this.guest.address);
      if (id === 0n) throw new Error("The enter transaction was mined but opened no night.");

      this.#startNight(id, tx.hash);
      if (this.#chips !== null) this.#chips -= ESCROW;
      this.#number = opened?.eventName === "NightOpened" ? opened.args.number : await readNumberHandle(id);

      const dealt = events.find((event) => event.eventName === "RoomDealt" && event.args.room === 0);
      const handles = dealt?.eventName === "RoomDealt" ? dealt.args : await readRoomHandles(id, 0);
      this.#roomHandles[0] = dealtHandles(handles);

      stage({ kind: "decrypting" });
      const values = await this.#decryptFresh([handles.ghostA, handles.ghostB, handles.boltA, handles.boltB]);
      this.#current = roomView(0, handles, values);
      this.#views[0] = this.#current;
      return this.#current;
    });
  }

  /**
   * Seals the choice and the call in one encrypted input, sends `act`, and decrypts this room's
   * result together with the next room in one request. If an earlier attempt at this same move landed
   * despite an error, returns what that move did instead of sending another.
   */
  act(choice: Choice, call: number, onStage?: (stage: NightStage) => void): Promise<ActView> {
    return this.#exclusive("act", async () => {
      if (choice !== "stay" && choice !== "pass") throw new RangeError(`A choice is "stay" or "pass", got ${String(choice)}.`);
      if (!Number.isInteger(call) || call < 0 || call > 63) throw new RangeError(`A call is 0 to 63, got ${call}.`);
      const stage = safeStage(onStage);

      const expectedRoom = this.#current?.room;
      if (this.#stale) await this.#reloadFromChain(stage);
      if (expectedRoom !== undefined) {
        const landed = this.#history[expectedRoom];
        if (landed !== undefined) return landed;
      }

      const id = this.#nightId;
      const current = this.#current;
      if (id !== null && current === null && this.#finished) {
        throw new NightChainError(
          "NO_NIGHT",
          "act",
          `Night #${id} is already over (a night left idle for ten minutes can be expired by anyone). Its values are open at /verify/${id}.`,
        );
      }
      if (id === null || current === null) {
        throw new NightChainError("NO_NIGHT", "act", "There is no room waiting for a move. Start a night first.");
      }
      const room = current.room;
      const night = deployed("night");

      stage({ kind: "sealing" });
      const sealed = await withRetry(() =>
        encryptInputs(this.guest, night.address, [
          { type: "ebool", value: choice === "stay" },
          { type: "euint8", value: BigInt(call) },
        ]),
      );
      const [stayHandle, callHandle] = sealed.handles;
      if (stayHandle === undefined || callHandle === undefined) throw new Error("Encryption returned fewer than two handles.");

      stage({ kind: "sending" });
      const last = room === 2;
      const tx = await sendTx({
        guest: this.guest,
        ...night,
        functionName: "act",
        args: [stayHandle, callHandle, sealed.inputProof],
        gas: last ? NIGHT_GAS.actLast : NIGHT_GAS.act,
      });
      this.#txs.push(tx.hash);
      this.#calls[room] = call;

      if (!last) stage({ kind: "dealing" });
      const events = nightEvents(tx.receipt, night.address);
      const acted = events.find((event) => event.eventName === "Acted" && event.args.room === room);
      const resultHandle = acted?.eventName === "Acted" ? acted.args.result : (await readRoomHandles(id, room)).result;

      let nextHandles: Pick<RoomHandles, "ghostA" | "ghostB" | "boltA" | "boltB"> | null = null;
      if (!last) {
        const dealt = events.find((event) => event.eventName === "RoomDealt" && event.args.room === room + 1);
        nextHandles = dealt?.eventName === "RoomDealt" ? dealt.args : await readRoomHandles(id, room + 1);
      }

      stage({ kind: "decrypting" });
      const wanted = [resultHandle];
      if (nextHandles !== null) wanted.push(nextHandles.ghostA, nextHandles.ghostB, nextHandles.boltA, nextHandles.boltB);
      const values = await this.#decryptFresh(wanted);

      const result = roomResultFromCode(asNumber(values[resultHandle], `room ${room} result`));
      const next = nextHandles === null ? null : roomView(room + 1, nextHandles, values);
      const view: ActView = { room, choice, result, next };

      const playedRoom = this.#roomHandles[room];
      if (playedRoom !== undefined) this.#roomHandles[room] = { ...playedRoom, result: resultHandle };
      if (nextHandles !== null) this.#roomHandles[room + 1] = dealtHandles(nextHandles);
      if (next !== null) this.#views[room + 1] = next;
      this.#history[room] = view;
      this.#current = next;
      if (last) this.#finished = events.some((event) => event.eventName === "NightFinished") || this.#finished;
      return view;
    });
  }

  /**
   * Opens the finished night: reads the 21 handles and the public counters, fetches every value from
   * the key network with its proof, and checks the proof on chain with `proveNight`. A failed proof
   * does not fail the flip (the values and their signatures are still valid and the verify page can
   * prove the night later); `proof` says what happened.
   */
  flip(onStage?: (stage: NightStage) => void): Promise<FlipView> {
    return this.#exclusive("flip", async () => {
      if (this.#flip !== null) return this.#flip;
      const stage = safeStage(onStage);
      const id = this.#nightId;
      if (id === null) throw new NightChainError("NO_NIGHT", "flip", "There is no night to open.");

      stage({ kind: "opening" });
      let opened: OpenedNight;
      try {
        opened = await openNight(id, this.guest);
      } catch (error) {
        if (error instanceof Error && error.name === "NightNotOpenError") {
          throw new NightChainError("NIGHT_NOT_OVER", "flip", "The night is not over yet: act in every room first.", {
            cause: error,
          });
        }
        throw error;
      }
      this.#finished = true;

      stage({ kind: "proving" });
      this.#proof = await this.#prove(opened);
      if (this.#chips !== null && opened.funded) this.#chips += opened.owed;

      const night = deployed("night");
      let txs = this.#txs;
      if (txs.length < 1 + opened.facts.acted) {
        const found = await findNightTxs(id);
        if (found.complete) txs = playTxs(found);
      }
      this.#flip = {
        revealed: opened.revealed,
        owed: opened.owed,
        funded: opened.funded,
        chain: { nightId: id, contract: night.address, txs: [...txs] },
      };
      return this.#flip;
    });
  }

  // -------------------------------------------------------------------------
  // Steps
  // -------------------------------------------------------------------------

  async #exclusive<T>(step: NightStep, task: () => Promise<T>): Promise<T> {
    if (this.#busy) {
      throw new NightChainError("BUSY", step, "The last step is still running. Wait for it to finish.");
    }
    this.#busy = true;
    try {
      return await task();
    } catch (error) {
      if (step === "enter" || step === "act") this.#stale = true;
      throw toNightChainError(error, step);
    } finally {
      this.#busy = false;
    }
  }

  #startNight(id: bigint, enterTx: Hex | null): void {
    this.#nightId = id;
    this.#current = null;
    this.#history = [];
    this.#views = [];
    this.#roomHandles = [];
    this.#number = null;
    this.#calls = [];
    this.#txs = enterTx === null ? [] : [enterTx];
    this.#finished = false;
    this.#flip = null;
    this.#proof = null;
  }

  /** Continues the night in memory or on chain, if there is one waiting for a move. */
  async #resume(stage: (stage: NightStage) => void): Promise<RoomView | null> {
    if (!this.#stale && !this.#finished && this.#current !== null) return this.#current;
    const id = await readNightInProgress(this.guest.address);
    if (id === 0n) {
      this.#stale = false;
      return null;
    }
    await this.#load(id, stage);
    if (this.#current === null) {
      throw new Error(`Night ${id} is in progress but has no room waiting for a move.`);
    }
    return this.#current;
  }

  /** After a failure: rebuilds the current night from the chain, whatever this page thought. */
  async #reloadFromChain(stage: (stage: NightStage) => void): Promise<void> {
    const id = this.#nightId ?? (await readNightInProgress(this.guest.address));
    if (id === 0n) {
      this.#stale = false;
      return;
    }
    await this.#load(id, stage);
  }

  /**
   * Rebuilds what the player has seen of a night from `roomHandles`: every dealt room's ghosts and
   * bolts, and every acted room's result, decrypted in one request. The choice of a past room is
   * read off its result (the player cannot decrypt their own sealed choice): "passed" is a pass,
   * anything else a stay.
   */
  async #load(id: bigint, stage: (stage: NightStage) => void): Promise<void> {
    const [facts, number]: [NightFacts, Hex] = await Promise.all([readNightFacts(id), readNumberHandle(id)]);
    const rooms = await Promise.all(Array.from({ length: facts.dealt }, (_, room) => readRoomHandles(id, room)));

    const wanted: Hex[] = [];
    rooms.forEach((handles, room) => {
      wanted.push(handles.ghostA, handles.ghostB, handles.boltA, handles.boltB);
      if (room < facts.acted && handles.result !== ZERO_HANDLE) wanted.push(handles.result);
    });
    stage({ kind: "decrypting" });
    const values = await this.#decryptFresh(wanted);

    const views = rooms.map((handles, room) => roomView(room, handles, values));
    const history: ActView[] = [];
    for (let room = 0; room < facts.acted; room += 1) {
      const handles = rooms[room] as RoomHandles;
      const result = roomResultFromCode(asNumber(values[handles.result], `room ${room} result`));
      history.push({ room, choice: choiceFromResult(result), result, next: views[room + 1] ?? null });
    }

    const sameNight = this.#nightId === id;
    if (!sameNight) this.#startNight(id, null);
    this.#history = history;
    this.#views = views;
    this.#roomHandles = rooms.map((handles, room) => (room < facts.acted ? handles : dealtHandles(handles)));
    this.#number = number;
    this.#calls = this.#calls.slice(0, facts.acted);
    this.#current = facts.finished || facts.acted >= facts.dealt ? null : (views[facts.acted] ?? null);
    this.#finished = facts.finished;
    this.#stale = false;
    if (!sameNight || this.#txs.length < 1 + facts.acted) {
      const found = await findNightTxs(id);
      if (found.complete) this.#txs = playTxs(found);
    }
  }

  /** One user-decryption request for handles the guest was just granted. */
  async #decryptFresh(handles: readonly Hex[]): Promise<Readonly<Record<Hex, Cleartext>>> {
    const night = deployed("night").address;
    const refs: HandleRef[] = [...new Set(handles)].map((handle) => ({ handle, contractAddress: night }));
    return withRetry(() => decryptPrivate(this.guest, refs), FRESH_HANDLES_RETRY);
  }

  /**
   * Before a new night: gas for the whole night (topped up by the sponsor when short) and at least
   * `ESCROW` chips (one faucet drip when short). A night entered without the chips would be unfunded
   * and pay nothing, so it is never entered that way.
   */
  async #prepare(stage: (stage: NightStage) => void): Promise<void> {
    const chips = await this.#readChips();
    const needDrip = chips < ESCROW;
    const gasForNight =
      NIGHT_GAS.enter + 2n * NIGHT_GAS.act + NIGHT_GAS.actLast + NIGHT_GAS.prove + (needDrip ? NIGHT_GAS.drip : 0n);

    const [balance, fees] = await withRetry(() =>
      Promise.all([publicClient.getBalance({ address: this.guest.address }), currentFees()]),
    );
    if (balance < maxTxCost(gasForNight, fees)) {
      stage({ kind: "funding" });
      try {
        await ensureFunded(this.guest.address);
      } catch (error) {
        // Play on what the guest holds if it covers the next transaction; sendTx refuses cleanly later.
        const next = needDrip ? NIGHT_GAS.drip : NIGHT_GAS.enter;
        if (!(error instanceof FundRequestError) || balance < maxTxCost(next, fees)) throw error;
      }
    }

    if (needDrip) {
      stage({ kind: "funding" });
      await this.#drip();
    }
  }

  /** The guest's chips: zero for a balance never set, the page's running count, or one decryption. */
  async #readChips(): Promise<number> {
    const ledger = deployed("chipLedger");
    const [handle, unitsPerChip] = await withRetry(() =>
      Promise.all([
        publicClient.readContract({ ...ledger, functionName: "balanceOf", args: [this.guest.address] }),
        this.#chipUnits ?? publicClient.readContract({ ...ledger, functionName: "CHIP" }),
      ]),
    );
    this.#chipUnits = unitsPerChip;
    if (handle === ZERO_HANDLE) {
      this.#chips = 0;
      return 0;
    }
    if (this.#chips !== null) return this.#chips;

    const values = await withRetry(() =>
      decryptPrivate(this.guest, [{ handle, contractAddress: ledger.address }]),
    );
    const units = values[handle];
    if (typeof units !== "bigint") throw new Error("The key network returned no chip balance.");
    this.#chips = Number(units / unitsPerChip);
    return this.#chips;
  }

  async #drip(): Promise<void> {
    const faucet = deployed("faucet");
    const [readyAt, dripChips, block] = await withRetry(() =>
      Promise.all([
        publicClient.readContract({ ...faucet, functionName: "nextDripAt", args: [this.guest.address] }),
        publicClient.readContract({ ...faucet, functionName: "dripChips" }),
        publicClient.getBlock({ blockTag: "latest" }),
      ]),
    );
    if (block.timestamp < readyAt) {
      throw new NightChainError(
        "OUT_OF_CHIPS",
        "prepare",
        `This guest has fewer than ${ESCROW} chips and the faucet gives more from ${new Date(Number(readyAt) * 1000).toLocaleString()}.`,
      );
    }
    await sendTx({ guest: this.guest, ...faucet, functionName: "drip", args: [], gas: NIGHT_GAS.drip });
    this.#chips = (this.#chips ?? 0) + Number(dripChips);
  }

  /** Sends `proveNight` unless the night is already proven. Never throws: the outcome is recorded. */
  async #prove(opened: OpenedNight): Promise<ProofOutcome> {
    if (opened.facts.proven) return { status: "already", txHash: null };
    try {
      const tx: TxResult = await sendProveNight(this.guest, opened);
      return { status: "proven", txHash: tx.hash };
    } catch (error) {
      if (revertOf(error)?.name === "NightAlreadyProven") return { status: "already", txHash: null };
      console.error("[night] proveNight failed", error);
      return { status: "failed", error: toNightChainError(error, "prove") };
    }
  }
}

function safeStage(onStage: ((stage: NightStage) => void) | undefined): (stage: NightStage) => void {
  return (stage) => {
    try {
      onStage?.(stage);
    } catch (error) {
      console.error("[night] a stage listener threw", error);
    }
  };
}

const drivers = new Map<Address, ChainDriver>();

/**
 * The driver for a guest, shared by every screen of the page so a night survives moving between
 * routes. A new guest key gets a new driver.
 */
export function chainDriverFor(guest: Guest): ChainDriver {
  const existing = drivers.get(guest.address);
  if (existing !== undefined && existing.guest === guest) return existing;
  const driver = new ChainDriver(guest);
  drivers.set(guest.address, driver);
  return driver;
}

/** Narrows a `NightDriver` to the chain driver, for screens that want its extras (history, proof). */
export function isChainDriver(driver: NightDriver | null | undefined): driver is ChainDriver {
  return driver instanceof ChainDriver;
}
