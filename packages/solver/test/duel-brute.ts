/**
 * Brute force for tiny Duels, written from docs/DUEL.md and sharing nothing
 * with src/duel: its own settlement (integers, the odd chip to the lowest
 * seat), its own history encoding (arrays of [own, opponent] pairs), and plain
 * enumeration. Strategies are functions here; the tests build the solver's
 * tables from the same functions.
 *
 * A seat's value is averaged over being seat 0 or seat 1, which is what the
 * solver's exact half-splits stand for.
 */

export interface TinyRules {
  readonly numberCount: number;
  readonly lapCount: number;
  readonly ante: readonly number[];
  readonly stay: readonly number[];
  readonly glanceCost: number;
  readonly glanceLine: number;
  readonly callAnte: number;
}

export type Pair = readonly [own: number, opponent: number];
/** P(STAY) at a lap, given the history from this seat's side and the number it sees. */
export type StayRule = (lap: number, history: readonly Pair[], seen: number) => number;
/** The call, given the history of the laps before the last (this seat's side) and the number seen. */
export type CallRule = (history: readonly Pair[], seen: number) => number;
export interface BrutePolicy {
  readonly stay: StayRule;
  readonly call: CallRule;
}

const flip = (history: readonly Pair[]): Pair[] => history.map(([own, opponent]) => [opponent, own]);

export function escrow(r: TinyRules): number {
  return r.ante.reduce((t, x) => t + x, 0) + r.stay.reduce((t, x) => t + x, 0) + r.glanceCost + r.callAnte;
}

/** split(pot, W) of DUEL.md: floor(pot / |W|) each, the remainder to the lowest seat in W. */
function split(pot: number, winners: readonly number[], owed: number[]): void {
  const share = Math.floor(pot / winners.length);
  for (const w of winners) owed[w] += share;
  owed[Math.min(...winners)] += pot - share * winners.length;
}

/**
 * "Settlement, exactly" of DUEL.md for any seat count. `stays[lap][seat]`;
 * every seat played every lap; `glanceLap[seat]` is a lap or null.
 */
export function settleTable(
  r: TinyRules,
  numbers: readonly number[],
  stays: readonly (readonly boolean[])[],
  calls: readonly number[],
  glanceLap: readonly (number | null)[],
): number[] {
  const seats = numbers.length;
  const owed = new Array<number>(seats).fill(escrow(r));
  let carry = 0;
  for (let lap = 0; lap < r.lapCount; lap++) {
    let pot = carry;
    for (let i = 0; i < seats; i++) {
      if (glanceLap[i] === lap) {
        owed[i] -= r.glanceCost;
        pot += r.glanceCost;
      }
    }
    for (let i = 0; i < seats; i++) {
      owed[i] -= r.ante[lap];
      pot += r.ante[lap];
    }
    for (let i = 0; i < seats; i++) {
      if (stays[lap][i]) {
        owed[i] -= r.stay[lap];
        pot += r.stay[lap];
      }
    }
    const stayers = numbers.map((_, i) => i).filter((i) => stays[lap][i]);
    if (stayers.length === 0) {
      carry = pot;
      continue;
    }
    const best = Math.max(...stayers.map((i) => numbers[i]));
    split(
      pot,
      stayers.filter((i) => numbers[i] === best),
      owed,
    );
    carry = 0;
  }
  let pot = carry;
  for (let i = 0; i < seats; i++) {
    owed[i] -= r.callAnte;
    pot += r.callAnte;
  }
  const distances = numbers.map((n, i) => Math.abs(calls[i] - n));
  const best = Math.min(...distances);
  split(
    pot,
    distances.map((_, i) => i).filter((i) => distances[i] === best),
    owed,
  );
  return owed;
}

/** A's chips (owed - escrow), averaged over A being seat 0 and seat 1. */
export function chipsA(
  r: TinyRules,
  a: number,
  b: number,
  staysA: readonly boolean[],
  staysB: readonly boolean[],
  callA: number,
  callB: number,
  glanceA: number | null,
  glanceB: number | null,
): number {
  const laps = staysA.map((s, lap) => [s, staysB[lap]]);
  const asSeat0 = settleTable(r, [a, b], laps, [callA, callB], [glanceA, glanceB])[0];
  const asSeat1 = settleTable(
    r,
    [b, a],
    laps.map(([x, y]) => [y, x]),
    [callB, callA],
    [glanceB, glanceA],
  )[1];
  return (asSeat0 + asSeat1) / 2 - escrow(r);
}

/** A's expected chips against B, by listing every pair of numbers and every pair of choices in every lap. */
export function bruteValue(r: TinyRules, A: BrutePolicy, B: BrutePolicy): number {
  const n = r.numberCount;
  let total = 0;
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      for (let path = 0; path < 4 ** r.lapCount; path++) {
        const history: Pair[] = [];
        let p = 1 / (n * n);
        for (let lap = 0; lap < r.lapCount && p > 0; lap++) {
          const own = (path >> (2 * lap)) & 1;
          const opponent = (path >> (2 * lap + 1)) & 1;
          const pA = A.stay(lap, history, b);
          const pB = B.stay(lap, flip(history), a);
          p *= (own ? pA : 1 - pA) * (opponent ? pB : 1 - pB);
          history.push([own, opponent]);
        }
        if (p === 0) continue;
        const before = history.slice(0, r.lapCount - 1);
        const staysA = history.map(([own]) => own === 1);
        const staysB = history.map(([, opponent]) => opponent === 1);
        total += p * chipsA(r, a, b, staysA, staysB, A.call(before, b), B.call(flip(before), a), null, null);
      }
    }
  }
  return total;
}

export interface BruteOptions {
  readonly blind?: boolean;
  readonly glance?: "never" | "best" | "first";
  readonly exactCall?: boolean;
  readonly knowsOwn?: boolean;
  readonly calls?: CallRule;
  readonly fixed?: readonly (number | null)[];
}

interface Particle {
  readonly a: number;
  readonly b: number;
  /** Chance times the opponent's probability of everything it did. */
  readonly w: number;
}

/**
 * The best response to B by backward induction over A's information sets,
 * each held as an explicit list of the worlds it contains. A set is the worlds
 * that agree on the history, the number A sees (unless blind) and A's glance
 * bit or own number (once known).
 */
export function bruteBestResponse(r: TinyRules, B: BrutePolicy, options: BruteOptions = {}): number {
  const n = r.numberCount;
  const L = r.lapCount;
  const glance = options.glance ?? "never";
  const owns = (lap: number) => {
    const f = options.fixed?.[lap];
    return f === null || f === undefined ? [0, 1] : [f];
  };

  const lowerMedian = (particles: readonly Particle[]) => {
    const weights = new Array<number>(n).fill(0);
    for (const q of particles) weights[q.a] += q.w;
    const total = weights.reduce((t, x) => t + x, 0);
    if (!(total > 0)) return Math.floor((n - 1) / 2);
    let running = 0;
    for (let x = 0; x < n; x++) {
      running += weights[x];
      if (running >= total / 2 - 1e-12 * total) return x;
    }
    return n - 1;
  };

  /** Splits a set by the number A sees, unless blind. */
  const bySeen = (particles: readonly Particle[]): Particle[][] => {
    if (options.blind) return [particles.slice()];
    const groups = new Map<number, Particle[]>();
    for (const q of particles) {
      const g = groups.get(q.b) ?? [];
      g.push(q);
      groups.set(q.b, g);
    }
    return [...groups.values()];
  };

  const decide = (particles: Particle[], lap: number, history: Pair[], glanceLap: number | null, known: boolean): number => {
    const mayGlance = glanceLap === null && !known && !options.knowsOwn;
    const doGlance = () => {
      let total = 0;
      for (const bit of [0, 1]) {
        const part = particles.filter((q) => Number(q.a >= r.glanceLine) === bit);
        if (part.length > 0) total += play(part, lap, history, lap, true);
      }
      return total;
    };
    if (mayGlance && glance === "first" && lap === 0) return doGlance();
    if (mayGlance && glance === "best") return Math.max(play(particles, lap, history, null, known), doGlance());
    return play(particles, lap, history, glanceLap, known);
  };

  const play = (particles: Particle[], lap: number, history: Pair[], glanceLap: number | null, known: boolean): number => {
    if (lap === L - 1) {
      const median = lowerMedian(particles);
      const callsToTry =
        options.exactCall ? Array.from({ length: n }, (_, x) => x) : [options.calls ? options.calls(history, particles[0].b) : median];
      let best = -Infinity;
      for (const own of owns(lap)) {
        for (const callA of callsToTry) {
          let total = 0;
          for (const q of particles) {
            const pB = B.stay(lap, flip(history), q.a);
            const callB = B.call(flip(history), q.a);
            for (const opponent of [0, 1]) {
              const p = opponent ? pB : 1 - pB;
              if (p === 0) continue;
              const full: Pair[] = [...history, [own, opponent]];
              total +=
                q.w *
                p *
                chipsA(
                  r,
                  q.a,
                  q.b,
                  full.map(([x]) => x === 1),
                  full.map(([, y]) => y === 1),
                  callA,
                  callB,
                  glanceLap,
                  null,
                );
            }
          }
          best = Math.max(best, total);
        }
      }
      return best;
    }
    let best = -Infinity;
    for (const own of owns(lap)) {
      let total = 0;
      for (const opponent of [0, 1]) {
        const next: Particle[] = [];
        for (const q of particles) {
          const pB = B.stay(lap, flip(history), q.a);
          const p = opponent ? pB : 1 - pB;
          if (p > 0) next.push({ a: q.a, b: q.b, w: q.w * p });
        }
        if (next.length > 0) total += decide(next, lap + 1, [...history, [own, opponent]], glanceLap, known);
      }
      best = Math.max(best, total);
    }
    return best;
  };

  const all: Particle[] = [];
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) all.push({ a, b, w: 1 / (n * n) });
  let value = 0;
  if (options.knowsOwn) {
    for (let a = 0; a < n; a++) {
      for (const set of bySeen(all.filter((q) => q.a === a))) value += decide(set, 0, [], null, true);
    }
    return value;
  }
  // A blind responder's sets hold every b; bySeen is applied once at the root and the sets stay closed.
  for (const set of bySeen(all)) value += decide(set, 0, [], null, false);
  return value;
}
