/**
 * The values a settled table opens, in the order of `handlesToOpen(id)` (docs/DUEL.md, "Encrypted
 * values"), and how they become a `DuelTable` for the rules engine. Pure: shared by the flip, the verify
 * page and the tests.
 *
 *   every seat's number, in seat order
 *   for lap 0, 1, 2 and each seat in order: its STAY handle, only if it played in that lap
 *   the call of each seat that played in lap 2
 *   every seat's owed
 *   on two-seat tables, every seat's funded
 *
 * The list's length depends on the public masks, so the layout is computed from the table's facts.
 */
import { DUEL, type DuelPlay, type DuelRules, type DuelTable } from "@rules/duel";
import { inMask } from "./facts.ts";
import type { TableFacts } from "./types.ts";

export type OpenedEntry =
  | { readonly kind: "number"; readonly seat: number }
  | { readonly kind: "stay"; readonly lap: number; readonly seat: number }
  | { readonly kind: "call"; readonly seat: number }
  | { readonly kind: "owed"; readonly seat: number }
  | { readonly kind: "funded"; readonly seat: number };

export type LayoutFacts = Pick<TableFacts, "seats" | "staked" | "actedMasks">;

/** What each opened value is, in the contract's order. */
export function openedLayout(facts: LayoutFacts, rules: DuelRules = DUEL): OpenedEntry[] {
  const seats = Array.from({ length: facts.seats }, (_, seat) => seat);
  const entries: OpenedEntry[] = seats.map((seat) => ({ kind: "number", seat }));
  for (let lap = 0; lap < rules.lapCount; lap += 1) {
    const mask = facts.actedMasks[lap] ?? 0;
    for (const seat of seats) if (inMask(mask, seat)) entries.push({ kind: "stay", lap, seat });
  }
  const lastMask = facts.actedMasks[rules.lapCount - 1] ?? 0;
  for (const seat of seats) if (inMask(lastMask, seat)) entries.push({ kind: "call", seat });
  for (const seat of seats) entries.push({ kind: "owed", seat });
  if (facts.staked) for (const seat of seats) entries.push({ kind: "funded", seat });
  return entries;
}

/** A short label for an opened value, for tables that list them. Seats are shown from 1. */
export function openedLabel(entry: OpenedEntry): string {
  switch (entry.kind) {
    case "number":
      return `number, seat ${entry.seat + 1}`;
    case "stay":
      return `stay, lap ${entry.lap + 1}, seat ${entry.seat + 1}`;
    case "call":
      return `call, seat ${entry.seat + 1}`;
    case "owed":
      return `owed, seat ${entry.seat + 1}`;
    case "funded":
      return `funded, seat ${entry.seat + 1}`;
  }
}

export interface DecodedTable {
  readonly table: DuelTable;
  readonly owed: number[];
  /** Two-seat tables only. */
  readonly funded: boolean[] | null;
}

/** The opened values do not fit the rules' ranges or the table's layout. Nothing decoded from them can be trusted. */
export class OpenedValuesError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "OpenedValuesError";
  }
}

/**
 * Turns the opened values into the rules engine's table. Seats that did not play in a lap passed and
 * sent no call; the glance laps are public facts. Calls in laps 0 and 1 are never opened (they do not
 * count) and are given as 0.
 * @throws {OpenedValuesError} when the count or any value is out of range.
 */
export function decodeOpened(
  words: readonly bigint[],
  facts: LayoutFacts & Pick<TableFacts, "glanceLap">,
  rules: DuelRules = DUEL,
): DecodedTable {
  const layout = openedLayout(facts, rules);
  if (words.length !== layout.length) {
    throw new OpenedValuesError(`Expected ${layout.length} opened values for this table, got ${words.length}.`);
  }
  const seats = facts.seats;
  const numbers: number[] = new Array<number>(seats).fill(0);
  const stays: (boolean | null)[][] = Array.from({ length: rules.lapCount }, () => new Array<boolean | null>(seats).fill(null));
  const calls: number[] = new Array<number>(seats).fill(0);
  const owed: number[] = new Array<number>(seats).fill(0);
  const funded: boolean[] = new Array<boolean>(seats).fill(false);
  const maxOwed = seats * rules.escrow;

  layout.forEach((entry, index) => {
    const word = words[index] as bigint;
    const label = openedLabel(entry);
    switch (entry.kind) {
      case "number":
        numbers[entry.seat] = small(word, rules.numberCount - 1, label);
        break;
      case "stay":
        (stays[entry.lap] as (boolean | null)[])[entry.seat] = flag(word, label);
        break;
      case "call":
        calls[entry.seat] = small(word, rules.numberCount - 1, label);
        break;
      case "owed":
        owed[entry.seat] = small(word, maxOwed, label);
        break;
      case "funded":
        funded[entry.seat] = flag(word, label);
        break;
    }
  });

  const last = rules.lapCount - 1;
  const plays: (DuelPlay | null)[][] = stays.map((row, lap) =>
    row.map((stay, seat) => (stay === null ? null : { stay, call: lap === last ? (calls[seat] as number) : 0 })),
  );
  const glanceLap = Array.from({ length: seats }, (_, seat) => facts.glanceLap[seat] ?? null);
  return { table: { seats, numbers, plays, glanceLap }, owed, funded: facts.staked ? funded : null };
}

function small(word: bigint, max: number, label: string): number {
  if (word < 0n || word > BigInt(max)) throw new OpenedValuesError(`The opened ${label} is ${word}, outside 0 to ${max}.`);
  return Number(word);
}

function flag(word: bigint, label: string): boolean {
  if (word !== 0n && word !== 1n) throw new OpenedValuesError(`The opened ${label} is ${word}, not a yes or no.`);
  return word === 1n;
}
