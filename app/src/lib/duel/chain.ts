/**
 * ChainDuelDriver: one seat of a Duel or party table on chain, played with one browser guest key.
 *
 * The driver follows one table at a time. `refresh()` reads the table's public facts and decrypts, in
 * one user-decryption request per kind, whatever this seat has newly been granted: every other seat's
 * number once dealt, every seat's STAY or PASS once a lap closes, its own glance bit, and its own
 * number if another seat showed it. Its own number is never requested except by `askOwn()`, which
 * exists to show the refusal.
 *
 * Writes go through `sendTx`, which queues each guest's transactions on its own key, so two seats in
 * one browser never race for a nonce. Which play closes a lap (or which sit fills a table) depends on
 * what the other seats send first, so every play and sit carries the larger gas limit (contracts.ts).
 * After any failure the next action re-reads the table first, so a move that landed despite an error
 * is never sent twice.
 *
 * Decrypted values live in this object's memory and nowhere else; a reload rebuilds them from the chain.
 */
import { DUEL } from "@rules/duel";
import { parseEventLogs, type Address, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { deployed, DUEL_GAS, missingContracts, NIGHT_GAS } from "../contracts.ts";
import { maxTxCost } from "../feeMath.ts";
import { decryptPrivate, DecryptRefusedError, encryptInputs, warmUpFhe, type Cleartext } from "../fhe/index.ts";
import { ensureFunded, FundRequestError } from "../fund.ts";
import type { Guest } from "../guest.ts";
import { isTransientError, withRetry, type RetryOptions } from "../retry.ts";
import { revertOf } from "../revert.ts";
import { currentFees, sendTx } from "../tx.ts";
import { DuelChainError, isStaleRefusal, toDuelChainError } from "./errors.ts";
import { closedLaps, inMask, seatOf } from "./facts.ts";
import {
  openTable,
  readGlanceHandle,
  readNumberHandle,
  readStayHandle,
  readTableFacts,
  readTableOf,
  sendProveDuel,
  TableNotOpenError,
  ZERO_HANDLE,
} from "./onchain.ts";
import { emptySnapshot, SnapshotStore } from "./store.ts";
import type {
  DuelAction,
  DuelDriver,
  DuelFlip,
  DuelSnapshot,
  DuelStage,
  MinePlay,
  OwnAnswer,
  ProofOutcome,
  TableFacts,
} from "./types.ts";

/** Shown when the app was built without the Duel's address. */
export const DUEL_NOT_DEPLOYED =
  "The Duel is not deployed on this network yet, so only practice against the house is open.";

/** What the read-only check found. */
export interface DuelCheck {
  /** Why no table can be played on chain, or null. */
  readonly problem: string | null;
  /** Why two-seat (staked) tables cannot be played while party tables can, or null. */
  readonly stakedProblem: string | null;
}

/**
 * Patience for handles a transaction has just granted: the key network answers once the ciphertexts
 * exist, and a read endpoint a block behind can still answer "not allowed".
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

export class ChainDuelDriver implements DuelDriver {
  readonly mode = "chain" as const;
  readonly guest: Guest;

  readonly #store: SnapshotStore;
  #tableId: bigint | null = null;
  #busy: DuelAction | null = null;
  #refreshing: Promise<void> | null = null;
  /** Every value this seat has decrypted, by handle. */
  #values = new Map<Hex, Cleartext>();
  #numberHandles: (Hex | null)[] = [];
  /** `${lap}:${seat}` → handle. */
  #stayHandles = new Map<string, Hex>();
  #glanceHandle: Hex | null = null;
  #mine: (MinePlay | null)[] = [null, null, null];
  #chipUnits: bigint | null = null;

  constructor(guest: Guest) {
    this.guest = guest;
    this.#store = new SnapshotStore(emptySnapshot("chain", guest.address));
  }

  get tableId(): bigint | null {
    return this.#tableId;
  }

  snapshot(): DuelSnapshot {
    return this.#store.get();
  }

  subscribe(listener: () => void): () => void {
    return this.#store.subscribe(listener);
  }

  /** Starts the slow one-time work (the FHE runtime, the encryption key, the permit) in the background. */
  warmUp(): Promise<void> {
    const contracts: Address[] = [deployed("duel").address];
    if (missingContracts(["chipLedger"]).length === 0) contracts.push(deployed("chipLedger").address);
    return warmUpFhe(this.guest, { contractAddresses: contracts, encryption: true });
  }

  /** Why this driver cannot play, read only: the network answers, the Duel has code, the ledger takes stakes. */
  async check(): Promise<DuelCheck> {
    if (missingContracts(["duel"]).length > 0) return { problem: DUEL_NOT_DEPLOYED, stakedProblem: null };
    const duel = deployed("duel");
    const ledgerReady = missingContracts(["chipLedger", "faucet"]).length === 0;
    try {
      const [chainId, code, isTable] = await withRetry(() =>
        Promise.all([
          publicClient.getChainId(),
          publicClient.getCode({ address: duel.address }),
          ledgerReady
            ? publicClient.readContract({ ...deployed("chipLedger"), functionName: "isTable", args: [duel.address] })
            : Promise.resolve(false),
        ]),
      );
      if (chainId !== publicClient.chain.id) {
        return { problem: `The network answered as chain ${chainId}, not ${publicClient.chain.id}. Check the RPC settings.`, stakedProblem: null };
      }
      if (code === undefined || code === "0x") return { problem: "There is no Duel contract at the configured address.", stakedProblem: null };
      return {
        problem: null,
        stakedProblem: isTable
          ? null
          : "The Duel is not registered with the chip ledger yet, so two-seat tables cannot take a stake. Party tables are open.",
      };
    } catch {
      return { problem: "Sepolia is not answering right now, so only practice is open.", stakedProblem: null };
    }
  }

  /** Follows table `id` from now on. A different table starts from a clean slate. */
  watch(id: bigint): void {
    if (this.#tableId === id) return;
    this.#tableId = id;
    this.#values = new Map();
    this.#numberHandles = [];
    this.#stayHandles = new Map();
    this.#glanceHandle = null;
    this.#mine = [null, null, null];
    this.#store.update(emptySnapshot("chain", this.guest.address));
  }

  /** Stops following any table. */
  forget(): void {
    this.#tableId = null;
    this.#store.update(emptySnapshot("chain", this.guest.address));
  }

  /** Reads the table and decrypts what is new. Concurrent calls share one read. */
  refresh(): Promise<void> {
    if (this.#refreshing !== null) return this.#refreshing;
    const run = this.#refreshNow().finally(() => {
      this.#refreshing = null;
    });
    this.#refreshing = run;
    return run;
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  open(seats: number, onStage?: (stage: DuelStage) => void): Promise<bigint> {
    return this.#exclusive("open", async () => {
      if (!Number.isInteger(seats) || seats < DUEL.minSeats || seats > DUEL.maxSeats) {
        throw new RangeError(`A table has ${DUEL.minSeats} to ${DUEL.maxSeats} seats, not ${seats}.`);
      }
      const stage = safeStage(onStage);
      const current = await readTableOf(this.guest.address);
      if (current !== 0n) {
        throw new DuelChainError("AT_TABLE", "open", `This guest is already at table #${current}. Finish it, or cancel it while it is filling, first.`, {
          tableId: current,
        });
      }
      await this.#prepare(seats === 2, "open", stage);

      const duel = deployed("duel");
      stage({ kind: "sending", what: "open" });
      const tx = await sendTx({ guest: this.guest, ...duel, functionName: "open", args: [seats], gas: DUEL_GAS.open });
      const events = parseEventLogs({ abi: duel.abi, logs: tx.receipt.logs.filter((log) => sameAddress(log.address, duel.address)) });
      const opened = events.find((event) => event.eventName === "TableOpened");
      const id = opened?.eventName === "TableOpened" ? opened.args.id : await readTableOf(this.guest.address);
      if (id === 0n) throw new Error("The open transaction was mined but opened no table.");

      this.watch(id);
      this.#addTx("open", tx.hash);
      // The receipt is final, but a load-balanced RPC can answer from a node a block behind it, where this table
      // does not exist yet ("unknown table"). The table is open either way, and the next poll reads it.
      await this.#refreshNow().catch(() => undefined);
      return id;
    });
  }

  sit(onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("sit", async () => {
      const stage = safeStage(onStage);
      const id = this.#requireTable("sit");
      const facts = await readTableFacts(id);
      if (seatOf(facts, this.guest.address) !== null) {
        await this.#refreshNow();
        return;
      }
      if (facts.status !== "filling") {
        throw new DuelChainError("REVERTED", "sit", `Table #${id} is no longer taking seats.`, { revert: "NotFilling" });
      }
      const current = await readTableOf(this.guest.address);
      if (current !== 0n && current !== id) {
        throw new DuelChainError("AT_TABLE", "sit", `This guest is already at table #${current}. Finish it, or cancel it while it is filling, first.`, {
          tableId: current,
        });
      }
      await this.#prepare(facts.staked, "sit", stage);

      const duel = deployed("duel");
      stage({ kind: "sending", what: "sit" });
      const tx = await sendTx({ guest: this.guest, ...duel, functionName: "sit", args: [id], gas: DUEL_GAS.fillingSit });
      this.#addTx("sit", tx.hash);
      stage({ kind: "decrypting" });
      await this.#refreshNow();
    });
  }

  play(stay: boolean, call: number, onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("play", async () => {
      if (!Number.isInteger(call) || call < 0 || call >= DUEL.numberCount) {
        throw new RangeError(`A call is 0 to ${DUEL.numberCount - 1}, got ${call}.`);
      }
      const stage = safeStage(onStage);
      const { facts, me } = await this.#seated("play");
      if (facts.status !== "playing") throw new DuelChainError("REVERTED", "play", "The table is not being played.", { revert: "NotPlaying" });
      if (inMask(facts.playedMask, me)) {
        // An earlier attempt landed: nothing to send.
        await this.#refreshNow();
        return;
      }
      const lap = facts.lap;
      const duel = deployed("duel");

      stage({ kind: "sealing" });
      const sealed = await withRetry(() =>
        encryptInputs(this.guest, duel.address, [
          { type: "ebool", value: stay },
          { type: "euint8", value: BigInt(call) },
        ]),
      );
      const [stayHandle, callHandle] = sealed.handles;
      if (stayHandle === undefined || callHandle === undefined) throw new Error("Encryption returned fewer than two handles.");

      stage({ kind: "sending", what: "play" });
      const tx = await sendTx({
        guest: this.guest,
        ...duel,
        functionName: "play",
        args: [stayHandle, callHandle, sealed.inputProof],
        gas: DUEL_GAS.closingPlay,
      });
      this.#mine[lap] = { stay, call };
      this.#addTx(`play, lap ${lap + 1}`, tx.hash);
      stage({ kind: "decrypting" });
      await this.#refreshNow();
    });
  }

  glance(onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("glance", async () => {
      const stage = safeStage(onStage);
      const { facts, me } = await this.#seated("glance");
      if (facts.glanceLap[me] !== null) {
        await this.#refreshNow();
        return;
      }
      stage({ kind: "sending", what: "glance" });
      const tx = await sendTx({ guest: this.guest, ...deployed("duel"), functionName: "glance", args: [], gas: DUEL_GAS.glance });
      this.#addTx("glance", tx.hash);
      stage({ kind: "decrypting" });
      await this.#refreshNow();
    });
  }

  show(target: number, onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("show", async () => {
      const stage = safeStage(onStage);
      const { facts, me } = await this.#seated("show");
      if (facts.showTarget[me] !== null) {
        await this.#refreshNow();
        return;
      }
      if (!Number.isInteger(target) || target < 0 || target >= facts.seats || target === me) {
        throw new RangeError(`Seat ${target + 1} is not another seat at this table.`);
      }
      stage({ kind: "sending", what: "show" });
      const tx = await sendTx({ guest: this.guest, ...deployed("duel"), functionName: "show", args: [target], gas: DUEL_GAS.show });
      this.#addTx(`show to seat ${target + 1}`, tx.hash);
      await this.#refreshNow();
    });
  }

  closeLap(onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("closeLap", async () => {
      const stage = safeStage(onStage);
      const id = this.#requireTable("closeLap");
      const facts = await readTableFacts(id);
      if (facts.status !== "playing") {
        await this.#refreshNow();
        return;
      }
      stage({ kind: "sending", what: "closeLap" });
      const tx = await sendTx({ guest: this.guest, ...deployed("duel"), functionName: "closeLap", args: [id], gas: DUEL_GAS.closeLap });
      this.#addTx(`close lap ${facts.lap + 1}`, tx.hash);
      stage({ kind: "decrypting" });
      await this.#refreshNow();
    });
  }

  settle(onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("settle", async () => {
      const stage = safeStage(onStage);
      const id = this.#requireTable("settle");
      const facts = await readTableFacts(id);
      if (facts.status !== "settling") {
        await this.#refreshNow();
        return;
      }
      stage({ kind: "sending", what: "settle" });
      const tx = await sendTx({ guest: this.guest, ...deployed("duel"), functionName: "settle", args: [id], gas: DUEL_GAS.settle });
      this.#addTx("settle", tx.hash);
      await this.#refreshNow();
    });
  }

  cancel(onStage?: (stage: DuelStage) => void): Promise<void> {
    return this.#exclusive("cancel", async () => {
      const stage = safeStage(onStage);
      const id = this.#requireTable("cancel");
      stage({ kind: "sending", what: "cancel" });
      const tx = await sendTx({ guest: this.guest, ...deployed("duel"), functionName: "cancel", args: [id], gas: DUEL_GAS.cancel });
      this.#addTx("cancel", tx.hash);
      await this.#refreshNow();
    });
  }

  /** Opens the settled table: every value from the key network, with the proof, decoded for the engine. */
  flip(onStage?: (stage: DuelStage) => void): Promise<DuelFlip> {
    return this.#exclusive("flip", async () => {
      const existing = this.snapshot().flip;
      if (existing !== null) return existing;
      const stage = safeStage(onStage);
      const id = this.#requireTable("flip");
      stage({ kind: "opening" });
      let opened;
      try {
        opened = await openTable(id, this.guest);
      } catch (error) {
        if (error instanceof TableNotOpenError) {
          throw new DuelChainError("REVERTED", "flip", "The table is not settled yet, so its values are not open.", { cause: error, revert: "NotSettled" });
        }
        throw error;
      }
      const flip: DuelFlip = { table: opened.table, owed: opened.owed, funded: opened.funded, chain: opened.ref };
      this.#store.update({ flip, facts: opened.facts });
      return flip;
    });
  }

  /** Sends `proveDuel` with the opened values, unless the table is already proven. */
  prove(onStage?: (stage: DuelStage) => void): Promise<ProofOutcome> {
    return this.#exclusive("prove", async () => {
      const stage = safeStage(onStage);
      const id = this.#requireTable("prove");
      const facts = await readTableFacts(id);
      if (facts.proven) {
        const outcome: ProofOutcome = { status: "proven", txHash: null };
        this.#store.update({ proof: outcome, facts });
        return outcome;
      }
      const flip = this.snapshot().flip;
      if (flip?.chain == null) throw new DuelChainError("NO_TABLE", "prove", "Open the table's values before proving them.");

      // The sponsor is asked only when the guest cannot pay for the proof itself.
      const [balance, fees] = await withRetry(() =>
        Promise.all([publicClient.getBalance({ address: this.guest.address }), currentFees()]),
      );
      if (balance < maxTxCost(DUEL_GAS.prove, fees)) {
        stage({ kind: "funding" });
        try {
          await ensureFunded(this.guest.address);
        } catch (error) {
          // sendTx refuses cleanly below when the gas is still short.
          if (!(error instanceof FundRequestError)) throw error;
        }
      }
      stage({ kind: "proving" });
      try {
        const tx = await sendProveDuel(this.guest, flip.chain);
        this.#addTx("prove", tx.hash);
        const outcome: ProofOutcome = { status: "proven", txHash: tx.hash };
        this.#store.update({ proof: outcome });
        await this.#refreshNow();
        return outcome;
      } catch (error) {
        if (revertOf(error)?.name === "AlreadyProven") {
          const outcome: ProofOutcome = { status: "proven", txHash: null };
          this.#store.update({ proof: outcome });
          await this.#refreshNow();
          return outcome;
        }
        throw error;
      }
    });
  }

  /**
   * Really asks the key network for this seat's own number. Nothing changes on chain and nothing is
   * signed but the decryption permit. A refusal is the answer, not an error.
   */
  async askOwn(): Promise<OwnAnswer> {
    const id = this.#tableId;
    const me = this.snapshot().me;
    if (id === null || me === null) {
      return { refused: true, detail: "This guest has no seat here, so there is no number of its own to read.", refusedBy: null };
    }
    const duel = deployed("duel").address;
    try {
      const handle = this.#numberHandles[me] ?? (await readNumberHandle(id, me));
      if (handle === ZERO_HANDLE) {
        return { refused: true, detail: "No number has been drawn yet: the table deals when its last seat is taken.", refusedBy: null };
      }
      const values = await withRetry(() => decryptPrivate(this.guest, [{ handle, contractAddress: duel }]));
      const value = values[handle];
      return {
        refused: false,
        detail: `The key network answered ${typeof value === "bigint" ? Number(value) + 1 : String(value)}: another seat showed you your number.`,
        refusedBy: null,
      };
    } catch (error) {
      if (error instanceof DecryptRefusedError) {
        return { refused: true, detail: error.networkMessage, refusedBy: error.refusedBy };
      }
      throw toDuelChainError(error, "load");
    }
  }

  // -------------------------------------------------------------------------
  // Reading and decrypting
  // -------------------------------------------------------------------------

  async #refreshNow(): Promise<void> {
    const id = this.#tableId;
    if (id === null) {
      this.#store.update({ loaded: true });
      return;
    }
    const facts = await readTableFacts(id);
    if (this.#tableId !== id) return;
    const me = seatOf(facts, this.guest.address);
    this.#store.update({ facts, me, loaded: true });

    const dealt = facts.status === "playing" || facts.status === "settling" || facts.status === "settled";
    if (!dealt) {
      this.#publish(facts, me);
      return;
    }

    await this.#readNumberHandles(id, facts.seats);
    if (me !== null) {
      // Every other seat's number, granted at the deal.
      const others = this.#numberHandles.filter((handle, seat): handle is Hex => seat !== me && handle !== null);
      await this.#decrypt(others);

      // Every seat's choice in each closed lap, granted when the lap closed. Seats that did not play passed.
      const stays: Hex[] = [];
      for (const lap of closedLaps(facts)) {
        for (let seat = 0; seat < facts.seats; seat += 1) {
          if (!inMask(facts.actedMasks[lap] ?? 0, seat)) continue;
          const handle = await this.#stayHandle(id, lap, seat);
          if (handle !== ZERO_HANDLE) stays.push(handle);
        }
      }
      await this.#decrypt(stays);

      if (facts.glanceLap[me] !== null) {
        this.#glanceHandle ??= await readGlanceHandle(id, me);
        if (this.#glanceHandle !== ZERO_HANDLE) await this.#decrypt([this.#glanceHandle]);
      }

      const shown = facts.showTarget.some((target) => target === me);
      const own = this.#numberHandles[me];
      if (shown && own !== null && own !== undefined) await this.#decrypt([own]);
    }
    if (this.#tableId === id) this.#publish(facts, me);
  }

  async #readNumberHandles(id: bigint, seats: number): Promise<void> {
    if (this.#numberHandles.length === seats && this.#numberHandles.every((handle) => handle !== null && handle !== ZERO_HANDLE)) return;
    const handles = await Promise.all(Array.from({ length: seats }, (_, seat) => readNumberHandle(id, seat)));
    this.#numberHandles = handles.map((handle) => (handle === ZERO_HANDLE ? null : handle));
  }

  async #stayHandle(id: bigint, lap: number, seat: number): Promise<Hex> {
    const key = `${lap}:${seat}`;
    const known = this.#stayHandles.get(key);
    if (known !== undefined) return known;
    const handle = await readStayHandle(id, lap, seat);
    if (handle !== ZERO_HANDLE) this.#stayHandles.set(key, handle);
    return handle;
  }

  /** One user-decryption request for the handles not decrypted yet. */
  async #decrypt(handles: readonly Hex[]): Promise<void> {
    const wanted = [...new Set(handles)].filter((handle) => !this.#values.has(handle));
    if (wanted.length === 0) return;
    const duel = deployed("duel").address;
    const values = await withRetry(
      () => decryptPrivate(this.guest, wanted.map((handle) => ({ handle, contractAddress: duel }))),
      FRESH_HANDLES_RETRY,
    );
    for (const handle of wanted) {
      const value = values[handle];
      if (value !== undefined) this.#values.set(handle, value);
    }
  }

  /** Builds this seat's snapshot from the facts and the values decrypted so far. */
  #publish(facts: TableFacts, me: number | null): void {
    const numberOf = (handle: Hex | null | undefined): number | null => {
      const value = handle === null || handle === undefined ? undefined : this.#values.get(handle);
      return typeof value === "bigint" ? Number(value) : null;
    };
    const flagOf = (handle: Hex | null | undefined): boolean | null => {
      const value = handle === null || handle === undefined ? undefined : this.#values.get(handle);
      return typeof value === "boolean" ? value : null;
    };

    const own = me === null ? null : numberOf(this.#numberHandles[me]);
    const numbers = Array.from({ length: facts.seats }, (_, seat) => (seat === me ? own : numberOf(this.#numberHandles[seat])));
    const closed = new Set(closedLaps(facts));
    const stays = Array.from({ length: DUEL.lapCount }, (_, lap) =>
      Array.from({ length: facts.seats }, (_, seat): boolean | null => {
        if (!closed.has(lap)) return null;
        if (!inMask(facts.actedMasks[lap] ?? 0, seat)) return false;
        return flagOf(this.#stayHandles.get(`${lap}:${seat}`));
      }),
    );
    const mine = this.#mine.map((sent, lap): MinePlay | null => {
      if (sent !== null) return sent;
      const stay = me === null ? null : (stays[lap]?.[me] ?? null);
      return stay === null || me === null || !inMask(facts.actedMasks[lap] ?? 0, me) ? null : { stay, call: null };
    });

    this.#store.update({
      facts,
      me,
      numbers,
      numberHandles: Array.from({ length: facts.seats }, (_, seat) => this.#numberHandles[seat] ?? null),
      shownToMe: own,
      glance: flagOf(this.#glanceHandle),
      stays,
      mine,
      loaded: true,
    });
  }

  // -------------------------------------------------------------------------
  // Steps
  // -------------------------------------------------------------------------

  async #exclusive<T>(action: DuelAction, task: () => Promise<T>): Promise<T> {
    if (this.#busy !== null) {
      throw new DuelChainError("BUSY", action, "The last step is still running. Wait for it to finish.");
    }
    this.#busy = action;
    try {
      return await task();
    } catch (error) {
      const wrapped = toDuelChainError(error, action);
      // Whatever happened, the table may have moved: read it again before anything else is decided.
      if (!isStaleRefusal(wrapped, action)) this.refresh().catch(() => undefined);
      throw wrapped;
    } finally {
      this.#busy = null;
    }
  }

  #requireTable(action: DuelAction): bigint {
    if (this.#tableId === null) throw new DuelChainError("NO_TABLE", action, "There is no table here yet.");
    return this.#tableId;
  }

  /** The table's facts read now, and this guest's seat at it. */
  async #seated(action: DuelAction): Promise<{ facts: TableFacts; me: number }> {
    const id = this.#requireTable(action);
    const facts = await readTableFacts(id);
    const me = seatOf(facts, this.guest.address);
    if (me === null) throw new DuelChainError("NO_TABLE", action, `This guest has no seat at table #${id}.`);
    if (facts.status !== "playing") {
      throw new DuelChainError("REVERTED", action, `Table #${id} is not being played right now.`, { revert: "NotPlaying" });
    }
    return { facts, me };
  }

  #addTx(label: string, hash: Hex): void {
    this.#store.update((current) => ({ txs: [...current.txs, { label, hash }] }));
  }

  /**
   * Before opening or sitting: gas for the whole table (topped up by the sponsor when short), and on a
   * two-seat table at least the escrow in chips (one faucet drip when short). A stake that could not
   * move would void the game, so a two-seat table is never joined without the chips.
   */
  async #prepare(staked: boolean, action: "open" | "sit", stage: (stage: DuelStage) => void): Promise<void> {
    const chips = staked ? await this.#readChips() : 0;
    const needDrip = staked && chips < DUEL.escrow;
    const first = action === "open" ? DUEL_GAS.open : DUEL_GAS.fillingSit;
    const gasForTable = first + 3n * DUEL_GAS.closingPlay + DUEL_GAS.settle + (needDrip ? NIGHT_GAS.drip : 0n);

    const [balance, fees] = await withRetry(() =>
      Promise.all([publicClient.getBalance({ address: this.guest.address }), currentFees()]),
    );
    if (balance < maxTxCost(gasForTable, fees)) {
      stage({ kind: "funding" });
      try {
        await ensureFunded(this.guest.address);
      } catch (error) {
        const next = needDrip ? NIGHT_GAS.drip : first;
        if (!(error instanceof FundRequestError) || balance < maxTxCost(next, fees)) throw error;
      }
    }
    if (needDrip) {
      stage({ kind: "funding" });
      await this.#drip(action, chips);
    }
  }

  /** The guest's chips: zero for a balance never set, otherwise one decryption of the ledger balance. */
  async #readChips(): Promise<number> {
    const ledger = deployed("chipLedger");
    const [handle, unitsPerChip] = await withRetry(() =>
      Promise.all([
        publicClient.readContract({ ...ledger, functionName: "balanceOf", args: [this.guest.address] }),
        this.#chipUnits ?? publicClient.readContract({ ...ledger, functionName: "CHIP" }),
      ]),
    );
    this.#chipUnits = unitsPerChip;
    if (handle === ZERO_HANDLE) return 0;
    const values = await withRetry(() => decryptPrivate(this.guest, [{ handle, contractAddress: ledger.address }]));
    const units = values[handle];
    if (typeof units !== "bigint") throw new Error("The key network returned no chip balance.");
    return Number(units / unitsPerChip);
  }

  async #drip(action: DuelAction, chips: number): Promise<void> {
    const faucet = deployed("faucet");
    const [readyAt, dripChips, block] = await withRetry(() =>
      Promise.all([
        publicClient.readContract({ ...faucet, functionName: "nextDripAt", args: [this.guest.address] }),
        publicClient.readContract({ ...faucet, functionName: "dripChips" }),
        publicClient.getBlock({ blockTag: "latest" }),
      ]),
    );
    if (block.timestamp < readyAt) {
      throw new DuelChainError(
        "OUT_OF_CHIPS",
        action,
        `This guest has fewer than ${DUEL.escrow} chips and the faucet gives more from ${new Date(Number(readyAt) * 1000).toLocaleString()}. Party tables need no chips.`,
      );
    }
    if (chips + Number(dripChips) < DUEL.escrow) {
      throw new DuelChainError(
        "OUT_OF_CHIPS",
        action,
        `This guest has ${chips} chips and one faucet drip gives ${dripChips}, short of the ${DUEL.escrow} a two-seat table holds. Party tables need no chips.`,
      );
    }
    await sendTx({ guest: this.guest, ...faucet, functionName: "drip", args: [], gas: NIGHT_GAS.drip });
  }
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function safeStage(onStage: ((stage: DuelStage) => void) | undefined): (stage: DuelStage) => void {
  return (stage) => {
    try {
      onStage?.(stage);
    } catch (error) {
      console.error("[duel] a stage listener threw", error);
    }
  };
}

const drivers = new Map<Address, ChainDuelDriver>();

/**
 * The driver for a guest, shared by every screen of the page so a table survives moving between
 * routes (the lobby opens it, the table page plays it). A new guest key gets a new driver.
 */
export function duelDriverFor(guest: Guest): ChainDuelDriver {
  const existing = drivers.get(guest.address);
  if (existing !== undefined && existing.guest === guest) return existing;
  const driver = new ChainDuelDriver(guest);
  drivers.set(guest.address, driver);
  return driver;
}

export function isChainDuelDriver(driver: DuelDriver | null | undefined): driver is ChainDuelDriver {
  return driver instanceof ChainDuelDriver;
}
