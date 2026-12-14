/**
 * Seeded random tables for the Duel's tests: every seat count, missed plays, glances in any lap. Not
 * imported by the app.
 */
import { DUEL, type DuelPlay, type DuelTable } from "@rules/duel";

export type Draw = (range: number) => number;

/** A small seeded generator, so the random tables are the same on every run. */
export function seeded(seed: number): Draw {
  let state = seed >>> 0;
  return (range) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * range);
  };
}

export function randomTable(draw: Draw, seats = DUEL.minSeats + draw(DUEL.maxSeats - DUEL.minSeats + 1)): DuelTable {
  const numbers = Array.from({ length: seats }, () => draw(DUEL.numberCount));
  const plays: (DuelPlay | null)[][] = Array.from({ length: DUEL.lapCount }, (_, lap) =>
    Array.from({ length: seats }, () =>
      draw(8) === 0 ? null : { stay: draw(2) === 0, call: lap === DUEL.lapCount - 1 ? draw(DUEL.numberCount) : 0 },
    ),
  );
  const glanceLap = Array.from({ length: seats }, () => (draw(3) === 0 ? draw(DUEL.lapCount) : null));
  return { seats, numbers, plays, glanceLap };
}

/** `actedMasks` as the contract would record them for a table. */
export function actedMasksOf(table: DuelTable): number[] {
  return table.plays.map((row) => row.reduce((mask, play, seat) => (play === null ? mask : mask | (1 << seat)), 0));
}
