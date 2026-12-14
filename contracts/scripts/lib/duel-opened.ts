/**
 * The values a settled Duel table opens, as `Duel.handlesToOpen` lists them and `Duel.proveDuel` decodes them
 * (docs/DUEL.md, "Encrypted values"). Shared by the scripts and the tests. Dependency-free apart from ethers,
 * so the play script does not rely on the TypeScript rules engine.
 *
 * Order: every seat's number; for lap 0, 1, 2 and each seat, the STAY flag if the seat played that lap; the
 * call of each seat that played lap 2; every seat's owed amount; on two-seat tables, every seat's funded bit.
 */
import { AbiCoder } from "ethers";

/** No glance lap, no Show target: the contract's 255. */
export const NONE = 255;

/** The public facts a decoder needs, read from `tableInfo`. */
export type DuelFacts = {
  seats: number;
  staked: boolean;
  /** For each lap, the seats that played in it. */
  actedMasks: number[];
  /** For each seat, the lap it glanced in, or {@link NONE}. */
  glanceLap: number[];
};

/** A settled table's opened values, decoded. */
export type OpenedDuel = {
  /** Each seat's number, raw 0 to 63. */
  numbers: number[];
  /** `stays[lap][seat]`: true for STAY, false for PASS, null if the seat did not play that lap. */
  stays: (boolean | null)[][];
  /** Each seat's call sent with lap 2, or null if it did not play lap 2. */
  calls: (number | null)[];
  /** What each seat is owed. */
  owed: number[];
  /** Each seat's funded bit at a two-seat table; empty at a party table. */
  funded: boolean[];
};

/** The shape of `Duel.tableInfo` as ethers returns it. */
type InfoLike = {
  seats: bigint | number;
  staked: boolean;
  actedMasks: readonly (bigint | number)[];
  glanceLap: readonly (bigint | number)[];
};

/** The facts of a table, from `tableInfo`. */
export function factsOf(info: InfoLike): DuelFacts {
  return {
    seats: Number(info.seats),
    staked: info.staked,
    actedMasks: info.actedMasks.map(Number),
    glanceLap: info.glanceLap.map(Number),
  };
}

/** Whether `seat` is in `mask`. */
export function hasSeat(mask: number, seat: number): boolean {
  return ((mask >> seat) & 1) === 1;
}

/** The value kinds of `handlesToOpen`, in order, with the seat (and lap) of each. */
export function openedSlots(
  facts: DuelFacts,
): { kind: "number" | "stay" | "call" | "owed" | "funded"; seat: number; lap?: number }[] {
  const seats = [...Array(facts.seats).keys()];
  return [
    ...seats.map((seat) => ({ kind: "number" as const, seat })),
    ...[0, 1, 2].flatMap((lap) =>
      seats
        .filter((seat) => hasSeat(facts.actedMasks[lap], seat))
        .map((seat) => ({ kind: "stay" as const, seat, lap })),
    ),
    ...seats.filter((seat) => hasSeat(facts.actedMasks[2], seat)).map((seat) => ({ kind: "call" as const, seat })),
    ...seats.map((seat) => ({ kind: "owed" as const, seat })),
    ...(facts.staked ? seats.map((seat) => ({ kind: "funded" as const, seat })) : []),
  ];
}

/** ABI types of the opened values, in order: one 32-byte word each. */
export function openedTypes(facts: DuelFacts): string[] {
  return openedSlots(facts).map((slot) => (slot.kind === "stay" || slot.kind === "funded" ? "bool" : "uint8"));
}

/** Decodes the ABI-encoded cleartexts of `handlesToOpen`. */
export function decodeDuel(facts: DuelFacts, cleartexts: string): OpenedDuel {
  const values = AbiCoder.defaultAbiCoder().decode(openedTypes(facts), cleartexts);
  const opened: OpenedDuel = {
    numbers: Array(facts.seats).fill(0),
    stays: [0, 1, 2].map(() => Array(facts.seats).fill(null)),
    calls: Array(facts.seats).fill(null),
    owed: Array(facts.seats).fill(0),
    funded: [],
  };
  openedSlots(facts).forEach((slot, i) => {
    const value = values[i] as bigint | boolean;
    if (slot.kind === "number") opened.numbers[slot.seat] = Number(value);
    else if (slot.kind === "stay") opened.stays[slot.lap!][slot.seat] = value as boolean;
    else if (slot.kind === "call") opened.calls[slot.seat] = Number(value);
    else if (slot.kind === "owed") opened.owed[slot.seat] = Number(value);
    else opened.funded[slot.seat] = value as boolean;
  });
  return opened;
}

/** Encodes opened values the way the key network signs them. Values of seats that did not play are skipped. */
export function encodeDuel(facts: DuelFacts, opened: OpenedDuel): string {
  const values = openedSlots(facts).map((slot) => {
    if (slot.kind === "number") return opened.numbers[slot.seat];
    if (slot.kind === "stay") return opened.stays[slot.lap!][slot.seat] ?? false;
    if (slot.kind === "call") return opened.calls[slot.seat] ?? 0;
    if (slot.kind === "owed") return opened.owed[slot.seat];
    return opened.funded[slot.seat];
  });
  return AbiCoder.defaultAbiCoder().encode(openedTypes(facts), values);
}

/** One value per seat: the contract's per-seat arrays are fixed at four. */
export type Four<T> = [T, T, T, T];

/** A table in the shape of `DuelRules.Table`, for the plain Solidity replay. */
export type RulesTable = {
  seats: number;
  numbers: Four<number>;
  stays: [Four<boolean>, Four<boolean>, Four<boolean>];
  calls: Four<number>;
  actedMasks: [number, number, number];
  glanceLap: Four<number>;
};

/** Fills four seats. */
function four<T>(values: readonly T[], fill: T): Four<T> {
  const at = (seat: number) => (seat < values.length ? values[seat] : fill);
  return [at(0), at(1), at(2), at(3)];
}

/** The opened values and the public facts as `DuelRules.replay` takes them. */
export function toRulesTable(facts: DuelFacts, opened: OpenedDuel): RulesTable {
  const stays = (lap: number) =>
    four(
      opened.stays[lap].map((stay) => stay ?? false),
      false,
    );
  return {
    seats: facts.seats,
    numbers: four(opened.numbers, 0),
    stays: [stays(0), stays(1), stays(2)],
    calls: four(
      opened.calls.map((call) => call ?? 0),
      0,
    ),
    actedMasks: [facts.actedMasks[0], facts.actedMasks[1], facts.actedMasks[2]],
    glanceLap: four(facts.glanceLap.slice(0, facts.seats), NONE),
  };
}
