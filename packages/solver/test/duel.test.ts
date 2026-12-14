/**
 * The Duel solver (src/duel) against brute force (duel-brute.ts) on tiny
 * Duels: 5 or 6 numbers, 2 or 3 laps. Every value must agree to 1e-9.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { selfPlayProfile } from "../src/duel/analysis.ts";
import { bestResponse, type ResponseOptions } from "../src/duel/best-response.ts";
import { bestBot, botPolicy } from "../src/duel/bot.ts";
import { solveEquilibrium } from "../src/duel/equilibrium.ts";
import { evaluate } from "../src/duel/evaluate.ts";
import { sequenceValues } from "../src/duel/party.ts";
import { makePolicy, type Policy } from "../src/duel/policy.ts";
import { matchChips, summarizePath, V1, type DuelConstants } from "../src/duel/rules.ts";
import {
  bruteBestResponse,
  bruteValue,
  chipsA,
  escrow,
  settleTable,
  type BruteOptions,
  type BrutePolicy,
  type Pair,
  type TinyRules,
} from "./duel-brute.ts";

const TINY: readonly [string, DuelConstants][] = [
  [
    "6 numbers, 3 laps",
    { numberCount: 6, lapCount: 3, ante: [1, 2, 1], stay: [2, 1, 3], glanceCost: 1, glanceLine: 3, callAnte: 1 },
  ],
  [
    "5 numbers, 2 laps, a glance line off the middle",
    { numberCount: 5, lapCount: 2, ante: [2, 1], stay: [1, 3], glanceCost: 2, glanceLine: 2, callAnte: 2 },
  ],
];

/** A seeded generator (mulberry32), so failures repeat. */
function random(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const key = (history: readonly Pair[]) => history.map(([x, y]) => `${x}${y}`).join(".");

/** A random behavioural policy as functions, with some pure entries. */
function randomBrute(r: TinyRules, seed: number): BrutePolicy {
  const next = random(seed);
  const stays = new Map<string, number>();
  const calls = new Map<string, number>();
  return {
    stay(lap, history, seen) {
      const k = `${lap}|${key(history)}|${seen}`;
      if (!stays.has(k)) {
        const u = next();
        stays.set(k, u < 0.15 ? 0 : u > 0.85 ? 1 : next());
      }
      return stays.get(k)!;
    },
    call(history, seen) {
      const k = `${key(history)}|${seen}`;
      if (!calls.has(k)) calls.set(k, Math.floor(next() * r.numberCount));
      return calls.get(k)!;
    },
  };
}

/** The solver's history number of `laps` laps, decoded into pairs (digit i = 2 * own + opponent). */
function decode(history: number, laps: number): Pair[] {
  const pairs: Pair[] = [];
  for (let lap = 0; lap < laps; lap++) {
    const digit = Math.floor(history / 4 ** lap) % 4;
    pairs.push([digit >> 1, digit & 1]);
  }
  return pairs;
}

/** The solver's table for a brute policy. */
function toPolicy(c: DuelConstants, p: BrutePolicy, name = "random"): Policy {
  const n = c.numberCount;
  const calls = new Int16Array(4 ** (c.lapCount - 1) * n);
  for (let h = 0; h < 4 ** (c.lapCount - 1); h++) {
    for (let seen = 0; seen < n; seen++) calls[h * n + seen] = p.call(decode(h, c.lapCount - 1), seen);
  }
  return makePolicy(c, name, (lap, history, seen) => p.stay(lap, decode(history, lap), seen), calls);
}

/** The brute policy for a solver table. */
function fromPolicy(c: DuelConstants, p: Policy): BrutePolicy {
  const n = c.numberCount;
  const number = (history: readonly Pair[]) => history.reduce((t, [x, y], lap) => t + (2 * x + y) * 4 ** lap, 0);
  const offset = (lap: number) => (4 ** lap - 1) / 3;
  return {
    stay: (lap, history, seen) => p.stay[(offset(lap) + number(history)) * n + seen],
    call: (history, seen) => p.call[number(history) * n + seen],
  };
}

const close = (actual: number, expected: number, what: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: solver ${actual}, brute force ${expected}`);

describe("duel settlement", () => {
  it("the solver's half splits are the integer rule averaged over the two seats", () => {
    const next = random(7);
    for (const c of [V1, ...TINY.map(([, r]) => r)]) {
      for (let trial = 0; trial < 3000; trial++) {
        const pick = () => Math.floor(next() * c.numberCount);
        const a = pick();
        const b = pick();
        const staysA = Array.from({ length: c.lapCount }, () => next() < 0.5);
        const staysB = Array.from({ length: c.lapCount }, () => next() < 0.5);
        const glance = () => (next() < 0.5 ? null : Math.floor(next() * c.lapCount));
        const glanceA = glance();
        const glanceB = glance();
        const callA = pick();
        const callB = pick();
        const solver = matchChips(summarizePath(c, staysA, staysB, glanceA, glanceB), a, b, callA, callB);
        close(solver, chipsA(c, a, b, staysA, staysB, callA, callB, glanceA, glanceB), "chips");
      }
    }
  });

  it("every chip put in comes back out, and owed stays within 0 .. seats * escrow", () => {
    const next = random(11);
    for (const seats of [2, 3, 4]) {
      for (let trial = 0; trial < 2000; trial++) {
        const numbers = Array.from({ length: seats }, () => Math.floor(next() * 64));
        const stays = Array.from({ length: 3 }, () => Array.from({ length: seats }, () => next() < 0.5));
        const calls = Array.from({ length: seats }, () => Math.floor(next() * 64));
        const glanceLap = Array.from({ length: seats }, () => (next() < 0.5 ? null : Math.floor(next() * 3)));
        const owed = settleTable(V1, numbers, stays, calls, glanceLap);
        assert.equal(
          owed.reduce((t, x) => t + x, 0),
          seats * escrow(V1),
        );
        for (const x of owed) assert.ok(x >= 0 && x <= seats * escrow(V1));
      }
    }
  });
});

for (const [label, c] of TINY) {
  describe(`duel solver vs brute force: ${label}`, () => {
    const A = randomBrute(c, 1);
    const B = randomBrute(c, 2);
    const policyA = toPolicy(c, A);
    const policyB = toPolicy(c, B);

    it("values a policy against another exactly", () => {
      close(evaluate(c, policyA, policyB), bruteValue(c, A, B), "A against B");
      close(evaluate(c, policyB, policyA), bruteValue(c, B, A), "B against A");
      close(evaluate(c, policyA, policyA), 0, "a policy against itself");
    });

    const responses: readonly [string, ResponseOptions & BruteOptions][] = [
      ["the model's best response (median call)", {}],
      ["the best blind response", { blind: true }],
      ["the best response that may glance", { glance: "best" }],
      ["the best response that always glances in lap 0", { glance: "first" }],
      ["the best blind response that may glance", { blind: true, glance: "best" }],
      ["the best response with the best call", { exactCall: true }],
      ["the best response that knows its number", { knowsOwn: true }],
      ["the best response that must stay in lap 0", { fixed: [1, null, null] }],
      ["the best response that must pass in the last lap", { fixed: [null, null, 0].slice(-c.lapCount) }],
    ];
    for (const [what, options] of responses) {
      it(`finds ${what}`, () => {
        close(bestResponse(c, policyB, options).value, bruteBestResponse(c, B, options), what);
      });
    }

    it("finds the best response with a fixed call table", () => {
      const table = policyA.call;
      close(
        bestResponse(c, policyB, { calls: table }).value,
        bruteBestResponse(c, B, { calls: fromPolicy(c, policyA).call }),
        "fixed calls",
      );
    });

    it("solves an equilibrium that brute force cannot exploit by more than the reported gap", () => {
      const eq = solveEquilibrium(c, { tolerance: 0.002, maxIterations: 20000 });
      const brute = fromPolicy(c, eq.policy);
      const exploited = bruteBestResponse(c, brute);
      close(bestResponse(c, eq.policy).value, exploited, "best response to the equilibrium");
      assert.ok(exploited <= eq.exploitability + 1e-9, `brute force exploits it by ${exploited}`);
      assert.ok(exploited < 0.01, `exploitability ${exploited}`);
      // Every number-blind strategy loses against it, and glancing never makes the best response worse.
      assert.ok(bruteBestResponse(c, brute, { blind: true }) <= exploited + 1e-9);
      assert.ok(bestResponse(c, eq.policy, { glance: "best" }).value >= exploited - 1e-12);
    });

    it("fits the bot: the best history-free thresholds, by trying all of them", () => {
      const fit = bestBot(c, policyB);
      let best = -Infinity;
      const t = new Array<number>(c.lapCount).fill(-1);
      const tryAll = (lap: number): void => {
        if (lap === c.lapCount) {
          best = Math.max(best, bruteValue(c, fromPolicy(c, botPolicy(c, t)), B));
          return;
        }
        for (let x = -1; x < c.numberCount; x++) {
          t[lap] = x;
          tryAll(lap + 1);
        }
      };
      tryAll(0);
      close(fit.value, best, "bot value");
      close(bruteValue(c, fromPolicy(c, botPolicy(c, fit.atOrBelow)), B), fit.value, "the fitted thresholds");
    });

    it("profiles self-play: stay rates by number seen, table outcomes and close calls", () => {
      const profile = selfPlayProfile(c, policyA);
      const brute = bruteProfile(c, A);
      profile.forEach((lap, k) => {
        lap.stayBySeen.forEach((x, seen) => close(x, brute.stayBySeen[k][seen], `lap ${k} stay rate at ${seen}`));
        close(lap.bothStay, brute.both[k], `lap ${k} both stay`);
        close(lap.nobodyStays, brute.none[k], `lap ${k} nobody stays`);
        close(lap.bothStay + lap.oneStays + lap.nobodyStays, 1, `lap ${k} outcomes`);
        close(lap.close, brute.close[k], `lap ${k} close calls`);
      });
    });
  });
}

describe("party tables vs brute force", () => {
  const c: DuelConstants = { numberCount: 5, lapCount: 3, ante: [1, 2, 1], stay: [2, 1, 3], glanceCost: 1, glanceLine: 3, callAnte: 1 };
  for (const seats of [3, 4]) {
    it(`values every sequence against threshold players at ${seats} seats`, () => {
      const thresholds = [3, 1, 2];
      const table = sequenceValues(c, seats, thresholds);
      for (let sequence = 0; sequence < 8; sequence++) {
        const brute = bruteParty(c, seats, thresholds, sequence);
        for (let maxSeen = 0; maxSeen < c.numberCount; maxSeen++) {
          close(table[maxSeen * 8 + sequence], brute[maxSeen], `sequence ${sequence}, highest seen ${maxSeen}`);
        }
      }
    });
  }
});

/** Self-play statistics of a brute policy by listing every information set and every continuation. */
function bruteProfile(r: TinyRules, P: BrutePolicy) {
  const n = r.numberCount;
  const L = r.lapCount;
  const flip = (h: readonly Pair[]): Pair[] => h.map(([x, y]) => [y, x]);
  const stayNum = Array.from({ length: L }, () => new Array<number>(n).fill(0));
  const stayDen = Array.from({ length: L }, () => new Array<number>(n).fill(0));
  const both = new Array<number>(L).fill(0);
  const none = new Array<number>(L).fill(0);
  const closeShare = new Array<number>(L).fill(0);
  const reach = (h: readonly Pair[], seen: number, side: 0 | 1) => {
    let p = 1;
    for (let k = 0; k < h.length; k++) {
      const s = P.stay(k, side === 0 ? h.slice(0, k) : flip(h.slice(0, k)), seen);
      const own = side === 0 ? h[k][0] : h[k][1];
      p *= own ? s : 1 - s;
    }
    return p;
  };
  /** Expected chips for A from lap `lap` on, given the history so far and A's choice now; both follow P after. */
  const rest = (a: number, b: number, h: Pair[], lap: number, forced: number | null): number => {
    if (lap === L) {
      const before = h.slice(0, L - 1);
      return chipsA(r, a, b, h.map(([x]) => x === 1), h.map(([, y]) => y === 1), P.call(before, b), P.call(flip(before), a), null, null);
    }
    const pA = P.stay(lap, h, b);
    const pB = P.stay(lap, flip(h), a);
    let total = 0;
    for (const own of [0, 1]) {
      const qa = forced === null ? (own ? pA : 1 - pA) : own === forced ? 1 : 0;
      if (qa === 0) continue;
      for (const opp of [0, 1]) {
        const qb = opp ? pB : 1 - pB;
        if (qb === 0) continue;
        total += qa * qb * rest(a, b, [...h, [own, opp]], lap + 1, null);
      }
    }
    return total;
  };
  for (let lap = 0; lap < L; lap++) {
    for (let path = 0; path < 4 ** lap; path++) {
      const h: Pair[] = [];
      for (let k = 0; k < lap; k++) h.push([(path >> (2 * k)) & 1, (path >> (2 * k + 1)) & 1]);
      for (let b = 0; b < n; b++) {
        const rA = reach(h, b, 0);
        let mass = 0;
        let vStay = 0;
        let vPass = 0;
        for (let a = 0; a < n; a++) {
          const rB = reach(h, a, 1);
          if (rB === 0) continue;
          mass += rB;
          vStay += rB * rest(a, b, h, lap, 1);
          vPass += rB * rest(a, b, h, lap, 0);
          const pA = P.stay(lap, h, b);
          const pB = P.stay(lap, flip(h), a);
          both[lap] += (rA * rB * pA * pB) / (n * n);
          none[lap] += (rA * rB * (1 - pA) * (1 - pB)) / (n * n);
        }
        const weight = (rA * mass) / (n * n);
        if (weight === 0) continue;
        stayNum[lap][b] += weight * P.stay(lap, h, b);
        stayDen[lap][b] += weight;
        if (Math.abs(vStay - vPass) / mass < r.ante[lap]) closeShare[lap] += weight;
      }
    }
  }
  return {
    stayBySeen: stayNum.map((row, lap) => row.map((x, b) => (stayDen[lap][b] > 0 ? x / stayDen[lap][b] : 0))),
    both,
    none,
    close: closeShare,
  };
}

/**
 * Seat 0's points by the highest number it sees, when it plays `sequence` and every other seat stays iff
 * the highest number it sees is at or below the lap's threshold. Calls: the lower middle of the own
 * numbers consistent with the others' choices before the last lap, found by trying every number.
 * Every ordered tuple, and every order of the seats (for the odd chip).
 */
function bruteParty(r: TinyRules, seats: number, thresholds: readonly number[], sequence: number): number[] {
  const n = r.numberCount;
  const L = r.lapCount;
  const out = new Array<number>(n).fill(0);
  const choice = (lap: number, seat: number, numbers: readonly number[]) => {
    if (seat === 0) return ((sequence >> lap) & 1) === 1;
    return Math.max(...numbers.filter((_, s) => s !== seat)) <= thresholds[lap];
  };
  const thresholdChoice = (lap: number, seat: number, numbers: readonly number[]) =>
    Math.max(...numbers.filter((_, s) => s !== seat)) <= thresholds[lap];
  const permutations = (k: number): number[][] =>
    k === 0 ? [[]] : permutations(k - 1).flatMap((p) => Array.from({ length: k }, (_, i) => [...p.slice(0, i), k - 1, ...p.slice(i)]));
  const orders = permutations(seats);
  const tuple = new Array<number>(seats).fill(0);
  const total = n ** seats;
  for (let index = 0; index < total; index++) {
    let x = index;
    for (let s = 0; s < seats; s++) {
      tuple[s] = x % n;
      x = Math.floor(x / n);
    }
    const stays = Array.from({ length: L }, (_, lap) => tuple.map((_, s) => choice(lap, s, tuple)));
    const calls = tuple.map((_, i) => {
      const consistent: number[] = [];
      for (let guess = 0; guess < n; guess++) {
        const world = tuple.slice();
        world[i] = guess;
        let ok = true;
        for (let j = 0; j < seats && ok; j++) {
          if (j === i) continue;
          for (let lap = 0; lap < L - 1; lap++) if (thresholdChoice(lap, j, world) !== stays[lap][j]) ok = false;
        }
        if (ok) consistent.push(guess);
      }
      return consistent.length > 0 ? consistent[Math.floor((consistent.length - 1) / 2)] : Math.floor((n - 1) / 2);
    });
    let points = 0;
    for (const order of orders) {
      // order[s] is the seat position of player s.
      const numbers = new Array<number>(seats);
      const seatStays = stays.map(() => new Array<boolean>(seats));
      const seatCalls = new Array<number>(seats);
      for (let s = 0; s < seats; s++) {
        numbers[order[s]] = tuple[s];
        stays.forEach((row, lap) => (seatStays[lap][order[s]] = row[s]));
        seatCalls[order[s]] = calls[s];
      }
      points += settleTable(r, numbers, seatStays, seatCalls, new Array(seats).fill(null))[order[0]] - escrow(r);
    }
    const maxSeen = Math.max(...tuple.slice(1));
    out[maxSeen] += points / orders.length / total;
  }
  return out;
}
