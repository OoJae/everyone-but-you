/**
 * A table's public facts, from the shape `tableInfo` returns to the one the screens use, and small
 * helpers over the seat masks. Pure: shared by the chain driver, the verify page and the tests.
 */
import type { Address } from "viem";
import { DUEL_STATUSES, type DuelStatus, type TableFacts } from "./types.ts";

/** `tableInfo` as viem decodes it. */
export interface RawTableInfo {
  readonly players: readonly Address[];
  readonly seats: number;
  readonly filled: number;
  readonly staked: boolean;
  readonly status: number;
  readonly lap: number;
  readonly openedAt: number;
  readonly deadline: number;
  readonly playedMask: number;
  readonly actedMasks: readonly number[];
  readonly glanceLap: readonly number[];
  readonly showTarget: readonly number[];
  readonly proven: boolean;
  readonly owed: readonly number[];
  readonly allFunded: boolean;
}

/** The contract's "none" for a glance lap or a Show target. */
export const NONE = 255;

const ZERO_ADDRESS = /^0x0{40}$/i;

export function isZeroAddress(address: string): boolean {
  return ZERO_ADDRESS.test(address);
}

export function statusOf(code: number): DuelStatus {
  const status = DUEL_STATUSES[code];
  if (status === undefined) throw new RangeError(`Unknown table status ${code}.`);
  return status;
}

/** Normalizes `tableInfo(id)`: only the seats that exist, nulls for "none". */
export function factsFromInfo(id: bigint, info: RawTableInfo): TableFacts {
  const seats = info.seats;
  const perSeat = <T,>(values: readonly T[]): T[] => Array.from({ length: seats }, (_, seat) => values[seat] as T);
  return {
    id,
    players: perSeat(info.players).map((player) => (player === undefined || isZeroAddress(player) ? null : player)),
    seats,
    filled: info.filled,
    staked: info.staked,
    status: statusOf(info.status),
    lap: info.lap,
    openedAt: Number(info.openedAt),
    deadline: Number(info.deadline),
    playedMask: info.playedMask,
    actedMasks: [0, 1, 2].map((lap) => info.actedMasks[lap] ?? 0),
    glanceLap: perSeat(info.glanceLap).map((lap) => (lap === undefined || lap === NONE ? null : lap)),
    showTarget: perSeat(info.showTarget).map((target) => (target === undefined || target === NONE ? null : target)),
    proven: info.proven,
    owed: perSeat(info.owed).map((owed) => owed ?? 0),
    allFunded: info.allFunded,
  };
}

/** True when seat `seat` is in `mask`. */
export function inMask(mask: number, seat: number): boolean {
  return ((mask >> seat) & 1) === 1;
}

/** The seats in `mask`, in seat order. */
export function seatsIn(mask: number, seats: number): number[] {
  return Array.from({ length: seats }, (_, seat) => seat).filter((seat) => inMask(mask, seat));
}

export function maskCount(mask: number): number {
  let count = 0;
  for (let bits = mask; bits > 0; bits >>= 1) count += bits & 1;
  return count;
}

/** The seat `account` holds at the table, or null. */
export function seatOf(facts: Pick<TableFacts, "players">, account: string | null): number | null {
  if (account === null) return null;
  const seat = facts.players.findIndex((player) => player !== null && player.toLowerCase() === account.toLowerCase());
  return seat === -1 ? null : seat;
}

/** Laps that have closed: every lap before the open one, and all three once the table settles. */
export function closedLaps(facts: Pick<TableFacts, "status" | "lap">): number[] {
  if (facts.status === "filling" || facts.status === "cancelled") return [];
  const closed = facts.status === "playing" ? Math.min(facts.lap, 3) : 3;
  return Array.from({ length: closed }, (_, lap) => lap);
}

/** True while the open lap's clock has run out, so anyone may close it. */
export function lapExpired(facts: Pick<TableFacts, "status" | "deadline">, nowSeconds: number): boolean {
  return facts.status === "playing" && nowSeconds >= facts.deadline;
}

/** Seats still to play in the open lap. */
export function waitingSeats(facts: Pick<TableFacts, "status" | "playedMask" | "seats">): number[] {
  if (facts.status !== "playing") return [];
  return Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => !inMask(facts.playedMask, seat));
}

/** Whether the table can still change: anything before settled or cancelled. */
export function isLive(facts: Pick<TableFacts, "status"> | null): boolean {
  return facts !== null && facts.status !== "settled" && facts.status !== "cancelled";
}
