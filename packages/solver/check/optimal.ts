// An independent exact solver for the Night's optimal player, written from
// docs/RULES.md and spec-night.ts only (it shares nothing with packages/solver).
//
//   node packages/solver/check/optimal.ts
//
// Why a small state suffices. Given the player's number N, every draw is
// independent of the past, so the player's belief about N plus the carry is all
// that matters for the rest of the night. That belief has a compact form:
//
//   - A bolt by ghost A when the other ghost's number is under A's nerve t
//     happens only if N >= t: it is certain information, N >= t.
//   - A hold by ghost A in that situation has likelihood 1 when N < t and
//     1/COIN_COUNT when N >= t (the ghost was steady).
//   - When the other ghost's number already beats the nerve, the flag says
//     nothing about N. The same holds for ghost B.
//   - A room result after a STAY says N > best, N == best or N < best.
//
// So the posterior is proportional to [lo <= N <= hi] * prod_t COIN_COUNT^(-m_t [N >= t])
// where t runs over the distinct nerves and m_t counts informative holds at t.
// The state (lo, hi, m, carry) is small and the optimum is a plain backward
// induction over it, with every observation of a room summed exactly.

import { fileURLToPath } from "node:url";
import * as spec from "./spec-night.ts";

const N = spec.NUMBERS;
const COINS = spec.COIN_COUNT;
const P_BOLT = (COINS - 1) / COINS;
const P_HOLD = 1 / COINS;

/** The distinct nerves, ascending; m is indexed by position in this list. */
const THRESHOLDS: number[] = [...new Set([...spec.NERVE_A, ...spec.NERVE_B])].sort((a, b) => a - b);
const M_BITS = 2; // up to 3 informative holds per nerve (ghost B can add one in each room)

export interface State {
  lo: number;
  hi: number;
  m: number[];
  carry: number;
}

function key(s: State): number {
  let k = s.carry;
  for (const x of s.m) k = (k << M_BITS) | x;
  return ((k * 64 + s.lo) * 64 + s.hi) >>> 0;
}

function posterior(s: State): Float64Array {
  const w = new Float64Array(N);
  let total = 0;
  for (let n = s.lo; n <= s.hi; n++) {
    let x = 1;
    for (let i = 0; i < THRESHOLDS.length; i++) if (s.m[i] > 0 && n >= THRESHOLDS[i]) x *= P_HOLD ** s.m[i];
    w[n] = x;
    total += x;
  }
  for (let n = s.lo; n <= s.hi; n++) w[n] /= total;
  return w;
}

/**
 * One observation class of a room: the bolt flags, whether each ghost's
 * number beats the other ghost's nerve (which makes the other flag
 * uninformative), and the table the player faces. `weight` is the share of
 * the 4096 ghost pairs in the class.
 */
export interface Obs {
  boltA: boolean;
  boltB: boolean;
  /** gA >= NERVE_B: ghost B's flag says nothing about N. */
  aBeatsB: boolean;
  /** gB >= NERVE_A: ghost A's flag says nothing about N. */
  bBeatsA: boolean;
  h: number;
  best: number;
  weight: number;
}

function observationClasses(k: number): { obs: Obs[]; like: Float64Array[] } {
  const map = new Map<string, Obs>();
  for (let gA = 0; gA < N; gA++) {
    for (let gB = 0; gB < N; gB++) {
      for (const boltA of [false, true]) {
        for (const boltB of [false, true]) {
          const aBeatsB = gA >= spec.NERVE_B[k];
          const bBeatsA = gB >= spec.NERVE_A[k];
          const h = (boltA ? 0 : 1) + (boltB ? 0 : 1);
          const best = Math.max(boltA ? -1 : gA, boltB ? -1 : gB);
          const id = `${+boltA}${+boltB}${+aBeatsB}${+bBeatsA}:${best}:${h}`;
          const o = map.get(id);
          if (o) o.weight += 1 / (N * N);
          else map.set(id, { boltA, boltB, aBeatsB, bBeatsA, h, best, weight: 1 / (N * N) });
        }
      }
    }
  }
  const obs = [...map.values()];
  const like = obs.map((o) => {
    const l = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const aCan = o.bBeatsA || n >= spec.NERVE_A[k];
      const bCan = o.aBeatsB || n >= spec.NERVE_B[k];
      const pA = o.boltA ? (aCan ? P_BOLT : 0) : aCan ? P_HOLD : 1;
      const pB = o.boltB ? (bCan ? P_BOLT : 0) : bCan ? P_HOLD : 1;
      l[n] = o.weight * pA * pB;
    }
    return l;
  });
  return { obs, like };
}

/** The state after seeing a room's bolt flags. */
function afterBolts(k: number, s: State, o: Obs): State {
  const m = s.m.slice();
  let lo = s.lo;
  const a = THRESHOLDS.indexOf(spec.NERVE_A[k]);
  const b = THRESHOLDS.indexOf(spec.NERVE_B[k]);
  if (!o.bBeatsA) {
    if (o.boltA) lo = Math.max(lo, spec.NERVE_A[k]);
    else m[a]++;
  }
  if (!o.aBeatsB) {
    if (o.boltB) lo = Math.max(lo, spec.NERVE_B[k]);
    else m[b]++;
  }
  return { lo, hi: s.hi, m, carry: s.carry };
}

/** Statistics carried through the recursion, all expectations from this room to the end of the night. */
export const STAT = {
  value: 0,
  room: 1, // 1, 2, 3
  call: 4,
  exact: 5,
  near: 6,
  stay: 7, // 7, 8, 9
  close: 10, // 10, 11, 12
  offRule: 13, // 13, 14, 15
  walk: 16,
  size: 17,
} as const;

export type Walk = "never" | "no call" | "miss";

/**
 * The exact optimum. `walk` says whether the player may stop acting before
 * room 2 and let the night expire, and how the expired call then scores:
 * "never" (always acts), "no call" (RULES.md "Expiry" as written) or "miss"
 * (the change RULES.md "Frozen constants" was frozen for).
 */
export class Optimum {
  readonly walk: Walk;
  private readonly classes = [0, 1, 2].map(observationClasses);
  private readonly memo = [new Map<number, Float64Array>(), new Map<number, Float64Array>(), new Map<number, Float64Array>()];

  constructor(walk: Walk) {
    this.walk = walk;
  }

  static start(): State {
    return { lo: 0, hi: N - 1, m: THRESHOLDS.map(() => 0), carry: 0 };
  }

  /** Expected statistics of optimal play from the start of room k in state s. */
  value(k: number, s: State): Float64Array {
    const id = key(s);
    const hit = this.memo[k].get(id);
    if (hit) return hit;
    const post = posterior(s);
    const out = new Float64Array(STAT.size);
    const { obs, like } = this.classes[k];
    const q = new Float64Array(N);
    for (let i = 0; i < obs.length; i++) {
      let p = 0;
      const l = like[i];
      for (let n = s.lo; n <= s.hi; n++) {
        q[n] = post[n] * l[n];
        p += q[n];
      }
      if (p <= 0) continue;
      const choice = this.choose(k, s, obs[i], q, p);
      for (let j = 0; j < STAT.size; j++) out[j] += p * choice.stats[j];
    }
    this.memo[k].set(id, out);
    return out;
  }

  /**
   * The optimal action for room k given the state at the start of the room
   * and the observation, with the statistics of that action. `q` holds the
   * joint weights post(N) * likelihood(N) and `p` their sum; only their ratio
   * matters, so a caller playing a single night may pass any positive scale.
   */
  choose(
    k: number,
    s: State,
    o: Obs,
    q: Float64Array,
    p: number,
  ): { action: "stay" | "pass" | "walk"; call: number; stats: Float64Array; stayValue: number; passValue: number } {
    const seen = afterBolts(k, s, o);
    const ante = spec.ANTE[k];

    // STAY: sum over the result the player will see.
    const stayStats = new Float64Array(STAT.size);
    const addBranch = (stats: Float64Array, prob: number, delta: number, next: State | null): void => {
      stats[STAT.value] += prob * delta;
      stats[STAT.room + k] += prob * delta;
      if (next !== null && k < spec.ROOMS - 1) {
        const v = this.value(k + 1, next);
        for (let j = 0; j < STAT.size; j++) stats[j] += prob * v[j];
      }
    };
    if (o.h === 0) {
      addBranch(stayStats, 1, 2 * ante + seen.carry, { ...seen, carry: 0 });
    } else {
      let won = 0;
      let lost = 0;
      for (let n = s.lo; n <= s.hi; n++) {
        if (n > o.best) won += q[n];
        else if (n < o.best) lost += q[n];
      }
      const tied = o.best >= s.lo && o.best <= s.hi ? q[o.best] : 0;
      if (won > 0) addBranch(stayStats, won / p, 2 * ante + o.h * spec.STAY[k] + seen.carry, { ...seen, lo: Math.max(seen.lo, o.best + 1), carry: 0 });
      if (tied > 0) addBranch(stayStats, tied / p, 0, { ...seen, lo: o.best, hi: o.best });
      if (lost > 0) addBranch(stayStats, lost / p, -(ante + spec.STAY[k]), { ...seen, hi: Math.min(seen.hi, o.best - 1), carry: 0 });
    }

    // PASS.
    const passStats = new Float64Array(STAT.size);
    addBranch(passStats, 1, -ante, { ...seen, carry: o.boltA && o.boltB ? seen.carry + 3 * ante : 0 });

    const stayValue = stayStats[STAT.value];
    const passValue = passStats[STAT.value];
    const stay = stayValue >= passValue - 1e-12;
    const chosen = stay ? stayStats : passStats;
    const close = Math.abs(stayValue - passValue) < ante ? 1 : 0;
    const ruleStays = !(o.h > 0 && o.best >= 40); // stay unless a holding ghost is above 40 (shown), i.e. raw >= 40
    const marks = (stats: Float64Array, stayed: boolean): void => {
      stats[STAT.stay + k] += stayed ? 1 : 0;
      stats[STAT.close + k] += close;
      stats[STAT.offRule + k] += stayed !== ruleStays ? 1 : 0;
    };

    if (k < spec.ROOMS - 1) {
      const stats = chosen.slice();
      marks(stats, stay);
      return { action: stay ? "stay" : "pass", call: 31, stats, stayValue, passValue };
    }

    // Room 2: the call is sealed with the choice, under the belief after the deal.
    let window = 0;
    for (let n = 0; n <= Math.min(N - 1, spec.CALL_NEAR_RANGE); n++) window += q[n];
    let bestValue = -Infinity;
    let bestCall = 0;
    let bestNear = 0;
    for (let c = 0; c < N; c++) {
      const value = -spec.CALL_FEE + (spec.CALL_EXACT * q[c] + spec.CALL_NEAR * (window - q[c])) / p;
      if (value > bestValue + 1e-12) {
        bestValue = value;
        bestCall = c;
        bestNear = window / p;
      }
      const enter = c + 1 + spec.CALL_NEAR_RANGE;
      const leave = c - spec.CALL_NEAR_RANGE;
      if (enter < N) window += q[enter];
      if (leave >= 0) window -= q[leave];
    }
    const acting = Math.max(stayValue, passValue) + bestValue;
    if (this.walk !== "never") {
      const missed = this.walk === "miss" ? -spec.CALL_FEE : 0;
      if (passValue + missed > acting + 1e-12) {
        const stats = passStats.slice();
        stats[STAT.value] += missed;
        stats[STAT.call] += missed;
        stats[STAT.walk] += 1;
        marks(stats, false);
        return { action: "walk", call: bestCall, stats, stayValue, passValue };
      }
    }
    const stats = chosen.slice();
    stats[STAT.value] += bestValue;
    stats[STAT.call] += bestValue;
    stats[STAT.exact] += q[bestCall] / p;
    stats[STAT.near] += bestNear;
    marks(stats, stay);
    return { action: stay ? "stay" : "pass", call: bestCall, stats, stayValue, passValue };
  }

  /** States memoised per room, for the report. */
  get sizes(): number[] {
    return this.memo.map((m) => m.size);
  }
}

/** The observation class of a room the player sees, for playing single nights with `choose`. */
export function classify(k: number, v: spec.RoomView): Obs {
  return {
    boltA: v.boltA,
    boltB: v.boltB,
    aBeatsB: v.gA >= spec.NERVE_B[k],
    bBeatsA: v.gB >= spec.NERVE_A[k],
    h: (v.boltA ? 0 : 1) + (v.boltB ? 0 : 1),
    best: Math.max(v.boltA ? -1 : v.gA, v.boltB ? -1 : v.gB),
    weight: 1,
  };
}

/** Likelihood of a seen room for every N, for a player tracking its own state. */
export function likelihood(k: number, o: Obs): Float64Array {
  const l = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const aCan = o.bBeatsA || n >= spec.NERVE_A[k];
    const bCan = o.aBeatsB || n >= spec.NERVE_B[k];
    const pA = o.boltA ? (aCan ? P_BOLT : 0) : aCan ? P_HOLD : 1;
    const pB = o.boltB ? (bCan ? P_BOLT : 0) : bCan ? P_HOLD : 1;
    l[n] = pA * pB;
  }
  return l;
}

/** The state after a room, given what the player saw and the result they decrypted. */
export function nextState(k: number, s: State, o: Obs, stay: boolean, result: spec.Result): State {
  const seen = afterBolts(k, s, o);
  if (!stay) return { ...seen, carry: o.boltA && o.boltB ? seen.carry + 3 * spec.ANTE[k] : 0 };
  if (o.h === 0 || result === "won") return { ...seen, lo: o.h === 0 ? seen.lo : Math.max(seen.lo, o.best + 1), carry: 0 };
  if (result === "tied") return { ...seen, lo: o.best, hi: o.best };
  return { ...seen, hi: Math.min(seen.hi, o.best - 1), carry: 0 };
}

export { posterior };

// ---------------------------------------------------------------------------

function pct(x: number): string {
  return (100 * x).toFixed(1) + "%";
}

function main(): void {
  const lines: string[] = [];
  for (const walk of ["never", "miss", "no call"] as const) {
    const started = Date.now();
    const opt = new Optimum(walk);
    const v = opt.value(0, Optimum.start());
    const label =
      walk === "never" ? "optimal, always acts" : walk === "miss" ? "optimal, may walk, missing call = miss" : "optimal, may walk, expiry as written (no call)";
    lines.push(
      `${label}: ${v[STAT.value].toFixed(4)} chips a night` +
        ` (rooms ${[1, 2, 3].map((j) => v[j].toFixed(3)).join(", ")}; call ${v[STAT.call].toFixed(3)})` +
        `; walks ${pct(v[STAT.walk])}; call exact ${pct(v[STAT.exact])}, within ${spec.CALL_NEAR_RANGE} ${pct(v[STAT.near])}` +
        `; stays ${[0, 1, 2].map((k) => pct(v[STAT.stay + k])).join(" / ")}` +
        `; close ${pct((v[STAT.close] + v[STAT.close + 1] + v[STAT.close + 2]) / 3)} (${[0, 1, 2].map((k) => pct(v[STAT.close + k])).join(" / ")})` +
        `; off the rule of thumb ${pct((v[STAT.offRule] + v[STAT.offRule + 1] + v[STAT.offRule + 2]) / 3)} (${[0, 1, 2].map((k) => pct(v[STAT.offRule + k])).join(" / ")})` +
        `; states ${opt.sizes.join("/")}; ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );
    console.log(lines[lines.length - 1]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
