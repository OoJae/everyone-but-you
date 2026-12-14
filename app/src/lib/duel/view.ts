/**
 * Everything a seat's screen derives from its snapshot: the laps as it can see them, the call pot, what
 * it knows of its own number, and, after the flip, the replay check. Pure, so the screens only lay
 * things out and the tests can hold the arithmetic to the rules engine.
 */
import { DUEL, type DuelRules } from "@rules/duel";
import { summarizeBelief, type BeliefSummary } from "../night/useNight.ts";
import { waitingSeats } from "./facts.ts";
import { callPotBase, candidateOdds, houseBound, lapViews, ownMask, type Bound, type LapView } from "./lap.ts";
import { checkReplay, type ReplayCheck } from "./replay.ts";
import type { DuelSnapshot } from "./types.ts";
import { isHouse } from "./house.ts";

export interface SeatKnowledge {
  readonly laps: readonly LapView[];
  /** The lap waiting for plays, or null when none is open. */
  readonly openLap: LapView | null;
  /** The call pot before the split, when every lap's carry is known here. */
  readonly callBase: number | null;
  /** Bounds on this seat's own number from the house's choices (practice only). */
  readonly bounds: readonly Bound[];
  /** The numbers this seat may still be holding, raw 0..63. */
  readonly mask: readonly boolean[];
  readonly odds: readonly number[];
  readonly summary: BeliefSummary;
  /** Seats still to play in the open lap. */
  readonly waiting: readonly number[];
  readonly replay: ReplayCheck | null;
}

export function seatKnowledge(snapshot: DuelSnapshot, rules: DuelRules = DUEL): SeatKnowledge {
  const facts = snapshot.facts;
  const empty = facts === null || facts.status === "filling" || facts.status === "cancelled";
  const laps = empty
    ? []
    : lapViews(
        {
          seats: facts.seats,
          lap: facts.lap,
          over: facts.status === "settling" || facts.status === "settled",
          glanceLap: facts.glanceLap,
          stays: snapshot.stays,
          // After the flip every number is open, this seat's own included.
          numbers: snapshot.flip?.table.numbers ?? snapshot.numbers,
        },
        rules,
      );
  const openLap = facts?.status === "playing" ? (laps[facts.lap] ?? null) : null;
  const callBase = facts === null || empty ? null : callPotBase(laps, facts.seats, rules);
  // The house's rule is public, so its choices bound this seat's number: every seat in practice, and on
  // chain the seats held by the house's keys (a person's choices follow no published rule).
  const bounds =
    facts === null || snapshot.me === null
      ? []
      : snapshot.mode === "practice"
        ? practiceBounds(snapshot)
        : practiceBounds(snapshot, (seat) => isHouse(facts.players[seat]));
  const mask = ownMask(snapshot.glance, snapshot.shownToMe, bounds, rules);
  const odds = candidateOdds(mask);

  const flip = snapshot.flip;
  const recorded = facts?.proven === true ? { owed: facts.owed, allFunded: facts.allFunded } : null;
  const replay = flip === null ? null : checkReplay(flip.table, flip.owed, flip.funded, recorded, rules);
  return {
    laps,
    openLap,
    callBase,
    bounds,
    mask,
    odds,
    summary: summarizeBelief(odds),
    waiting: facts === null ? [] : waitingSeats(facts),
    replay,
  };
}

/**
 * What each house seat's choice in each closed lap says about seat `me`'s number. `isHouseSeat` picks
 * the seats that play the house's published rule (every other seat in practice).
 */
export function practiceBounds(snapshot: DuelSnapshot, isHouseSeat: (seat: number) => boolean = () => true): Bound[] {
  const facts = snapshot.facts;
  const me = snapshot.me;
  if (facts === null || me === null) return [];
  const bounds: Bound[] = [];
  snapshot.stays.forEach((row, lap) => {
    row.forEach((stayed, seat) => {
      if (seat === me || stayed === null || !isHouseSeat(seat)) return;
      const others = snapshot.numbers.filter((number, other): number is number => other !== seat && other !== me && number !== null);
      const bound = houseBound(lap, stayed, others);
      if (bound !== null) bounds.push(bound);
    });
  });
  return bounds;
}
