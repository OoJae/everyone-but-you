/**
 * Words for the Duel's screens: seat names, the table's kind, the lap clock. Numbers come from the rules
 * engine; this file only names things.
 */
import { DUEL } from "@rules/duel";
import { isHouse } from "../../lib/duel/house.ts";
import type { DuelSnapshot, TableFacts } from "../../lib/duel/types.ts";
import { shortHandle } from "../night/cast.ts";

export { percent, shortHandle, shown, signed } from "../night/cast.ts";

/** "You", "The house", or the seat's number and short address. Seats are shown from 1. */
export function seatName(snapshot: Pick<DuelSnapshot, "mode" | "me" | "facts">, seat: number): string {
  if (seat === snapshot.me) return "You";
  if (snapshot.mode === "practice") return (snapshot.facts?.seats ?? 2) > 2 ? `House ${seat}` : "The house";
  if (isHouse(snapshot.facts?.players[seat])) return "The house";
  return `Seat ${seat + 1}`;
}

/** The address under a seat's name, or null for practice seats and empty ones. */
export function seatAccount(snapshot: Pick<DuelSnapshot, "mode" | "facts">, seat: number): string | null {
  if (snapshot.mode === "practice") return null;
  const player = snapshot.facts?.players[seat] ?? null;
  return player === null ? null : shortHandle(player, 6, 4);
}

/** "Duel" or "Party table", with what it is played for. */
export function tableKind(facts: Pick<TableFacts, "seats" | "staked">): string {
  return facts.staked ? `Duel · ${facts.seats} seats · chips` : `Party table · ${facts.seats} seats · points`;
}

/** Chips at a Duel, points at a party table. */
export function unit(facts: Pick<TableFacts, "staked"> | null, amount = 2): string {
  const staked = facts?.staked ?? true;
  return amount === 1 ? (staked ? "chip" : "point") : staked ? "chips" : "points";
}

/** "4:05" for a number of seconds, "0:00" once it has run out. */
export function clock(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

/** The glance's answer in the shown scale: "33 or higher" / "32 or lower". */
export function glanceWords(high: boolean): string {
  return high ? `${DUEL.glanceLine + 1} or higher` : `${DUEL.glanceLine} or lower`;
}

/** A list in words: "seat 2", "seats 2 and 3", "seats 2, 3 and 4". */
export function listWords(items: readonly string[]): string {
  // "The house" after the first item reads "the house": "You and the house".
  const words = items.map((item, index) => (index > 0 && item.startsWith("The ") ? `the ${item.slice(4)}` : item));
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The access line of a seat's own number, from the public facts. Pure. */
export function ownAccessLine(args: { simulated: boolean; seats: number; shownToMe: boolean }): string {
  if (args.simulated) return "practice stand-in";
  const others = args.seats - 1;
  const list = others === 1 ? "access list: the other seat" : `access list: the other ${others} seats`;
  return args.shownToMe ? `${list} and you, by a Show` : `${list}, not you`;
}
