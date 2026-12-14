/**
 * The house seat: a server-held key that sits at a two-seat Duel table on request and plays it to the
 * end, settle and proof included.
 *
 * It is an ordinary seat. The contract grants it the other seat's number exactly as it grants any
 * opponent, and never its own; the key network decrypts that number for it and refuses its own, as
 * for anyone. It plays the solver's published bot (`botPlay` in packages/rules/src/duel.ts): stay
 * when the highest number it sees is at or below the lap's line, always call the middle. Its plays
 * are encrypted like every seat's, and the table opens and replays like every table.
 *
 * Keys: HOUSE_KEYS, comma-separated private keys, server only (never NEXT_PUBLIC). An address may sit
 * at one unfinished table at a time, so each key is one table at a time. Each key needs a little
 * Sepolia ETH (the sponsor tops it up when low) and chips, which it takes from the faucet like a guest.
 *
 * State lives in memory and on chain only. On start, every key resumes the table it is still at.
 */
import { botPlay, DUEL } from "@rules/duel";
import type { Address, Hex } from "viem";
import { publicClient } from "../lib/chain.ts";
import { ChainDuelDriver } from "../lib/duel/chain.ts";
import { inMask, seatOf } from "../lib/duel/facts.ts";
import { readTableFacts, readTableOf } from "../lib/duel/onchain.ts";
import type { TableFacts } from "../lib/duel/types.ts";
import { setBackendFor } from "../lib/fhe/index.ts";
import { guestFromKey } from "../lib/guest.ts";
import { maxTxCost } from "../lib/feeMath.ts";
import { DUEL_GAS } from "../lib/contracts.ts";
import { currentFees } from "../lib/tx.ts";
import { createNodeBackend } from "./fheNode.ts";
import { fundGuest } from "./sponsor.ts";

/** How often a seat at a table reads it. */
const POLL_MS = 4_000;
/** A table the house sits at must have been opened this recently. */
const MAX_TABLE_AGE_S = 30 * 60;
/** The house gives up on a table after this long (three lap clocks and the settle fit well inside). */
const MAX_TABLE_MS = 50 * 60_000;
/** Tables one client may ask the house to join in a day. */
const PER_IP_PER_DAY = 12;

export type HouseTableState =
  | { readonly stage: "sitting" | "playing" | "settling" | "proving" }
  | { readonly stage: "done"; readonly proven: boolean }
  | { readonly stage: "failed"; readonly message: string };

interface Slot {
  readonly address: Address;
  readonly driver: ChainDuelDriver;
  table: bigint | null;
}

export class HouseError extends Error {
  readonly code: "DISABLED" | "BUSY" | "BAD_TABLE" | "LIMIT";
  readonly status: number;
  constructor(code: HouseError["code"], message: string, status: number) {
    super(message);
    this.name = "HouseError";
    this.code = code;
    this.status = status;
  }
}

/**
 * The server's instrumentation hook and its route handlers are bundled apart, so this module can be
 * loaded more than once in one process. The house must exist once: its state lives on globalThis.
 */
interface HouseState {
  slots: Slot[] | null;
  readonly states: Map<string, HouseTableState>;
  readonly askedByIp: Map<string, { day: number; count: number }>;
}
const store = globalThis as typeof globalThis & { __ebuHouse?: HouseState };
const house: HouseState = (store.__ebuHouse ??= { slots: null, states: new Map(), askedByIp: new Map() });
const states = house.states;
const askedByIp = house.askedByIp;

function log(message: string): void {
  console.log(`[house] ${message}`);
}

function parseKeys(raw: string | undefined): Hex[] {
  return (raw ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key.length > 0)
    .map((key) => (key.startsWith("0x") ? key : `0x${key}`) as Hex)
    .filter((key) => /^0x[0-9a-fA-F]{64}$/.test(key));
}

/** The house's seats, built once. Null when HOUSE_KEYS is unset: the house is off. */
function houseSlots(): Slot[] | null {
  if (house.slots !== null) return house.slots.length > 0 ? house.slots : null;
  const slots = parseKeys(process.env.HOUSE_KEYS).map((key) => {
    const guest = guestFromKey("b", key);
    setBackendFor(guest.address, createNodeBackend(guest));
    return { address: guest.address, driver: new ChainDuelDriver(guest), table: null } as Slot;
  });
  house.slots = slots;
  if (slots.length > 0) {
    log(`${slots.length} seat(s): ${slots.map((slot) => slot.address).join(", ")}`);
    void resumeAll();
  }
  return slots.length > 0 ? slots : null;
}

export function houseAddresses(): Address[] {
  return houseSlots()?.map((slot) => slot.address) ?? [];
}

export function houseStatus(): { enabled: boolean; free: number; addresses: Address[] } {
  const all = houseSlots() ?? [];
  return { enabled: all.length > 0, free: all.filter((slot) => slot.table === null).length, addresses: all.map((slot) => slot.address) };
}

export function houseTableState(id: bigint): HouseTableState | null {
  return states.get(id.toString()) ?? null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Tops a house key up through the sponsor when it could not pay for a whole table. */
async function ensureGas(slot: Slot): Promise<void> {
  const gas = DUEL_GAS.fillingSit + 3n * DUEL_GAS.closingPlay + DUEL_GAS.settle + DUEL_GAS.closeLap * 3n + 1_000_000n;
  const [balance, fees] = await Promise.all([publicClient.getBalance({ address: slot.address }), currentFees()]);
  if (balance >= maxTxCost(gas, fees)) return;
  log(`${slot.address} is low on gas; asking the sponsor`);
  const outcome = await fundGuest(slot.address, "house");
  if (outcome.funded) {
    for (let tries = 0; tries < 45; tries++) {
      if ((await publicClient.getBalance({ address: slot.address })) > balance) return;
      await sleep(2_000);
    }
  }
}

/**
 * Asks the house to take the empty seat of two-seat table `id`. Returns at once with the seat it
 * chose; the sitting and the play continue in the background (see `houseTableState`).
 */
export async function inviteHouse(id: bigint, ip: string): Promise<{ address: Address }> {
  const all = houseSlots();
  if (all === null) throw new HouseError("DISABLED", "The house is not playing on this site.", 503);

  const existing = all.find((slot) => slot.table === id);
  if (existing !== undefined) return { address: existing.address };

  const day = Math.floor(Date.now() / 86_400_000);
  const asked = askedByIp.get(ip);
  const count = asked?.day === day ? asked.count : 0;
  if (count >= PER_IP_PER_DAY) throw new HouseError("LIMIT", "You have asked the house for enough tables today.", 429);

  // The table was usually opened a moment ago: an RPC node behind the latest block answers "unknown
  // table" or "not filling" for a few seconds. Read again before deciding.
  let facts: TableFacts | null = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      facts = await readTableFacts(id);
      if (facts.status === "filling" && facts.filled === 1) break;
    } catch {
      facts = null;
    }
    await sleep(2_000);
  }
  if (facts === null) throw new HouseError("BAD_TABLE", `Table #${id} could not be read.`, 404);
  const houseSet = new Set(all.map((slot) => slot.address.toLowerCase()));
  const now = Math.floor(Date.now() / 1000);
  if (facts.status !== "filling") throw new HouseError("BAD_TABLE", `Table #${id} is not taking seats.`, 409);
  if (facts.seats !== 2 || facts.filled !== 1) throw new HouseError("BAD_TABLE", "The house plays two-seat tables with one seat taken.", 409);
  if (facts.players.some((player) => player !== null && houseSet.has(player.toLowerCase()))) {
    throw new HouseError("BAD_TABLE", "The house is already at this table.", 409);
  }
  if (now - facts.openedAt > MAX_TABLE_AGE_S) throw new HouseError("BAD_TABLE", `Table #${id} was opened too long ago.`, 409);

  const slot = all.find((candidate) => candidate.table === null);
  if (slot === undefined) throw new HouseError("BUSY", "Every house seat is at a table. Try again in a few minutes.", 503);

  slot.table = id;
  askedByIp.set(ip, { day, count: count + 1 });
  states.set(id.toString(), { stage: "sitting" });
  void runTable(slot, id);
  return { address: slot.address };
}

/** Every key that is still at a table (after a restart) plays it to the end. */
async function resumeAll(): Promise<void> {
  for (const slot of house.slots ?? []) {
    try {
      const id = await readTableOf(slot.address);
      if (id !== 0n && slot.table === null) {
        log(`resuming table #${id} with ${slot.address}`);
        slot.table = id;
        void runTable(slot, id);
      }
    } catch (error) {
      log(`could not read the table of ${slot.address}: ${messageOf(error)}`);
    }
  }
}

async function runTable(slot: Slot, id: bigint): Promise<void> {
  const key = id.toString();
  const driver = slot.driver;
  const started = Date.now();
  let lastError = "";
  try {
    driver.watch(id);
    let facts = await readTableFacts(id);
    if (facts.status === "filling" && seatOf(facts, slot.address) === null) {
      await ensureGas(slot);
      log(`sitting at #${id} with ${slot.address}`);
      await driver.sit();
    }

    for (;;) {
      if (Date.now() - started > MAX_TABLE_MS) throw new Error("gave up after the table ran too long");
      try {
        facts = await readTableFacts(id);
        const me = seatOf(facts, slot.address);
        if (facts.status === "cancelled") {
          states.set(key, { stage: "done", proven: false });
          return;
        }
        if (me === null) throw new Error("the house is not seated at this table");

        if (facts.status === "playing") {
          states.set(key, { stage: "playing" });
          const now = Math.floor(Date.now() / 1000);
          if (!inMask(facts.playedMask, me)) {
            await driver.refresh();
            const numbers = driver.snapshot().numbers;
            const seen = numbers.filter((number, seat): number is number => seat !== me && number !== null);
            if (seen.length === facts.seats - 1) {
              const play = botPlay(facts.lap, seen, DUEL);
              log(`#${id} lap ${facts.lap + 1}: sealing a play`);
              await driver.play(play.stay, play.call);
            } else {
              log(`#${id}: waiting to read the other seat's number`);
            }
          } else if (now > facts.deadline) {
            // The other seat let the lap's clock run out: close it, and its missing play counts as a pass.
            log(`#${id} lap ${facts.lap + 1}: the clock ran out; closing the lap`);
            await driver.closeLap();
          }
        } else if (facts.status === "settling") {
          states.set(key, { stage: "settling" });
          log(`#${id}: settling`);
          await driver.settle();
        } else if (facts.status === "settled") {
          if (!facts.proven) {
            states.set(key, { stage: "proving" });
            log(`#${id}: opening and proving`);
            await driver.flip();
            await driver.prove();
          }
          states.set(key, { stage: "done", proven: true });
          log(`#${id}: done`);
          return;
        }
        lastError = "";
      } catch (error) {
        // One failed read or send (a busy RPC, a play the other seat's close beat us to) is retried.
        const message = messageOf(error);
        if (message !== lastError) log(`#${id}: ${message}`);
        lastError = message;
        if (message.includes("not seated")) throw error;
      }
      await sleep(POLL_MS);
    }
  } catch (error) {
    states.set(key, { stage: "failed", message: messageOf(error) });
    log(`#${id} failed: ${messageOf(error)}`);
  } finally {
    slot.table = null;
    driver.forget();
  }
}

/** Starts the house when the server starts, so a table interrupted by a redeploy is finished. */
export function startHouse(): void {
  houseSlots();
}
