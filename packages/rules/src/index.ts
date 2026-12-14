/**
 * Everyone But You: the rules of the Night.
 *
 * This file is the only implementation of the Night's rules outside Solidity.
 * It follows docs/RULES.md and is shared by the contract tests, the app (live
 * play, practice mode and the verify page) and the solver.
 *
 * It has no imports, no top-level await and nothing platform specific, so the
 * same file loads under Node's type stripping, under ts-node in CommonJS mode
 * and in a bundler. Keep it that way.
 *
 * Every number is raw, 0 to 63. A player is shown raw + 1.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The player's sealed choice in a room. */
export type Choice = "stay" | "pass";

/** What the player may learn about a room after choosing. */
export type RoomResult = "passed" | "lost" | "tied" | "won";

/**
 * How the call scored. "none" is a night that expired before the call was sent:
 * the missing call scores as a miss (`-CALL_FEE`), so walking away never dodges the fee.
 */
export type CallResult = "exact" | "near" | "miss" | "none";

/** The public nerve of each ghost in one room, on the shown scale. */
export interface Nerves {
  readonly A: number;
  readonly B: number;
}

/**
 * Every constant of the Night. `RULES` holds the frozen values. Each function
 * takes a rule set as its last, optional argument so the solver can weigh other
 * constants and the tests can reach every table row; everyone else omits it.
 */
export interface NightRules {
  /** Chips the room costs to see, one entry per room. */
  readonly ante: readonly number[];
  /** Chips a STAY adds to the ante at risk, one entry per room. */
  readonly stay: readonly number[];
  /** The ghosts' nerves, one entry per room. */
  readonly nerve: readonly Nerves[];
  /** Range of a ghost's coin. The ghost is steady on 0 and skittish otherwise. */
  readonly coinCount: number;
  /** Chips the call costs. */
  readonly callFee: number;
  /** Chips paid when the call is the number. */
  readonly callExact: number;
  /** Chips paid when the call misses by `callNearRange` or less. */
  readonly callNear: number;
  /** The largest miss that still counts as near. */
  readonly callNearRange: number;
}

/** What the contract draws at the start of a room. All four values are hidden. */
export interface Deal {
  readonly ghostA: number;
  readonly ghostB: number;
  readonly coinA: number;
  readonly coinB: number;
}

/** A night's hidden values: the player's number and the rooms dealt so far. */
export interface HiddenNight {
  readonly number: number;
  readonly deals: readonly Deal[];
}

/** One `act` transaction: a choice and a call. Only the last room's call scores. */
export interface Move {
  readonly choice: Choice;
  readonly call: number;
}

/**
 * The values opened at the flip. A night that ran to the end has three deals
 * and three moves. A night that expired has fewer moves, and may have fewer
 * deals. The flip also opens `owed`; compare it with `replayNight(...).owed`.
 */
export interface RevealedNight extends HiddenNight {
  readonly moves: readonly Move[];
}

/** Which ghosts bolted at the deal. */
export interface Bolts {
  readonly boltA: boolean;
  readonly boltB: boolean;
}

/**
 * What the player may decrypt about one room: the ghost numbers and bolt flags
 * at the deal, then their own choice and the room result once they have acted.
 */
export interface RoomObservation extends Bolts {
  readonly ghostA: number;
  readonly ghostB: number;
  readonly choice?: Choice;
  readonly result?: RoomResult;
}

/** How a room came out for the player. */
export interface RoomOutcome extends Bolts {
  /** `h`: how many ghosts hold. */
  readonly holders: number;
  /** The highest number among the ghosts that hold, or null when none holds. */
  readonly best: number | null;
  readonly result: RoomResult;
  /** Chips the room adds to the player's result. */
  readonly delta: number;
  /** Chips rolled over to the next room. */
  readonly carry: number;
}

/** How the call came out. `call` is null when no call was sent; it then scores as a miss. */
export interface CallOutcome {
  readonly call: number | null;
  readonly result: CallResult;
  readonly delta: number;
}

/** One room of a settled night. */
export interface RoomReplay extends RoomOutcome {
  readonly room: number;
  /** False when the night expired before this room was dealt; it has no ghosts. */
  readonly dealt: boolean;
  /** True when the choice was missing and counted as a PASS. */
  readonly expired: boolean;
  readonly choice: Choice;
  /** Chips rolled over from earlier rooms. */
  readonly carryIn: number;
}

/** A settled night: what a verifier recomputes from the opened values. */
export interface NightReplay {
  readonly rooms: readonly RoomReplay[];
  readonly call: CallOutcome;
  /** The sum of the room deltas and the call delta. */
  readonly net: number;
  /** Chips credited to the player: the escrow plus `net`. */
  readonly owed: number;
  /** True when at least one choice was missing. */
  readonly expired: boolean;
}

// ---------------------------------------------------------------------------
// Constants (frozen, see "Frozen constants" in docs/RULES.md)
// ---------------------------------------------------------------------------

/** Numbers are drawn from this many values: raw 0 to 63, shown 1 to 64. */
export const NUMBER_COUNT = 64;

/** Rooms in a night. */
export const ROOM_COUNT = 3;

/** Ghosts in a room. */
export const GHOST_COUNT = 2;

/** A ghost's coin is drawn from this many values. */
export const COIN_COUNT = 4;

// Frozen by the solver (packages/solver/RESULTS.md). Two cheap rooms to read the ghosts, then a big one.
export const ANTE = [1, 1, 8] as const;
export const STAY = [1, 1, 2] as const;
export const NERVE = [
  { A: 24, B: 56 },
  { A: 32, B: 56 },
  { A: 40, B: 56 },
] as const;

export const CALL_FEE = 6;
export const CALL_EXACT = 12;
export const CALL_NEAR = 4;
export const CALL_NEAR_RANGE = 4;

/** A night idle for this long may be expired by anyone. */
export const EXPIRY_SECONDS = 600;

/** The frozen rule set. */
export const RULES: NightRules = {
  ante: ANTE,
  stay: STAY,
  nerve: NERVE,
  coinCount: COIN_COUNT,
  callFee: CALL_FEE,
  callExact: CALL_EXACT,
  callNear: CALL_NEAR,
  callNearRange: CALL_NEAR_RANGE,
};

/** Chips moved to the table on entry. It is the most a night can cost. */
export const ESCROW = escrow(RULES);

/** The most a night can pay back, escrow included. */
export const MAX_OWED = maxOwed(RULES);

/** `ESCROW` for any rule set: every ante, every stay and the call fee. */
export function escrow(rules: NightRules = RULES): number {
  return sum(rules.ante) + sum(rules.stay) + rules.callFee;
}

/** `MAX_OWED` for any rule set: every room won against two holders, call exact. */
export function maxOwed(rules: NightRules = RULES): number {
  const rooms = GHOST_COUNT * (sum(rules.ante) + sum(rules.stay));
  return escrow(rules) + rooms + rules.callExact - rules.callFee;
}

// ---------------------------------------------------------------------------
// The deal: who bolts
// ---------------------------------------------------------------------------

/**
 * The bolt flags of a deal. Each ghost looks at the highest number it can see,
 * which never includes its own, and bolts when that beats its nerve and its
 * coin makes it skittish.
 */
export function bolts(room: number, own: number, deal: Deal, rules: NightRules = RULES): Bolts {
  const nerve = rules.nerve[room];
  return {
    boltA: beatsNerve(Math.max(own, deal.ghostB), nerve.A) && isSkittish(deal.coinA),
    boltB: beatsNerve(Math.max(own, deal.ghostA), nerve.B) && isSkittish(deal.coinB),
  };
}

/** A nerve is on the shown scale: shown > nerve is raw >= nerve. */
function beatsNerve(seen: number, nerve: number): boolean {
  return seen >= nerve;
}

function isSkittish(coin: number): boolean {
  return coin !== 0;
}

// ---------------------------------------------------------------------------
// A room
// ---------------------------------------------------------------------------

/** The ghosts still at the table after the deal. */
interface Table {
  readonly holders: number;
  readonly best: number | null;
}

function tableOf(ghostA: number, ghostB: number, flags: Bolts): Table {
  if (flags.boltA && flags.boltB) return { holders: 0, best: null };
  if (flags.boltA) return { holders: 1, best: ghostB };
  if (flags.boltB) return { holders: 1, best: ghostA };
  return { holders: 2, best: Math.max(ghostA, ghostB) };
}

/** How a number stands against the table when its wearer stays. */
function standing(own: number, table: Table): "won" | "tied" | "lost" {
  if (table.best === null || own > table.best) return "won";
  return own === table.best ? "tied" : "lost";
}

/**
 * Resolves one room: the row of the room table in docs/RULES.md that applies.
 * `carry` is the chips rolled over from earlier rooms.
 */
export function resolveRoom(
  room: number,
  own: number,
  deal: Deal,
  choice: Choice,
  carry: number,
  rules: NightRules = RULES,
): RoomOutcome {
  const flags = bolts(room, own, deal, rules);
  const table = tableOf(deal.ghostA, deal.ghostB, flags);
  const ante = rules.ante[room];
  const stay = rules.stay[room];
  const row = (result: RoomResult, delta: number, carryAfter: number): RoomOutcome => ({
    boltA: flags.boltA,
    boltB: flags.boltB,
    holders: table.holders,
    best: table.best,
    result,
    delta,
    carry: carryAfter,
  });

  if (choice === "pass") {
    // With nobody left to take them, the player's ante and both ghosts' antes roll over.
    return row("passed", -ante, table.holders === 0 ? carry + (GHOST_COUNT + 1) * ante : 0);
  }
  switch (standing(own, table)) {
    case "won":
      return row("won", GHOST_COUNT * ante + table.holders * stay + carry, 0);
    case "tied":
      return row("tied", 0, carry);
    case "lost":
      return row("lost", -(ante + stay), 0);
  }
}

// ---------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------

/**
 * Scores the call sent with the last room. A null call is a missing call (the
 * night expired before the last move): it wins nothing and still costs the fee,
 * exactly like a miss.
 */
export function scoreCall(own: number, call: number | null, rules: NightRules = RULES): CallOutcome {
  if (call === null) return { call, result: "none", delta: -rules.callFee };
  const miss = Math.abs(call - own);
  if (miss === 0) return { call, result: "exact", delta: rules.callExact - rules.callFee };
  if (miss <= rules.callNearRange) return { call, result: "near", delta: rules.callNear - rules.callFee };
  return { call, result: "miss", delta: -rules.callFee };
}

// ---------------------------------------------------------------------------
// A whole night
// ---------------------------------------------------------------------------

/**
 * Settles a night from its hidden values and the moves the player made.
 * Fewer than three moves is an expired night: every missing choice is a PASS
 * and the missing call scores as a miss (`-CALL_FEE`). Throws a RangeError on a
 * value out of range.
 */
export function settleNight(
  hidden: HiddenNight,
  moves: readonly Move[],
  rules: NightRules = RULES,
): NightReplay {
  checkNight(hidden, moves, rules);

  const rooms: RoomReplay[] = [];
  let carry = 0;
  for (let room = 0; room < ROOM_COUNT; room++) {
    const deal: Deal | undefined = hidden.deals[room];
    const move: Move | undefined = moves[room];
    const choice = move === undefined ? "pass" : move.choice;
    const outcome =
      deal === undefined
        ? undealtRoom(room, rules)
        : resolveRoom(room, hidden.number, deal, choice, carry, rules);
    rooms.push({
      ...outcome,
      room,
      dealt: deal !== undefined,
      expired: move === undefined,
      choice,
      carryIn: carry,
    });
    carry = outcome.carry;
  }
  // Any carry left after the last room is lost.

  const last: Move | undefined = moves[ROOM_COUNT - 1];
  const call = scoreCall(hidden.number, last === undefined ? null : last.call, rules);
  const net = sum(rooms.map((room) => room.delta)) + call.delta;
  return { rooms, call, net, owed: escrow(rules) + net, expired: moves.length < ROOM_COUNT };
}

/**
 * Recomputes a night from the values opened at the flip: the amount owed and
 * the breakdown of every room and of the call. A verifier checks that `owed`
 * equals the amount the contract opened. Throws a RangeError on a value out of
 * range, so a malformed reveal can never pass as a valid night.
 *
 * A revealed night has exactly the deals the contract made: one more than the
 * moves, at most three (its public `dealt` counter). Passing every slot of an
 * expired night would show undealt rooms as dealt, so that is refused too.
 */
export function replayNight(revealed: RevealedNight, rules: NightRules = RULES): NightReplay {
  const dealt = Math.min(revealed.moves.length + 1, ROOM_COUNT);
  if (revealed.deals.length !== dealt) {
    throw new RangeError(
      `a revealed night with ${revealed.moves.length} moves has ${dealt} deals, got ${revealed.deals.length}`,
    );
  }
  return settleNight(revealed, revealed.moves, rules);
}

/** A room the night never reached: no ghosts, and the missing choice is a PASS. */
function undealtRoom(room: number, rules: NightRules): RoomOutcome {
  return {
    boltA: false,
    boltB: false,
    holders: 0,
    best: null,
    result: "passed",
    delta: -rules.ante[room],
    carry: 0,
  };
}

/**
 * Draws a night's hidden values the way the contract does, from any source of
 * uniform integers: `draw(range)` returns an integer from 0 to range - 1.
 * Practice mode and simulations use it; live nights are drawn on chain.
 */
export function drawNight(draw: (range: number) => number, rules: NightRules = RULES): HiddenNight {
  const own = draw(NUMBER_COUNT);
  const deals: Deal[] = [];
  for (let room = 0; room < ROOM_COUNT; room++) {
    deals.push({
      ghostA: draw(NUMBER_COUNT),
      ghostB: draw(NUMBER_COUNT),
      coinA: draw(rules.coinCount),
      coinB: draw(rules.coinCount),
    });
  }
  return { number: own, deals };
}

// ---------------------------------------------------------------------------
// What the player sees, and what it says about their number
// ---------------------------------------------------------------------------

/**
 * What the player has been allowed to decrypt after making `moves`: every room
 * they acted in, with its result, and the next room's deal if it has been dealt.
 */
export function observe(
  hidden: HiddenNight,
  moves: readonly Move[],
  rules: NightRules = RULES,
): RoomObservation[] {
  const seen: RoomObservation[] = [];
  let carry = 0;
  for (let room = 0; room < hidden.deals.length && room <= moves.length; room++) {
    const deal = hidden.deals[room];
    const table = { ghostA: deal.ghostA, ghostB: deal.ghostB, ...bolts(room, hidden.number, deal, rules) };
    if (room === moves.length) {
      seen.push(table);
      break;
    }
    const { choice } = moves[room];
    const outcome = resolveRoom(room, hidden.number, deal, choice, carry, rules);
    seen.push({ ...table, choice, result: outcome.result });
    carry = outcome.carry;
  }
  return seen;
}

/**
 * The player's exact belief about their own number: one weight for each raw
 * number 0 to 63, given the rooms seen so far in order.
 *
 * A weight is the number of coin draws that would have shown the player exactly
 * this, were that their number. Numbers are drawn uniformly, so the weights are
 * the posterior up to scale, and they are whole numbers with no rounding.
 * `normalize` turns them into probabilities. Observations that cannot happen
 * under the rules give all zeros.
 */
export function belief(
  observations: readonly RoomObservation[],
  rules: NightRules = RULES,
): number[] {
  const weights: number[] = [];
  for (let own = 0; own < NUMBER_COUNT; own++) {
    let weight = 1;
    observations.forEach((seen, room) => {
      weight *= roomWeight(room, own, seen, rules);
    });
    weights.push(weight);
  }
  return weights;
}

/** Scales weights to probabilities that sum to 1. All-zero weights stay zero. */
export function normalize(weights: readonly number[]): number[] {
  const total = sum(weights);
  return weights.map((weight) => (total === 0 ? 0 : weight / total));
}

/** Coin draws that show the player this room, were `own` their number. */
function roomWeight(room: number, own: number, seen: RoomObservation, rules: NightRules): number {
  const nerve = rules.nerve[room];
  const coins =
    coinsFor(seen.boltA, Math.max(own, seen.ghostB), nerve.A, rules) *
    coinsFor(seen.boltB, Math.max(own, seen.ghostA), nerve.B, rules);
  if (seen.choice !== "stay" || seen.result === undefined) return coins;
  const table = tableOf(seen.ghostA, seen.ghostB, seen);
  return standing(own, table) === seen.result ? coins : 0;
}

/** Coin values under which a ghost that saw `seen` reacts the way it did. */
function coinsFor(bolted: boolean, seen: number, nerve: number, rules: NightRules): number {
  if (!beatsNerve(seen, nerve)) return bolted ? 0 : rules.coinCount;
  return bolted ? rules.coinCount - 1 : 1;
}

// ---------------------------------------------------------------------------
// Checks and small helpers
// ---------------------------------------------------------------------------

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function checkNight(hidden: HiddenNight, moves: readonly Move[], rules: NightRules): void {
  checkRange("number", hidden.number, NUMBER_COUNT);
  if (hidden.deals.length > ROOM_COUNT) throw new RangeError(`a night has at most ${ROOM_COUNT} deals`);
  if (moves.length > ROOM_COUNT) throw new RangeError(`a night has at most ${ROOM_COUNT} moves`);
  if (moves.length > hidden.deals.length) throw new RangeError("a move was made in a room that was never dealt");
  hidden.deals.forEach((deal, room) => {
    checkRange(`room ${room} ghostA`, deal.ghostA, NUMBER_COUNT);
    checkRange(`room ${room} ghostB`, deal.ghostB, NUMBER_COUNT);
    checkRange(`room ${room} coinA`, deal.coinA, rules.coinCount);
    checkRange(`room ${room} coinB`, deal.coinB, rules.coinCount);
  });
  moves.forEach((move, room) => {
    if (move.choice !== "stay" && move.choice !== "pass") {
      throw new RangeError(`room ${room} choice must be "stay" or "pass"`);
    }
    checkRange(`room ${room} call`, move.call, NUMBER_COUNT);
  });
}

function checkRange(name: string, value: number, count: number): void {
  if (!Number.isInteger(value) || value < 0 || value >= count) {
    throw new RangeError(`${name} must be a whole number from 0 to ${count - 1}, got ${value}`);
  }
}
