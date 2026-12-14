/**
 * Everyone But You: the rules of the Duel and the party table.
 *
 * This file is the TypeScript statement of docs/DUEL.md, held by tests to the
 * encrypted contract (contracts/contracts/Duel.sol) and to its plain Solidity
 * replay (contracts/contracts/DuelRules.sol). The app imports it as
 * `@rules/duel`; the solver tunes the practice bot with it.
 *
 * Like index.ts it has no imports, no top-level await and nothing platform
 * specific, so the same file loads under Node's type stripping, under ts-node
 * in CommonJS mode and in a bundler. Keep it that way.
 *
 * Every number is raw, 0 to 63. A player is shown raw + 1. Seats are numbered
 * 0 to `seats - 1`, laps 0 to 2.
 */

// ---------------------------------------------------------------------------
// Constants (fixed, see "Constants" in docs/DUEL.md)
// ---------------------------------------------------------------------------

/**
 * The fixed rule set. Change a value only on the solver's verdict
 * (packages/solver/DUEL-RESULTS.md), here, in DuelRules.sol and in Duel.sol at once.
 */
export const DUEL = {
  numberCount: 64,
  lapCount: 3,
  minSeats: 2,
  maxSeats: 4,
  ante: [1, 1, 5],
  stay: [2, 2, 8],
  glanceCost: 4,
  glanceLine: 32,
  callAnte: 1,
  escrow: 24,
  lapSeconds: 600,
  fillSeconds: 3600,
  missingCall: 255,
} as const satisfies DuelRules;

/**
 * Every constant of a table. Each function takes a rule set as its last,
 * optional argument so the solver can weigh other constants and the tests can
 * use values that cannot collide; everyone else omits it and gets `DUEL`.
 */
export interface DuelRules {
  /** Numbers are drawn from this many values: raw 0 to numberCount - 1. */
  numberCount: number;
  /** Laps per table. */
  lapCount: number;
  /** Fewest seats at a table. */
  minSeats: number;
  /** Most seats at a table. */
  maxSeats: number;
  /** Chips every seat pays at the start of each lap, one entry per lap. */
  ante: readonly number[];
  /** Chips a seat that stays pays in that lap, one entry per lap. */
  stay: readonly number[];
  /** Chips a glance costs, paid into the pot of the lap that is open. */
  glanceCost: number;
  /** A glance tells a seat whether its raw number is at least this. */
  glanceLine: number;
  /** Chips every seat pays into the call pot after the last lap. */
  callAnte: number;
  /** Chips each seat escrows: every ante, every stay, the glance and the call ante. */
  escrow: number;
  /** Seconds a lap stays open before anyone may close it. */
  lapSeconds: number;
  /** Seconds a table may fill before anyone may cancel it. */
  fillSeconds: number;
  /** The distance given to a seat that sent no call in the last lap. */
  missingCall: number;
}

/** Only two-seat tables (the Duel) are staked in chips. */
const STAKED_SEATS = 2;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A table's values as `settle` opens them, with the public facts a verifier fills in. */
export interface DuelTable {
  /** Seats at the table, minSeats to maxSeats. */
  seats: number;
  /** Raw 0 to 63, one per seat in seat order. */
  numbers: readonly number[];
  /** `[lap][seat]`: exactly lapCount laps of one entry per seat. null means the seat did not play. */
  plays: readonly (readonly (DuelPlay | null)[])[];
  /** Per seat: the lap in which it glanced, or null if it never did. */
  glanceLap: readonly (number | null)[];
}

/**
 * One `play`: a STAY or a PASS, and a call. The call is raw 0 to 63 in every
 * lap and counts only in the last one.
 */
export interface DuelPlay {
  stay: boolean;
  call: number;
}

/** How one lap came out. */
export interface LapOutcome {
  lap: number;
  /** Chips in the lap's pot: the carry in, the glances bought in it, every ante and every stay. */
  pot: number;
  /** Per seat: played in this lap and chose STAY. */
  stayed: boolean[];
  /** Seats that take the pot, in seat order: the stayers with the highest number. Empty if nobody stayed. */
  winners: number[];
  /** Per seat: chips taken from this lap's pot. All zero when nobody stayed. */
  shares: number[];
  /** Chips rolled into the next lap or the call pot: the whole pot when nobody stayed, else 0. */
  carryOut: number;
}

/** How the call pot came out. */
export interface CallOutcome {
  /** Chips in the call pot: the carry out of the last lap and every call ante. */
  pot: number;
  /** Per seat: |call - number| if the seat played in the last lap, else missingCall. */
  distances: number[];
  /** Seats with the lowest distance, in seat order. Never empty. */
  winners: number[];
  /** Per seat: chips taken from the call pot. */
  shares: number[];
}

/** A settled table: what a verifier recomputes from the opened values. */
export interface DuelSettlement {
  laps: LapOutcome[];
  call: CallOutcome;
  /** Per seat: the amount owed back, escrow included. The seats' amounts sum to seats * escrow. */
  owed: number[];
}

// ---------------------------------------------------------------------------
// Settlement (see "Settlement, exactly" in docs/DUEL.md)
// ---------------------------------------------------------------------------

/**
 * Settles a table: every lap's pot, the call pot and what each seat is owed.
 * A seat that did not play in a lap passed, and in the last lap sent no call.
 * Throws a RangeError on a malformed table, so a malformed reveal can never
 * pass as a valid table.
 */
export function settleDuel(table: DuelTable, rules: DuelRules = DUEL): DuelSettlement {
  checkTable(table, rules);
  const { seats, numbers } = table;

  const owed: number[] = new Array<number>(seats).fill(rules.escrow);
  const laps: LapOutcome[] = [];
  let carry = 0;
  for (let lap = 0; lap < rules.lapCount; lap++) {
    const outcome = resolveLap(lap, table, carry, rules);
    for (let seat = 0; seat < seats; seat++) {
      owed[seat] += outcome.shares[seat] - lapCost(lap, seat, table, outcome.stayed[seat], rules);
    }
    laps.push(outcome);
    carry = outcome.carryOut;
  }

  const last = table.plays[rules.lapCount - 1];
  const pot = carry + seats * rules.callAnte;
  const distances = numbers.map((number, seat) => {
    const play = last[seat];
    return play === null ? rules.missingCall : Math.abs(play.call - number);
  });
  const best = Math.min(...distances);
  const winners = seatsWhere(distances, (distance) => distance === best);
  const shares = split(pot, winners, seats);
  for (let seat = 0; seat < seats; seat++) owed[seat] += shares[seat] - rules.callAnte;

  return { laps, call: { pot, distances, winners, shares }, owed };
}

/** Resolves lap `lap` given the chips carried into it. */
function resolveLap(lap: number, table: DuelTable, carryIn: number, rules: DuelRules): LapOutcome {
  const { seats, numbers } = table;
  const stayed = table.plays[lap].map((play) => play !== null && play.stay);
  let pot = carryIn;
  for (let seat = 0; seat < seats; seat++) pot += lapCost(lap, seat, table, stayed[seat], rules);

  const best = Math.max(-1, ...numbers.filter((_, seat) => stayed[seat]));
  const winners = seatsWhere(numbers, (number, seat) => stayed[seat] && number === best);
  if (winners.length === 0) {
    return { lap, pot, stayed, winners, shares: new Array<number>(seats).fill(0), carryOut: pot };
  }
  return { lap, pot, stayed, winners, shares: split(pot, winners, seats), carryOut: 0 };
}

/** Chips a seat puts into lap `lap`'s pot: a glance bought in it, the ante, and the stay if it stayed. */
function lapCost(lap: number, seat: number, table: DuelTable, stayed: boolean, rules: DuelRules): number {
  const glance = table.glanceLap[seat] === lap ? rules.glanceCost : 0;
  return glance + rules.ante[lap] + (stayed ? rules.stay[lap] : 0);
}

/**
 * Splits a pot among `winners`: per-seat shares, one entry per seat. Each
 * winner gets `floor(pot / winners)`; the remainder goes to the
 * lowest-numbered winner, so every chip is paid out. Throws a RangeError on a
 * pot that is not a whole number, or on winners that are empty, repeated or
 * not seats.
 */
export function split(pot: number, winners: readonly number[], seats: number): number[] {
  if (!Number.isInteger(pot) || pot < 0) throw new RangeError(`pot must be a whole number, got ${pot}`);
  if (!Number.isInteger(seats) || seats < 1) throw new RangeError(`seats must be a positive whole number, got ${seats}`);
  if (winners.length === 0) throw new RangeError("a pot is split among at least one winner");
  winners.forEach((winner) => checkRange("winner", winner, seats));
  if (new Set(winners).size !== winners.length) throw new RangeError("a seat can win a pot only once");

  const share = Math.floor(pot / winners.length);
  const shares = new Array<number>(seats).fill(0);
  for (const winner of winners) shares[winner] = share;
  shares[Math.min(...winners)] += pot - winners.length * share;
  return shares;
}

/**
 * What each seat is paid when a table settles. At a two-seat table, if both
 * escrows moved each seat is paid what it is owed; otherwise each seat gets
 * back exactly what it put in (`escrow` if its escrow moved, else 0) and the
 * game result is void. Party tables (three or four seats) play for points and
 * pay nothing, so `funded` is ignored there. Throws a RangeError on a seat
 * count out of range, an amount owed out of range, or (two seats) a `funded`
 * that is not one boolean per seat.
 */
export function payouts(owed: readonly number[], funded: readonly boolean[], rules: DuelRules = DUEL): number[] {
  const seats = owed.length;
  checkSeats(seats, rules);
  owed.forEach((amount, seat) => checkRange(`seat ${seat} owed`, amount, seats * rules.escrow + 1));
  if (seats !== STAKED_SEATS) return new Array<number>(seats).fill(0);

  if (funded.length !== seats) throw new RangeError(`funded needs one entry per seat (${seats}), got ${funded.length}`);
  funded.forEach((bit, seat) => {
    if (typeof bit !== "boolean") throw new RangeError(`seat ${seat} funded must be true or false`);
  });
  const allFunded = funded.every((bit) => bit);
  return owed.map((amount, seat) => (allFunded ? amount : funded[seat] ? rules.escrow : 0));
}

// ---------------------------------------------------------------------------
// The deal, the glance and what a seat knows about its own number
// ---------------------------------------------------------------------------

/**
 * Draws every seat's number the way the contract does, from any source of
 * uniform integers: `draw(range)` returns an integer from 0 to range - 1. One
 * draw per seat, in seat order. Practice mode and simulations use it; live
 * tables are drawn on chain.
 */
export function drawDuel(seats: number, draw: (range: number) => number): number[] {
  checkSeats(seats, DUEL);
  const numbers: number[] = [];
  for (let seat = 0; seat < seats; seat++) numbers.push(draw(DUEL.numberCount));
  return numbers;
}

/** The bit a glance reveals: is the raw number at least `glanceLine` (shown "33 or higher")? */
export function glanceBit(number: number, rules: DuelRules = DUEL): boolean {
  checkRange("number", number, rules.numberCount);
  return number >= rules.glanceLine;
}

/**
 * A seat's knowledge of its own number (raw 0..63) from its glance and from a
 * Show: one entry per raw number, true where the number is still possible.
 * A shown number is the number, so it wins over the glance. A glance of true
 * leaves the numbers at or above `glanceLine`, false the ones below. With
 * neither, every number is possible.
 */
export function ownCandidates(glance: boolean | null, shown: number | null, rules: DuelRules = DUEL): boolean[] {
  if (shown !== null) checkRange("shown", shown, rules.numberCount);
  const candidates: boolean[] = [];
  for (let number = 0; number < rules.numberCount; number++) {
    if (shown !== null) candidates.push(number === shown);
    else if (glance !== null) candidates.push(glance === (number >= rules.glanceLine));
    else candidates.push(true);
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// The practice bot
// ---------------------------------------------------------------------------

/**
 * The practice bot: parameters from packages/solver/DUEL-RESULTS.md. Per lap,
 * the bot stays iff the highest number it sees is at or below this (raw).
 */
export const DUEL_BOT: { stayAtOrBelow: readonly number[] } = {
  stayAtOrBelow: [58, 61, 34],
};

/**
 * The bot's play in lap `lap`, given the numbers it sees (every other seat's).
 * It stays iff the highest of them is at or below `DUEL_BOT.stayAtOrBelow[lap]`,
 * and always calls the median guess (31 with 64 numbers): its own number is
 * drawn independently of the ones it sees. The call counts only in the last lap.
 */
export function botPlay(lap: number, seen: readonly number[], rules: DuelRules = DUEL): DuelPlay {
  checkRange("lap", lap, rules.lapCount);
  if (seen.length < 1 || seen.length > rules.maxSeats - 1) {
    throw new RangeError(`the bot sees 1 to ${rules.maxSeats - 1} numbers, got ${seen.length}`);
  }
  seen.forEach((number, index) => checkRange(`seen ${index}`, number, rules.numberCount));
  return {
    stay: Math.max(...seen) <= DUEL_BOT.stayAtOrBelow[lap],
    call: Math.floor((rules.numberCount - 1) / 2),
  };
}

// ---------------------------------------------------------------------------
// Checks and small helpers
// ---------------------------------------------------------------------------

/** Seats, in order, whose value passes `keep`. */
function seatsWhere(values: readonly number[], keep: (value: number, seat: number) => boolean): number[] {
  const seats: number[] = [];
  values.forEach((value, seat) => {
    if (keep(value, seat)) seats.push(seat);
  });
  return seats;
}

function checkTable(table: DuelTable, rules: DuelRules): void {
  const { seats } = table;
  checkSeats(seats, rules);
  checkLength("numbers", table.numbers, seats);
  table.numbers.forEach((number, seat) => checkRange(`seat ${seat} number`, number, rules.numberCount));
  if (table.plays.length !== rules.lapCount) {
    throw new RangeError(`a table has exactly ${rules.lapCount} laps of plays, got ${table.plays.length}`);
  }
  table.plays.forEach((lap, index) => {
    checkLength(`lap ${index} plays`, lap, seats);
    lap.forEach((play, seat) => {
      if (play === null) return;
      if (typeof play.stay !== "boolean") throw new RangeError(`lap ${index} seat ${seat} stay must be true or false`);
      checkRange(`lap ${index} seat ${seat} call`, play.call, rules.numberCount);
    });
  });
  checkLength("glanceLap", table.glanceLap, seats);
  table.glanceLap.forEach((lap, seat) => {
    if (lap !== null) checkRange(`seat ${seat} glance lap`, lap, rules.lapCount);
  });
}

function checkSeats(seats: number, rules: DuelRules): void {
  if (!Number.isInteger(seats) || seats < rules.minSeats || seats > rules.maxSeats) {
    throw new RangeError(`seats must be a whole number from ${rules.minSeats} to ${rules.maxSeats}, got ${seats}`);
  }
}

function checkLength(name: string, values: readonly unknown[], seats: number): void {
  if (values.length !== seats) throw new RangeError(`${name} needs one entry per seat (${seats}), got ${values.length}`);
}

function checkRange(name: string, value: number, count: number): void {
  if (!Number.isInteger(value) || value < 0 || value >= count) {
    throw new RangeError(`${name} must be a whole number from 0 to ${count - 1}, got ${value}`);
  }
}
