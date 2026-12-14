/**
 * The replay check: the table recomputed by the rules engine from its opened values, compared seat by
 * seat with what the contract opened and, once `proveDuel` has run, with what it recorded in the clear.
 * Pure, so the flip, the verify page and the tests agree on what "matches" means.
 */
import { DUEL, payouts, settleDuel, type DuelRules, type DuelSettlement, type DuelTable } from "@rules/duel";

export interface SeatCheck {
  readonly seat: number;
  /** `owed` from the rules engine's replay. */
  readonly replayed: number;
  /** `owed` as the contract opened it. */
  readonly opened: number;
  /** `owed` as `proveDuel` recorded it, or null before it ran. */
  readonly recorded: number | null;
  readonly matches: boolean;
}

export interface ReplayCheck {
  /** Null when the opened values are not a valid table; `error` then says why. */
  readonly settlement: DuelSettlement | null;
  readonly seats: readonly SeatCheck[];
  /** Every chip put in comes back out: the sum of `owed` is seats × escrow. */
  readonly conserved: boolean;
  /** What each seat is paid (two-seat tables), from the opened `owed` and `funded`. Null on party tables. */
  readonly paid: readonly number[] | null;
  readonly ok: boolean;
  readonly error: string | null;
}

/** What `proveDuel` recorded, from the table's public facts. */
export interface Recorded {
  readonly owed: readonly number[];
  readonly allFunded: boolean;
}

export function checkReplay(
  table: DuelTable,
  opened: readonly number[],
  funded: readonly boolean[] | null,
  recorded: Recorded | null,
  rules: DuelRules = DUEL,
): ReplayCheck {
  let settlement: DuelSettlement;
  try {
    settlement = settleDuel(table, rules);
  } catch (error) {
    return {
      settlement: null,
      seats: [],
      conserved: false,
      paid: null,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const seats: SeatCheck[] = settlement.owed.map((replayed, seat) => {
    const openedOwed = opened[seat] ?? -1;
    const recordedOwed = recorded === null ? null : (recorded.owed[seat] ?? -1);
    return {
      seat,
      replayed,
      opened: openedOwed,
      recorded: recordedOwed,
      matches: replayed === openedOwed && (recordedOwed === null || recordedOwed === openedOwed),
    };
  });
  const conserved = opened.reduce((sum, owed) => sum + owed, 0) === table.seats * rules.escrow;
  const allFunded = funded === null ? true : funded.every(Boolean);
  const fundedAgrees = recorded === null || funded === null || recorded.allFunded === allFunded;
  const paid = funded === null ? null : payouts(opened, funded, rules);
  return {
    settlement,
    seats,
    conserved,
    paid,
    ok: seats.length === opened.length && seats.every((seat) => seat.matches) && conserved && fundedAgrees,
    error: null,
  };
}
