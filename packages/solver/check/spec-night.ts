// An independent simulator of the Night, written from docs/RULES.md alone.
//
// It deliberately shares no code with packages/rules or packages/solver: the
// point is a second implementation of the specification, so that a
// differential test can catch a misreading in either one.
//
// Every value here is raw (0 to 63) unless a name says "shown".

/** How many values a number can take (raw 0 to 63, shown 1 to 64). */
export const NUMBERS = 64;
/** How many values a coin can take. Coin 0 is steady, any other coin is skittish. */
export const COIN_COUNT = 4;

export const ANTE: readonly number[] = [1, 1, 8];
export const STAY: readonly number[] = [1, 1, 2];
/** Nerves on the shown scale. "Beats the nerve" means shown > nerve, i.e. raw >= nerve. */
export const NERVE_A: readonly number[] = [24, 32, 40];
export const NERVE_B: readonly number[] = [56, 56, 56];

export const CALL_FEE = 6;
export const CALL_EXACT = 12;
export const CALL_NEAR = 4;
export const CALL_NEAR_RANGE = 4;

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** The most a night can cost: every ante, every stay and the call fee. */
export const ESCROW = sum(ANTE) + sum(STAY) + CALL_FEE;
/** The most a night can pay back. */
export const MAX_OWED = ESCROW + 2 * (sum(ANTE) + sum(STAY)) + CALL_EXACT - CALL_FEE;

export const ROOMS = 3;

export type Result = "passed" | "lost" | "tied" | "won";

/** One room's hidden draws. */
export interface Deal {
  gA: number;
  gB: number;
  cA: number;
  cB: number;
}

/** Everything the contract draws in a night. */
export interface Hidden {
  n: number;
  deals: readonly Deal[]; // always three; a room that is never dealt keeps its draws unused
}

/**
 * What the player sent. `stays[k]` and `calls[k]` exist for the rooms the
 * player acted in; a night with fewer than three acts was expired after its
 * last act, so room `stays.length` was dealt and never acted in.
 */
export interface Moves {
  stays: readonly boolean[];
  calls: readonly number[];
}

/**
 * What an expired night does with the call it never received.
 * "miss": RULES.md "Expiry", the rule the constants were frozen for (-CALL_FEE).
 * "no call": the earlier rule (delta 0, no fee), which let a player dodge the fee.
 */
export type ExpiryRule = "no call" | "miss";

export interface RoomOutcome {
  /** Whether the room was dealt (enter deals room 0, the act of room k deals room k + 1). */
  dealt: boolean;
  /** Whether the player acted in this room. */
  acted: boolean;
  /** Bolt flags; false for a room that was never dealt. */
  boltA: boolean;
  boltB: boolean;
  /** Ghosts that hold, and the highest number among them (-1 when none holds or the room was never dealt). */
  h: number;
  best: number;
  /** STAY or PASS as applied; a missing choice is a PASS. */
  stay: boolean;
  result: Result;
  delta: number;
  carryBefore: number;
  carryAfter: number;
}

export interface Settled {
  rooms: RoomOutcome[];
  /** Acts received (0 to 3). */
  acted: number;
  /** Rooms dealt (1 to 3). */
  dealt: number;
  /** The call's delta, 0 when no call is scored. */
  callDelta: number;
  /** Whether a call was scored at all. */
  callScored: boolean;
  owed: number;
  /** What the player is credited: owed when the escrow was funded, 0 otherwise. */
  paid: number;
}

/** Deal step 2 and 3: each ghost looks at the highest number it can see, never its own. */
export function boltsOf(k: number, n: number, d: Deal): { boltA: boolean; boltB: boolean } {
  const seenA = Math.max(n, d.gB);
  const seenB = Math.max(n, d.gA);
  return {
    boltA: seenA >= NERVE_A[k] && d.cA !== 0,
    boltB: seenB >= NERVE_B[k] && d.cB !== 0,
  };
}

/** Holding ghosts: how many, and the best number among them (-1 when none). */
export function holders(d: Deal, boltA: boolean, boltB: boolean): { h: number; best: number } {
  let h = 0;
  let best = -1;
  if (!boltA) {
    h++;
    best = Math.max(best, d.gA);
  }
  if (!boltB) {
    h++;
    best = Math.max(best, d.gB);
  }
  return { h, best };
}

/** The Act table: one room's delta, result and carry after, for a dealt room. */
export function resolveRoom(
  k: number,
  n: number,
  boltA: boolean,
  boltB: boolean,
  h: number,
  best: number,
  stay: boolean,
  carry: number,
): { result: Result; delta: number; carry: number } {
  if (!stay) {
    const bothBolted = boltA && boltB;
    return { result: "passed", delta: -ANTE[k], carry: bothBolted ? carry + 3 * ANTE[k] : 0 };
  }
  if (h === 0 || n > best) {
    return { result: "won", delta: 2 * ANTE[k] + h * STAY[k] + carry, carry: 0 };
  }
  if (n === best) {
    return { result: "tied", delta: 0, carry };
  }
  return { result: "lost", delta: -(ANTE[k] + STAY[k]), carry: 0 };
}

/** The call table (room 2 only). */
export function scoreCall(c: number, n: number): number {
  const distance = Math.abs(c - n);
  if (distance === 0) return CALL_EXACT - CALL_FEE;
  if (distance <= CALL_NEAR_RANGE) return CALL_NEAR - CALL_FEE;
  return -CALL_FEE;
}

/**
 * Settles a night from its hidden draws and the player's acts.
 *
 * Fewer than three acts means the night expired: every missing choice is a
 * PASS (the current room against its real ghosts, the rooms never dealt
 * against nobody), and the missing call follows `expiry`: "miss" (the default,
 * RULES.md "Expiry") or "no call" (the earlier rule, kept for comparison).
 */
export function settle(
  hidden: Hidden,
  moves: Moves,
  options: { funded?: boolean; expiry?: ExpiryRule } = {},
): Settled {
  const funded = options.funded ?? true;
  const expiry = options.expiry ?? "miss";
  const acted = moves.stays.length;
  if (acted > ROOMS) throw new Error(`at most ${ROOMS} acts, got ${acted}`);
  if (moves.calls.length !== acted) throw new Error("one call per act");
  checkRaw(hidden.n, NUMBERS, "number");
  const dealt = Math.min(acted + 1, ROOMS);

  const rooms: RoomOutcome[] = [];
  let carry = 0;
  let roomTotal = 0;
  for (let k = 0; k < ROOMS; k++) {
    const isDealt = k < dealt;
    const isActed = k < acted;
    const stay = isActed ? moves.stays[k] : false;
    const carryBefore = carry;
    if (!isDealt) {
      // A PASS against nobody: the ante is lost and nothing else happens.
      // Any carry is lost with the night.
      carry = 0;
      roomTotal += -ANTE[k];
      rooms.push({
        dealt: false, acted: false, boltA: false, boltB: false, h: 0, best: -1,
        stay: false, result: "passed", delta: -ANTE[k], carryBefore, carryAfter: carry,
      });
      continue;
    }
    const d = hidden.deals[k];
    checkRaw(d.gA, NUMBERS, "ghost A");
    checkRaw(d.gB, NUMBERS, "ghost B");
    checkRaw(d.cA, COIN_COUNT, "coin A");
    checkRaw(d.cB, COIN_COUNT, "coin B");
    const { boltA, boltB } = boltsOf(k, hidden.n, d);
    const { h, best } = holders(d, boltA, boltB);
    const r = resolveRoom(k, hidden.n, boltA, boltB, h, best, stay, carry);
    carry = r.carry;
    roomTotal += r.delta;
    rooms.push({
      dealt: true, acted: isActed, boltA, boltB, h, best,
      stay, result: r.result, delta: r.delta, carryBefore, carryAfter: carry,
    });
  }

  let callDelta = 0;
  let callScored = false;
  if (acted === ROOMS) {
    const c = moves.calls[ROOMS - 1];
    checkRaw(c, NUMBERS, "call");
    callDelta = scoreCall(c, hidden.n);
    callScored = true;
  } else if (expiry === "miss") {
    callDelta = -CALL_FEE;
  }
  for (const c of moves.calls) checkRaw(c, NUMBERS, "call");

  const owed = ESCROW + roomTotal + callDelta;
  if (owed < 0 || owed > MAX_OWED) {
    throw new Error(`owed ${owed} outside 0..${MAX_OWED}: the specification's bound is broken`);
  }
  return { rooms, acted, dealt, callDelta, callScored, owed, paid: funded ? owed : 0 };
}

function checkRaw(v: number, range: number, what: string): void {
  if (!Number.isInteger(v) || v < 0 || v >= range) throw new Error(`${what} ${v} outside 0..${range - 1}`);
}

// ---------------------------------------------------------------------------
// Randomness: a small seeded generator so every run is reproducible.

/** sfc32, seeded through splitmix32. Returns a function giving uniform 32-bit unsigned integers. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  const split = (): number => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  let a = split();
  let b = split();
  let c = split();
  let d = split();
  const next = (): number => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

/** A uniform integer in 0..range-1 for a power-of-two range (the spec only uses those). */
export function draw(rng: () => number, range: number): number {
  return rng() & (range - 1);
}

/** Draws a night's hidden values exactly as the specification says: all independent and uniform. */
export function drawHidden(rng: () => number): Hidden {
  const n = draw(rng, NUMBERS);
  const deals: Deal[] = [];
  for (let k = 0; k < ROOMS; k++) {
    deals.push({ gA: draw(rng, NUMBERS), gB: draw(rng, NUMBERS), cA: draw(rng, COIN_COUNT), cB: draw(rng, COIN_COUNT) });
  }
  return { n, deals };
}

// ---------------------------------------------------------------------------
// What the player may know, and a Bayesian reading of it.

/** What the player sees of a dealt room before choosing. */
export interface RoomView {
  gA: number;
  gB: number;
  boltA: boolean;
  boltB: boolean;
}

/**
 * Probability of the observed bolt flags given N, for each N. Coins are
 * independent of N and skittish with probability (COIN_COUNT - 1) / COIN_COUNT.
 */
export function boltLikelihood(k: number, v: RoomView): Float64Array {
  const skittish = (COIN_COUNT - 1) / COIN_COUNT;
  const out = new Float64Array(NUMBERS);
  for (let n = 0; n < NUMBERS; n++) {
    const pA = Math.max(n, v.gB) >= NERVE_A[k] ? skittish : 0;
    const pB = Math.max(n, v.gA) >= NERVE_B[k] ? skittish : 0;
    out[n] = (v.boltA ? pA : 1 - pA) * (v.boltB ? pB : 1 - pB);
  }
  return out;
}

/** The result a STAY would produce for each N (only meaningful where the bolt flags are possible). */
export function stayResult(v: RoomView, n: number): Result {
  const { h, best } = holders({ gA: v.gA, gB: v.gB, cA: 0, cB: 0 }, v.boltA, v.boltB);
  if (h === 0 || n > best) return "won";
  return n === best ? "tied" : "lost";
}

/** Multiplies `belief` by `factor` in place and renormalises. Returns false when nothing is left. */
export function update(belief: Float64Array, factor: (n: number) => number): boolean {
  let total = 0;
  for (let n = 0; n < NUMBERS; n++) {
    belief[n] *= factor(n);
    total += belief[n];
  }
  if (total <= 0) return false;
  for (let n = 0; n < NUMBERS; n++) belief[n] /= total;
  return true;
}

export function uniformBelief(): Float64Array {
  return new Float64Array(NUMBERS).fill(1 / NUMBERS);
}

/** The call that maximises the expected call delta under `belief`, and that expectation. */
export function bestCall(belief: Float64Array): { call: number; value: number } {
  let call = 0;
  let value = -Infinity;
  for (let c = 0; c < NUMBERS; c++) {
    let v = 0;
    for (let n = 0; n < NUMBERS; n++) if (belief[n] > 0) v += belief[n] * scoreCall(c, n);
    if (v > value + 1e-12) {
      value = v;
      call = c;
    }
  }
  return { call, value };
}
