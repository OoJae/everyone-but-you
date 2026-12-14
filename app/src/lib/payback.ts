/**
 * How a finished game's result is written wherever a player reads it, Night and Duel alike:
 * "Paid back 34 (escrow 24, +10)". The older "owed back 34 of 24" read like an error. This says what
 * came back, what went in and the difference. Pure.
 */

/** The minus sign, not a hyphen. */
export const MINUS = "−";

/** "+10", "−6", or "even" when nothing was won or lost. */
export function difference(amount: number): string {
  if (amount === 0) return "even";
  return amount > 0 ? `+${amount}` : `${MINUS}${Math.abs(amount)}`;
}

/** "escrow 24, +10": what goes in the brackets after the amount paid back. */
export function escrowNote(back: number, escrow: number): string {
  return `escrow ${escrow}, ${difference(back - escrow)}`;
}

/** "Paid back 34 (escrow 24, +10)". */
export function paidBackText(back: number, escrow: number): string {
  return `Paid back ${back} (${escrowNote(back, escrow)})`;
}

/** "started on 24, +10": the brackets for a party table, which plays for points and holds no escrow. */
export function pointsNote(end: number, start: number): string {
  return `started on ${start}, ${difference(end - start)}`;
}
