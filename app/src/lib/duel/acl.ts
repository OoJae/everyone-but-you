/**
 * The verify page's access-list check, per seat: the seat's own number may reach its own player only
 * through a Show. Pure: the caller reads the ACL and the table's events, this decides what they mean.
 *
 * The ACL never takes a grant back, so `persistAllowed(handle, player) == false` now means the player
 * was never on its own number's list. When it is true, every grant in the ACL's log must sit in a
 * transaction that emitted `Shown` with this seat as the target.
 */
import type { Hex } from "viem";

export interface SeatAclInput {
  readonly seat: number;
  /** `persistAllowed(numberHandle(seat), player)`, read now. */
  readonly allowedNow: boolean;
  /** The seats whose `show` named this seat, from the public facts (`showTarget`). */
  readonly showedBy: readonly number[];
  /** Transactions of the `Shown` events naming this seat. Null when the events could not be searched. */
  readonly shownTxs: readonly Hex[] | null;
  /** Transactions in which the ACL's log grants this handle to this player. Null when it could not be searched. */
  readonly grantTxs: readonly Hex[] | null;
}

export type SeatAclStatus = "never" | "shown" | "unexplained" | "unknown";

export interface SeatAclVerdict {
  readonly seat: number;
  readonly status: SeatAclStatus;
  /** True when the rule holds, false when it is broken, null when the public data cannot tell. */
  readonly ok: boolean | null;
  /** Grants with no Show to account for them. */
  readonly strayGrants: readonly Hex[];
  readonly sentence: string;
}

function seatWords(seats: readonly number[]): string {
  const names = seats.map((seat) => `seat ${seat + 1}`);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const same = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

export function seatAclVerdict(input: SeatAclInput): SeatAclVerdict {
  const { seat, allowedNow, showedBy, shownTxs, grantTxs } = input;
  const base = { seat, strayGrants: [] as Hex[] };
  const name = `Seat ${seat + 1}`;

  if (!allowedNow) {
    // No revocation exists, so "not allowed now" settles it, whatever the log search found.
    if (grantTxs !== null && grantTxs.length > 0) {
      return {
        ...base,
        status: "unknown",
        ok: null,
        sentence: `${name}'s player is not on its own number's list now, yet the log shows a grant. The endpoints may disagree; read it again.`,
      };
    }
    return { ...base, status: "never", ok: true, sentence: `${name}'s player was never on its own number's list.` };
  }

  if (showedBy.length === 0) {
    return {
      ...base,
      status: "unexplained",
      ok: false,
      strayGrants: grantTxs ?? [],
      sentence: `${name}'s player is on its own number's list, and no seat showed it its number.`,
    };
  }

  if (grantTxs === null) {
    return {
      ...base,
      status: "shown",
      ok: true,
      sentence: `${name}'s player is on its own number's list, as the Show by ${seatWords(showedBy)} allows. The log could not be searched to match the grant to that transaction.`,
    };
  }
  if (grantTxs.length === 0) {
    return {
      ...base,
      status: "unknown",
      ok: null,
      sentence: `${name}'s player is on its own number's list, but the log search found no grant: the endpoints searched too few blocks.`,
    };
  }
  if (shownTxs === null) {
    return {
      ...base,
      status: "unknown",
      ok: null,
      sentence: `${name}'s player is on its own number's list after a Show by ${seatWords(showedBy)}, but the table's events could not be searched to match the grant.`,
    };
  }
  const stray = grantTxs.filter((grant) => !shownTxs.some((tx) => same(tx, grant)));
  if (stray.length > 0) {
    return {
      ...base,
      status: "unexplained",
      ok: false,
      strayGrants: stray,
      sentence: `${name}'s player was granted its own number in ${stray.length === 1 ? "a transaction" : `${stray.length} transactions`} that showed it nothing.`,
    };
  }
  return {
    ...base,
    status: "shown",
    ok: true,
    sentence: `${name}'s player is on its own number's list only through the Show by ${seatWords(showedBy)}.`,
  };
}

/** For each seat, the seats whose `show` named it. */
export function showedByOf(showTarget: readonly (number | null)[], seats: number): number[][] {
  return Array.from({ length: seats }, (_, seat) =>
    showTarget.flatMap((target, from) => (target === seat ? [from] : [])),
  );
}
