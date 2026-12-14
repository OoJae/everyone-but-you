/**
 * The end-of-game acknowledgement of a good call: an exact or near call in the Night, the closest call
 * at a Duel or party table. Pure, so the words are tested; the screens only lay the stamp out.
 * Numbers in, raw (0 to 63); numbers in the words, shown (1 to 64).
 */
import { CALL_EXACT, CALL_NEAR, CALL_NEAR_RANGE, type CallOutcome } from "@rules";

export interface Cheer {
  /** Exact in both games; near is the Night's within-range prize; closest is the Duel's call pot. */
  readonly kind: "exact" | "near" | "closest";
  /** The word on the stamp. */
  readonly title: string;
  /** What it paid, in a few words: "pays 12", "takes 2 chips". */
  readonly pays: string;
  /** One sentence under the stamp. */
  readonly detail: string;
}

/** The Night: a stamp for an exact or near call, null for a miss or no call. */
export function nightCheer(call: CallOutcome, number: number): Cheer | null {
  if (call.call === null) return null;
  const shownCall = call.call + 1;
  const off = Math.abs(call.call - number);
  if (call.result === "exact") {
    return {
      kind: "exact",
      title: "Exact!",
      pays: `pays ${CALL_EXACT}`,
      detail: `You named your own number, ${shownCall}, without ever seeing it.`,
    };
  }
  if (call.result === "near") {
    return {
      kind: "near",
      title: `Within ${CALL_NEAR_RANGE}`,
      pays: `pays ${CALL_NEAR}`,
      detail: `You called ${shownCall} and wore ${number + 1}: ${off} off.`,
    };
  }
  return null;
}

export interface DuelCallFacts {
  /** This seat's number and its call in the last lap (null if it sent none), raw. */
  readonly number: number;
  readonly call: number | null;
  /** The seats that take the call pot, and each seat's share of it. */
  readonly winners: readonly number[];
  readonly shares: readonly number[];
  readonly seat: number;
  /** The unit for this seat's share: "chips", "chip", "points" or "point". */
  readonly unit: string;
  /** Names of the other winners, for a shared pot. */
  readonly others: readonly string[];
}

/** The Duel: a stamp when this seat's call takes (or shares) the call pot, null otherwise. */
export function duelCheer(facts: DuelCallFacts): Cheer | null {
  if (facts.call === null || !facts.winners.includes(facts.seat)) return null;
  const share = facts.shares[facts.seat] ?? 0;
  const off = Math.abs(facts.call - facts.number);
  const exact = off === 0;
  const shared = facts.others.length > 0 ? `, shared with ${facts.others.join(" and ")}` : "";
  return {
    kind: exact ? "exact" : "closest",
    title: exact ? "Exact!" : "Closest call",
    pays: `takes ${share} ${facts.unit}`,
    detail: exact
      ? `You called ${facts.call + 1} and wore ${facts.number + 1}: the call pot is yours${shared}.`
      : `You called ${facts.call + 1} and wore ${facts.number + 1}, ${off} off: the closest call${shared}.`,
  };
}
