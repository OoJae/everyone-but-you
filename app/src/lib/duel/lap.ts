/**
 * What one seat can work out about the laps from what it may read: the public facts (antes, glances,
 * who played), every other seat's number, and every seat's STAY or PASS once a lap has closed. Pure, so
 * the pot arithmetic is tested against the rules engine.
 *
 * A seat never sees its own number, so the result of a lap where it stayed with someone else stays
 * sealed until the flip; every other lap is fully known to it (docs/DUEL.md, "Settlement, exactly").
 */
import { DUEL, DUEL_BOT, ownCandidates, split, type DuelRules } from "@rules/duel";

export interface LapView {
  readonly lap: number;
  readonly ante: number;
  readonly stayCost: number;
  /** Seats that glanced while this lap was open. */
  readonly glancers: readonly number[];
  /** Chips rolled in from earlier laps, or null when an earlier lap's choices are not known here. */
  readonly carryIn: number | null;
  /** The carry, every seat's ante and the glances: the pot before anyone's stay. */
  readonly base: number | null;
  /** True once the lap has closed. */
  readonly closed: boolean;
  /** Per seat, once the lap closed and this seat could read every choice. */
  readonly stayed: readonly boolean[] | null;
  /** `base` plus every stay. Null until the choices are known. */
  readonly pot: number | null;
  readonly outcome: LapOutcomeView | null;
  /** Chips this lap rolls into the next, or null when not known here. */
  readonly carryOut: number | null;
}

export type LapOutcomeView =
  /** Nobody stayed: the pot rolls on. */
  | { readonly kind: "rolled" }
  /** Decided, as far as this seat can see: every stayer's number is known to it. */
  | { readonly kind: "won"; readonly winners: readonly number[]; readonly shares: readonly number[] }
  /** This seat stayed with others; who won depends on its own number. `best` is the highest other stayer. */
  | { readonly kind: "sealed"; readonly stayers: readonly number[]; readonly unknown: readonly number[]; readonly best: number | null };

export interface LapInput {
  readonly seats: number;
  /** `TableFacts.lap`: the open lap, or 3 once every lap is closed. */
  readonly lap: number;
  /** True once the table is past playing (settling or settled): every lap is closed. */
  readonly over: boolean;
  readonly glanceLap: readonly (number | null)[];
  /** [lap][seat]: true STAY, false PASS, null unknown. */
  readonly stays: readonly (readonly (boolean | null)[])[];
  /** The numbers this seat knows, per seat; null where it does not. */
  readonly numbers: readonly (number | null)[];
}

/** Every lap dealt so far (the closed ones and the open one), as this seat can see it. */
export function lapViews(input: LapInput, rules: DuelRules = DUEL): LapView[] {
  const last = input.over ? rules.lapCount - 1 : Math.min(input.lap, rules.lapCount - 1);
  const views: LapView[] = [];
  let carry: number | null = 0;
  for (let lap = 0; lap <= last; lap += 1) {
    const view = lapView(input, lap, carry, rules);
    views.push(view);
    carry = view.carryOut;
  }
  return views;
}

function lapView(input: LapInput, lap: number, carryIn: number | null, rules: DuelRules): LapView {
  const { seats } = input;
  const ante = rules.ante[lap] ?? 0;
  const stayCost = rules.stay[lap] ?? 0;
  const glancers = seatRange(seats).filter((seat) => input.glanceLap[seat] === lap);
  const base = carryIn === null ? null : carryIn + seats * ante + glancers.length * rules.glanceCost;
  const closed = input.over || lap < input.lap;

  const row = input.stays[lap];
  const known = closed && row !== undefined && seatRange(seats).every((seat) => typeof row[seat] === "boolean");
  const stayed = known ? seatRange(seats).map((seat) => row?.[seat] === true) : null;
  if (stayed === null) {
    return { lap, ante, stayCost, glancers, carryIn, base, closed, stayed, pot: null, outcome: null, carryOut: null };
  }

  const stayers = seatRange(seats).filter((seat) => stayed[seat]);
  const pot = base === null ? null : base + stayers.length * stayCost;
  if (stayers.length === 0) {
    return { lap, ante, stayCost, glancers, carryIn, base, closed, stayed, pot, outcome: { kind: "rolled" }, carryOut: pot };
  }

  if (stayers.length === 1) {
    // A lone stayer takes the pot outright, whatever its number.
    const shares = pot === null ? [] : split(pot, stayers, seats);
    return { lap, ante, stayCost, glancers, carryIn, base, closed, stayed, pot, outcome: { kind: "won", winners: stayers, shares }, carryOut: 0 };
  }
  const unknown = stayers.filter((seat) => input.numbers[seat] === null || input.numbers[seat] === undefined);
  const knownNumbers = stayers.filter((seat) => !unknown.includes(seat)).map((seat) => input.numbers[seat] as number);
  const best = knownNumbers.length === 0 ? null : Math.max(...knownNumbers);
  if (unknown.length > 0 || best === null) {
    const outcome: LapOutcomeView = { kind: "sealed", stayers, unknown, best };
    return { lap, ante, stayCost, glancers, carryIn, base, closed, stayed, pot, outcome, carryOut: 0 };
  }
  const winners = stayers.filter((seat) => input.numbers[seat] === best);
  const shares = pot === null ? [] : split(pot, winners, seats);
  return { lap, ante, stayCost, glancers, carryIn, base, closed, stayed, pot, outcome: { kind: "won", winners, shares }, carryOut: 0 };
}

/** The call pot before it is split: what the last lap rolls on plus every seat's call ante. */
export function callPotBase(laps: readonly LapView[], seats: number, rules: DuelRules = DUEL): number | null {
  const last = laps[rules.lapCount - 1];
  if (last === undefined || last.carryOut === null) return null;
  return last.carryOut + seats * rules.callAnte;
}

/** The open lap's pot in words: "carry 3 + antes 2 × 2 + glance 1 = 8". */
export function potSentence(view: LapView, seats: number, rules: DuelRules = DUEL): string {
  if (view.base === null) return "Not known here: an earlier lap's choices could not be read.";
  const parts: string[] = [];
  if ((view.carryIn ?? 0) > 0) parts.push(`carry ${view.carryIn}`);
  parts.push(`antes ${seats} × ${view.ante}`);
  if (view.glancers.length > 0) {
    parts.push(`${view.glancers.length === 1 ? "glance" : "glances"} ${view.glancers.length * rules.glanceCost}`);
  }
  return `${parts.join(" + ")} = ${view.base}`;
}

/** Uniform odds over the numbers still possible. All zeros when the mask is empty. */
export function candidateOdds(mask: readonly boolean[]): number[] {
  const count = mask.filter(Boolean).length;
  return mask.map((possible) => (possible && count > 0 ? 1 / count : 0));
}

/** A bound on the seat's own number, raw: at most `atMost`, or above `above`. */
export interface Bound {
  readonly lap: number;
  readonly atMost?: number;
  readonly above?: number;
}

/**
 * What the house bot's choice says about the human's number. The bot stays exactly when the highest
 * number it sees is at most its lap threshold (packages/solver/DUEL-RESULTS.md), and the human is one
 * of the numbers it sees. When another number it sees is already above the threshold, the bot passes
 * whatever the human holds, and the choice says nothing.
 */
export function houseBound(
  lap: number,
  stayed: boolean,
  othersSeenByBot: readonly number[],
  thresholds: readonly number[] = DUEL_BOT.stayAtOrBelow,
): Bound | null {
  const threshold = thresholds[lap];
  if (threshold === undefined) return null;
  if (othersSeenByBot.some((number) => number > threshold)) return null;
  return stayed ? { lap, atMost: threshold } : { lap, above: threshold };
}

/**
 * The house's public rule for a lap, in words and on the shown scale (1 to 64), for a practice seat to
 * read before it chooses: the house stays exactly when the highest number it sees is at most the lap's
 * threshold. At a two-seat Duel the only number it sees is the player's.
 */
export function houseRule(lap: number, seats: number, thresholds: readonly number[] = DUEL_BOT.stayAtOrBelow): string | null {
  const threshold = thresholds[lap];
  if (threshold === undefined) return null;
  const line = threshold + 1;
  return seats > 2
    ? `House rule this lap: each house seat stays if the highest number it sees is ${line} or lower, and passes otherwise.`
    : `House rule this lap: the house stays if the number it sees, yours, is ${line} or lower, and passes otherwise.`;
}

/** The seat's own possible numbers: the engine's mask from its glance and any Show, narrowed by bounds. */
export function ownMask(glance: boolean | null, shown: number | null, bounds: readonly Bound[], rules: DuelRules = DUEL): boolean[] {
  const base = ownCandidates(glance, shown, rules);
  const narrowed = base.map(
    (possible, raw) =>
      possible &&
      bounds.every((bound) => (bound.atMost === undefined || raw <= bound.atMost) && (bound.above === undefined || raw > bound.above)),
  );
  // Bounds that contradict the protocol's own answers are ignored rather than leaving nothing possible.
  return narrowed.some(Boolean) ? narrowed : base;
}

function seatRange(seats: number): number[] {
  return Array.from({ length: seats }, (_, seat) => seat);
}
