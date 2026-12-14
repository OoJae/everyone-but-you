/**
 * One plain sentence per Duel event, for the verify page's transaction list. Pure. Seats and laps are
 * raw in the events (from 0) and shown from 1.
 */
import type { DuelEvent } from "./onchain.ts";

const seatOf = (value: unknown): string => (typeof value === "number" || typeof value === "bigint" ? `seat ${Number(value) + 1}` : "a seat");
const lapOf = (value: unknown): string => (typeof value === "number" || typeof value === "bigint" ? `lap ${Number(value) + 1}` : "a lap");

/** The seats in a mask, as words. */
function maskWords(value: unknown): string {
  if (typeof value !== "number" && typeof value !== "bigint") return "unknown";
  const mask = Number(value);
  const seats: string[] = [];
  for (let seat = 0; seat < 8; seat += 1) if (((mask >> seat) & 1) === 1) seats.push(String(seat + 1));
  return seats.length === 0 ? "nobody" : `seat${seats.length === 1 ? "" : "s"} ${seats.join(", ")}`;
}

export function duelEventLine(event: Pick<DuelEvent, "name" | "args">): string {
  const { args } = event;
  switch (event.name) {
    case "TableOpened":
      return `Opened: ${String(args.seats ?? "?")} seats, ${args.staked === true ? "staked in chips" : "for points"}`;
    case "Seated":
      return `Took ${seatOf(args.seat)}`;
    case "Dealt":
      return "Dealt: every number drawn and granted to the other seats";
    case "Played":
      return `${capital(seatOf(args.seat))} sealed a play in ${lapOf(args.lap)}`;
    case "LapClosed":
      return `${capital(lapOf(args.lap))} closed; played: ${maskWords(args.actedMask)}`;
    case "Glanced":
      return `${capital(seatOf(args.seat))} glanced in ${lapOf(args.lap)}`;
    case "Shown":
      return `${capital(seatOf(args.seat))} showed ${seatOf(args.target)} its own number`;
    case "Settled":
      return "Settled: every hidden value made public";
    case "Cancelled":
      return "Cancelled before it filled";
    case "DuelProven":
      return "Proven: signatures checked and the table replayed on chain";
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
