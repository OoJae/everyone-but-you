// Re-estimates the Night's expected chips per night by simulation, with the
// independent simulator (spec-night.ts) only, and compares the figures with
// packages/solver/RESULTS.md.
//
//   node packages/solver/check/estimate.ts [--nights 4000000] [--seed 7] [--workers N]
//
// Every strategy plays the same simulated nights (common random numbers). The
// player sees only what RULES.md lets them decrypt: ghost numbers and bolt
// flags before choosing, the room result after. Where a strategy's rooms do
// not depend on each other, the figure is also computed exactly by summing
// over every number, ghost pair and coin pair.

import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import * as spec from "./spec-night.ts";
import { Optimum, STAT, classify, likelihood, nextState, posterior, type Obs, type State, type Walk } from "./optimal.ts";

/** The blind call: the middle of the range, raw 31 (shown 32). Any raw call from 4 to 59 scores the same blind. */
const BLIND_CALL = 31;
const N = spec.NUMBERS;

// ---------------------------------------------------------------------------
// Players

interface Move {
  stay: boolean;
  call: number;
}

interface Player {
  readonly name: string;
  readonly expiry: spec.ExpiryRule;
  reset(): void;
  /** The room as the player sees it at the deal. */
  see(k: number, view: spec.RoomView): void;
  /** The sealed choice and call, or null to stop acting and let the night expire. */
  choose(k: number, view: spec.RoomView, carry: number): Move | null;
  /** The room result the player may decrypt after acting. */
  learn(k: number, view: spec.RoomView, stay: boolean, result: spec.Result): void;
}

function fixed(name: string, stay: boolean): Player {
  return {
    name,
    expiry: "miss",
    reset() {},
    see() {},
    choose: () => ({ stay, call: BLIND_CALL }),
    learn() {},
  };
}

/** The STAY delta for a number n against what the player sees. */
function stayDelta(k: number, v: spec.RoomView, n: number, carry: number): number {
  const h = (v.boltA ? 0 : 1) + (v.boltB ? 0 : 1);
  const best = Math.max(v.boltA ? -1 : v.gA, v.boltB ? -1 : v.gB);
  if (h === 0 || n > best) return 2 * spec.ANTE[k] + h * spec.STAY[k] + carry;
  if (n === best) return 0;
  return -(spec.ANTE[k] + spec.STAY[k]);
}

/** Expected call delta for every call under a belief, in O(N) with a sliding window. */
function bestCallFast(belief: Float64Array): { call: number; value: number } {
  let window = 0;
  for (let n = 0; n <= Math.min(N - 1, spec.CALL_NEAR_RANGE); n++) window += belief[n];
  let bestValue = -Infinity;
  let bestC = 0;
  for (let c = 0; c < N; c++) {
    // window = P(|N - c| <= CALL_NEAR_RANGE)
    const exact = belief[c];
    const value = -spec.CALL_FEE + spec.CALL_EXACT * exact + spec.CALL_NEAR * (window - exact);
    if (value > bestValue + 1e-12) {
      bestValue = value;
      bestC = c;
    }
    const enter = c + 1 + spec.CALL_NEAR_RANGE;
    const leave = c - spec.CALL_NEAR_RANGE;
    if (enter < N) window += belief[enter];
    if (leave >= 0) window -= belief[leave];
  }
  return { call: bestC, value: bestValue };
}

/**
 * My own strategy, the myopic reader: holds the exact posterior on its number
 * (bolt likelihoods with skittish probability 3/4, and every room result it
 * has seen), stays when STAY's expected delta in this room is at least PASS's,
 * and makes the call with the highest expected delta under the posterior.
 * It ignores what a choice is worth to later rooms. With `walk` it also stops
 * acting before room 2 when, under its expiry rule, expiring is worth more
 * than acting in room 2.
 */
function myopicReader(name: string, expiry: spec.ExpiryRule, walk: boolean): Player {
  const belief = new Float64Array(N);
  const skittish = (spec.COIN_COUNT - 1) / spec.COIN_COUNT;
  return {
    name,
    expiry,
    reset() {
      belief.fill(1 / N);
    },
    see(k, v) {
      let total = 0;
      for (let n = 0; n < N; n++) {
        const pA = Math.max(n, v.gB) >= spec.NERVE_A[k] ? skittish : 0;
        const pB = Math.max(n, v.gA) >= spec.NERVE_B[k] ? skittish : 0;
        belief[n] *= (v.boltA ? pA : 1 - pA) * (v.boltB ? pB : 1 - pB);
        total += belief[n];
      }
      for (let n = 0; n < N; n++) belief[n] /= total;
    },
    choose(k, v, carry) {
      let evStay = 0;
      for (let n = 0; n < N; n++) if (belief[n] > 0) evStay += belief[n] * stayDelta(k, v, n, carry);
      const evPass = -spec.ANTE[k];
      const stay = evStay >= evPass - 1e-12;
      if (k < spec.ROOMS - 1) return { stay, call: BLIND_CALL };
      const best = bestCallFast(belief);
      if (walk) {
        const acting = Math.max(evStay, evPass) + best.value;
        const walking = evPass + (expiry === "miss" ? -spec.CALL_FEE : 0);
        if (walking > acting + 1e-12) return null;
      }
      return { stay, call: best.call };
    },
    learn(_k, v, stay, result) {
      if (!stay) return;
      let total = 0;
      for (let n = 0; n < N; n++) {
        if (belief[n] > 0 && spec.stayResult(v, n) !== result) belief[n] = 0;
        total += belief[n];
      }
      for (let n = 0; n < N; n++) belief[n] /= total;
    },
  };
}

/**
 * The "simple reader" exactly as packages/solver/RESULTS.md describes it:
 * keeps only what is certain (the range of numbers still possible), treats
 * every number in it as equally likely, picks the choice that pays more in this
 * room, and calls the middle of the range. My reading of the unstated details:
 * "possible" is the support of the exact posterior (always an interval), a tie
 * between the choices is a STAY, and the middle is floor((lo + hi) / 2), which
 * makes the blind call raw 31 as elsewhere in RESULTS.md.
 */
function simpleReader(): Player {
  let lo = 0;
  let hi = N - 1;
  return {
    name: "simple reader (RESULTS.md description)",
    expiry: "miss",
    reset() {
      lo = 0;
      hi = N - 1;
    },
    see(k, v) {
      // A bolt is certain information only when the other ghost's number is under the nerve.
      if (v.boltA && v.gB < spec.NERVE_A[k]) lo = Math.max(lo, spec.NERVE_A[k]);
      if (v.boltB && v.gA < spec.NERVE_B[k]) lo = Math.max(lo, spec.NERVE_B[k]);
    },
    choose(k, v, carry) {
      let evStay = 0;
      for (let n = lo; n <= hi; n++) evStay += stayDelta(k, v, n, carry);
      evStay /= hi - lo + 1;
      const stay = evStay >= -spec.ANTE[k] - 1e-12;
      return { stay, call: k < spec.ROOMS - 1 ? BLIND_CALL : Math.floor((lo + hi) / 2) };
    },
    learn(_k, v, stay, result) {
      if (!stay) return;
      const h = (v.boltA ? 0 : 1) + (v.boltB ? 0 : 1);
      if (h === 0) return;
      const best = Math.max(v.boltA ? -1 : v.gA, v.boltB ? -1 : v.gB);
      if (result === "won") lo = Math.max(lo, best + 1);
      else if (result === "lost") hi = Math.min(hi, best - 1);
      else {
        lo = best;
        hi = best;
      }
    },
  };
}

/**
 * The exact optimum of optimal.ts playing real simulated nights: it tracks its
 * own (lo, hi, m, carry) state from what it sees and asks the backward
 * induction for each action. Its simulated mean must match the induction's
 * exact value, which checks the induction against the game itself.
 */
function optimalPlayer(name: string, walk: Walk, expiry: spec.ExpiryRule): Player {
  let opt: Optimum | null = null;
  let state: State = Optimum.start();
  let obs: Obs | null = null;
  return {
    name,
    expiry,
    reset() {
      if (opt === null) {
        opt = new Optimum(walk);
        opt.value(0, Optimum.start());
      }
      state = Optimum.start();
    },
    see(k, v) {
      obs = classify(k, v);
    },
    choose(k) {
      if (opt === null || obs === null) throw new Error("reset and see first");
      const post = posterior(state);
      const like = likelihood(k, obs);
      const q = new Float64Array(spec.NUMBERS);
      let p = 0;
      for (let n = 0; n < spec.NUMBERS; n++) {
        q[n] = post[n] * like[n];
        p += q[n];
      }
      const decision = opt.choose(k, state, obs, q, p);
      if (decision.action === "walk") return null;
      return { stay: decision.action === "stay", call: decision.call };
    },
    learn(k, _v, stay, result) {
      if (obs === null) throw new Error("see first");
      state = nextState(k, state, obs, stay, result);
    },
  };
}

function players(): Player[] {
  return [
    fixed("always stay", true),
    fixed("always pass", false),
    myopicReader("myopic reader (mine), always acts", "miss", false),
    simpleReader(),
    myopicReader("myopic reader, walks before room 2 when it pays, expiry as written", "no call", true),
    myopicReader("myopic reader, walks before room 2 when it pays, missing call = miss", "miss", true),
    optimalPlayer("optimal (optimal.ts), always acts", "never", "miss"),
    optimalPlayer("optimal (optimal.ts), walks when it pays, expiry as written", "no call", "no call"),
  ];
}

// ---------------------------------------------------------------------------
// Playing nights

interface Tally {
  nights: number;
  sum: number;
  sumSq: number;
  room: number[];
  roomSq: number[];
  call: number;
  stays: number[];
  walks: number;
  exactCalls: number;
  nearCalls: number;
}

function newTally(): Tally {
  return {
    nights: 0, sum: 0, sumSq: 0, room: [0, 0, 0], roomSq: [0, 0, 0], call: 0,
    stays: [0, 0, 0], walks: 0, exactCalls: 0, nearCalls: 0,
  };
}

function playNight(hidden: spec.Hidden, p: Player, t: Tally): void {
  p.reset();
  const stays: boolean[] = [];
  const calls: number[] = [];
  let carry = 0;
  for (let k = 0; k < spec.ROOMS; k++) {
    const d = hidden.deals[k];
    const { boltA, boltB } = spec.boltsOf(k, hidden.n, d);
    const view: spec.RoomView = { gA: d.gA, gB: d.gB, boltA, boltB };
    p.see(k, view);
    const move = p.choose(k, view, carry);
    if (move === null) break;
    stays.push(move.stay);
    calls.push(move.call);
    const { h, best } = spec.holders(d, boltA, boltB);
    const r = spec.resolveRoom(k, hidden.n, boltA, boltB, h, best, move.stay, carry);
    carry = r.carry;
    p.learn(k, view, move.stay, r.result);
  }
  const settled = spec.settle(hidden, { stays, calls }, { expiry: p.expiry });
  const net = settled.owed - spec.ESCROW;
  t.nights++;
  t.sum += net;
  t.sumSq += net * net;
  for (let k = 0; k < spec.ROOMS; k++) {
    t.room[k] += settled.rooms[k].delta;
    t.roomSq[k] += settled.rooms[k].delta ** 2;
    if (settled.rooms[k].acted && settled.rooms[k].stay) t.stays[k]++;
  }
  t.call += settled.callDelta;
  if (stays.length < spec.ROOMS) t.walks++;
  if (settled.callScored) {
    const miss = Math.abs(calls[spec.ROOMS - 1] - hidden.n);
    if (miss === 0) t.exactCalls++;
    if (miss <= spec.CALL_NEAR_RANGE) t.nearCalls++;
  }
}

function simulate(seed: number, nights: number): Tally[] {
  const rng = spec.makeRng(seed);
  const ps = players();
  const tallies = ps.map(() => newTally());
  for (let i = 0; i < nights; i++) {
    const hidden = spec.drawHidden(rng);
    for (let j = 0; j < ps.length; j++) playNight(hidden, ps[j], tallies[j]);
  }
  return tallies;
}

function merge(a: Tally, b: Tally): Tally {
  return {
    nights: a.nights + b.nights,
    sum: a.sum + b.sum,
    sumSq: a.sumSq + b.sumSq,
    room: a.room.map((x, k) => x + b.room[k]),
    roomSq: a.roomSq.map((x, k) => x + b.roomSq[k]),
    call: a.call + b.call,
    stays: a.stays.map((x, k) => x + b.stays[k]),
    walks: a.walks + b.walks,
    exactCalls: a.exactCalls + b.exactCalls,
    nearCalls: a.nearCalls + b.nearCalls,
  };
}

// ---------------------------------------------------------------------------
// Exact figures for strategies whose rooms are independent given N

/**
 * Exact expected delta of each room for a non-reading rule `stayIf(k, view)`
 * that never leaves a carry (it never passes when both ghosts bolted), plus
 * the exact chance that at least one ghost bolts in each room. Sums over every
 * number, ghost pair and coin pair; returns exact rationals as numbers.
 */
function exactRooms(stayIf: (k: number, v: spec.RoomView) => boolean): { room: number[]; bolted: number[] } {
  const room: number[] = [];
  const bolted: number[] = [];
  for (let k = 0; k < spec.ROOMS; k++) {
    let total = 0;
    let anyBolt = 0;
    let count = 0;
    for (let n = 0; n < N; n++) {
      for (let gA = 0; gA < N; gA++) {
        for (let gB = 0; gB < N; gB++) {
          for (let cA = 0; cA < spec.COIN_COUNT; cA++) {
            for (let cB = 0; cB < spec.COIN_COUNT; cB++) {
              const d: spec.Deal = { gA, gB, cA, cB };
              const { boltA, boltB } = spec.boltsOf(k, n, d);
              const { h, best } = spec.holders(d, boltA, boltB);
              const stay = stayIf(k, { gA, gB, boltA, boltB });
              if (!stay && boltA && boltB) throw new Error("rule leaves a carry; rooms are not independent");
              total += spec.resolveRoom(k, n, boltA, boltB, h, best, stay, 0).delta;
              if (boltA || boltB) anyBolt++;
              count++;
            }
          }
        }
      }
    }
    room.push(total / count);
    bolted.push(anyBolt / count);
  }
  return { room, bolted };
}

function exactBlindCall(): number {
  let total = 0;
  for (let n = 0; n < N; n++) total += spec.scoreCall(BLIND_CALL, n);
  return total / N;
}

// ---------------------------------------------------------------------------
// Report

interface Published {
  total: number;
  rooms?: number[];
  call?: number;
  source: string;
}

/** Figures from packages/solver/RESULTS.md ("Expected chips per night"), under the proposed expiry rule unless noted. */
const PUBLISHED: Record<string, Published> = {
  "always stay": { total: -3.814, rooms: [0.217, 0.108, 1.173], call: -5.312, source: "always stay" },
  "always pass": { total: -15.313, rooms: [-1, -1, -8], call: -5.313, source: "always pass" },
  "simple reader (RESULTS.md description)": {
    total: -0.914, rooms: [0.39, 0.425, 1.877], call: -3.607, source: "simple reader",
  },
  "optimal (optimal.ts), always acts": {
    total: -0.382, rooms: [0.386, 0.443, 1.999], call: -3.21, source: "optimal",
  },
  "optimal (optimal.ts), walks when it pays, expiry as written": {
    total: 1.581, rooms: [0.388, 0.448, 1.853], call: -1.108, source: "optimal, walking away when it pays (rule as written)",
  },
};

/**
 * Exact value of the two visible-only players of RESULTS.md. Both see only the
 * table (room, holders, highest holder); neither reads bolts or results, so
 * their rooms are independent and neither ever leaves a carry (with no holder
 * a STAY always wins, so both stay).
 *   best visible-only: the better choice on average for each table.
 *   visible, no inference: stays when STAY pays more for a uniform number.
 */
function exactVisible(): { best: number[]; naive: number[] } {
  const best: number[] = [];
  const naive: number[] = [];
  for (let k = 0; k < spec.ROOMS; k++) {
    // Sums of the STAY delta and counts per table (h, best).
    const sums = new Map<number, { stay: number; count: number; h: number; top: number }>();
    for (let n = 0; n < N; n++) {
      for (let gA = 0; gA < N; gA++) {
        for (let gB = 0; gB < N; gB++) {
          for (let cA = 0; cA < spec.COIN_COUNT; cA++) {
            for (let cB = 0; cB < spec.COIN_COUNT; cB++) {
              const d: spec.Deal = { gA, gB, cA, cB };
              const { boltA, boltB } = spec.boltsOf(k, n, d);
              const { h, best: top } = spec.holders(d, boltA, boltB);
              const id = h * 100 + top + 1;
              const delta = spec.resolveRoom(k, n, boltA, boltB, h, top, true, 0).delta;
              const s = sums.get(id) ?? { stay: 0, count: 0, h, top };
              s.stay += delta;
              s.count++;
              sums.set(id, s);
            }
          }
        }
      }
    }
    let total = 0;
    let totalNaive = 0;
    let count = 0;
    const ante = spec.ANTE[k];
    for (const s of sums.values()) {
      const pass = -ante * s.count;
      total += Math.max(s.stay, pass);
      // Uniform number: wins above top, ties at top, loses below.
      const uniformStay =
        s.h === 0
          ? 2 * ante
          : ((N - 1 - s.top) * (2 * ante + s.h * spec.STAY[k]) - s.top * (ante + spec.STAY[k])) / N;
      totalNaive += uniformStay > -ante ? s.stay : pass;
      count += s.count;
    }
    best.push(total / count);
    naive.push(totalNaive / count);
  }
  return { best, naive };
}

const OPTIMAL = { acting: -0.382, walkingAsWritten: 1.581 };

function ci(sum: number, sumSq: number, n: number): { mean: number; half: number } {
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean) * (n / (n - 1));
  return { mean, half: 1.96 * Math.sqrt(variance / n) };
}

const f3 = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(3);
const f4 = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);

/** A published figure is printed to 3 decimals, so it may sit up to 0.0005 from the value it rounds. */
function inside(published: number, mean: number, half: number): boolean {
  return Math.abs(published - mean) <= half + 0.0005;
}

function report(tallies: Tally[], names: string[], seconds: number, workers: number): void {
  console.log(`Simulated ${tallies[0].nights.toLocaleString("en-US")} nights per strategy (common random numbers), ${workers} workers, ${seconds.toFixed(1)} s. 95% intervals.\n`);
  for (let j = 0; j < tallies.length; j++) {
    const t = tallies[j];
    const name = names[j];
    const total = ci(t.sum, t.sumSq, t.nights);
    const rooms = t.room.map((s, k) => ci(s, t.roomSq[k], t.nights));
    console.log(`${name}`);
    console.log(`  chips a night ${f4(total.mean)} ± ${total.half.toFixed(4)}  [${f4(total.mean - total.half)}, ${f4(total.mean + total.half)}]`);
    console.log(`  rooms ${rooms.map((r) => `${f3(r.mean)}±${r.half.toFixed(3)}`).join("  ")}   call ${f3(t.call / t.nights)}`);
    console.log(
      `  stays ${t.stays.map((s) => ((100 * s) / t.nights).toFixed(1) + "%").join(" / ")}` +
        `  walks ${((100 * t.walks) / t.nights).toFixed(2)}%` +
        `  call exact ${((100 * t.exactCalls) / t.nights).toFixed(2)}%  within ${spec.CALL_NEAR_RANGE} ${((100 * t.nearCalls) / t.nights).toFixed(2)}%`,
    );
    const pub = PUBLISHED[name];
    if (pub !== undefined) {
      const verdict = inside(pub.total, total.mean, total.half) ? "INSIDE" : "OUTSIDE";
      console.log(`  RESULTS.md "${pub.source}": ${f3(pub.total)} -> ${verdict} the interval`);
      if (pub.rooms !== undefined) {
        const per = pub.rooms.map((p, k) => `room ${k} ${f3(p)} ${inside(p, rooms[k].mean, rooms[k].half) ? "inside" : "OUTSIDE"}`);
        console.log(`    ${per.join(", ")}`);
      }
    }
    if (name.startsWith("myopic reader (mine)")) {
      const above = total.mean - total.half > OPTIMAL.acting + 0.0005;
      console.log(
        `  RESULTS.md optimal (always acting) ${f3(OPTIMAL.acting)}: a valid optimum must be at least this strategy -> ${above ? "CONTRADICTED (myopic beats the claimed optimum)" : "consistent"}`,
      );
    }
    if (name.includes("expiry as written")) {
      console.log(
        `  RESULTS.md optimal walker under the rule as written ${f3(OPTIMAL.walkingAsWritten)}: this is a lower bound on it -> ${total.mean - total.half > 0 ? "independently confirms the house loses to a walker" : "inconclusive"}`,
      );
    }
    console.log("");
  }

  console.log("Exact (summed over every number, ghost pair and coin pair; no sampling):");
  const call = exactBlindCall();
  const stay = exactRooms(() => true);
  const pass = { room: spec.ANTE.map((a) => -a) };
  // "Above 40" read on the shown scale (shown > 40, raw >= 40) and on the raw scale (raw > 40).
  const above40shown = exactRooms((_k, v) => !((!v.boltA && v.gA + 1 > 40) || (!v.boltB && v.gB + 1 > 40)));
  const above40raw = exactRooms((_k, v) => !((!v.boltA && v.gA > 40) || (!v.boltB && v.gB > 40)));
  const line = (label: string, rooms: number[], pub: number): void => {
    const total = rooms.reduce((a, b) => a + b, 0) + call;
    const agrees = Math.abs(total - pub) <= 0.0005 + 1e-12;
    console.log(`  ${label}: ${f4(total)} (rooms ${rooms.map(f4).join(", ")}; call ${f4(call)}) vs RESULTS.md ${f3(pub)} -> ${agrees ? "agrees" : "DIFFERS"}`);
  };
  line("always stay", stay.room, -3.814);
  line("always pass", pass.room, -15.313);
  line("stay unless a holding ghost is raw >= 40 (shown > 40)", above40shown.room, -3.931);
  line("stay unless a holding ghost is raw > 40 (shown > 41)", above40raw.room, -3.931);
  const visible = exactVisible();
  line("best visible-only", visible.best, -3.141);
  line("visible, no inference", visible.naive, -3.303);
  const bolts = stay.bolted;
  const boltRate = bolts.reduce((a, b) => a + b, 0) / bolts.length;
  console.log(
    `  at least one ghost bolts: ${bolts.map((b, k) => `room ${k} ${(100 * b).toFixed(2)}%`).join(", ")}; all rooms ${(100 * boltRate).toFixed(2)}%` +
      ` vs RESULTS.md 69.8% / 62.4% / 52.8%, 61.7% (target 6, independent of the player's choices)`,
  );

  console.log("\nExact optimum (optimal.ts, backward induction over (lo, hi, holds per nerve, carry)):");
  const solved = new Map<Walk, Float64Array>();
  for (const walk of ["never", "miss", "no call"] as const) {
    const opt = new Optimum(walk);
    solved.set(walk, opt.value(0, Optimum.start()));
  }
  const acting = solved.get("never") as Float64Array;
  const walkingMiss = solved.get("miss") as Float64Array;
  const walkingAsWritten = solved.get("no call") as Float64Array;
  const show = (label: string, v: Float64Array, pub: number): void => {
    const agrees = Math.abs(v[STAT.value] - pub) <= 0.0005 + 1e-12;
    console.log(
      `  ${label}: ${f4(v[STAT.value])} (rooms ${[0, 1, 2].map((k) => f3(v[STAT.room + k])).join(", ")}; call ${f3(v[STAT.call])}; walks ${(100 * v[STAT.walk]).toFixed(1)}%) vs RESULTS.md ${f3(pub)} -> ${agrees ? "agrees" : "DIFFERS"}`,
    );
  };
  show("optimal, always acts", acting, -0.382);
  show("optimal, walks when it pays, missing call = miss", walkingMiss, -0.382);
  show("optimal, walks when it pays, expiry as written", walkingAsWritten, 1.581);

  const avg = (v: Float64Array, base: number): number => (v[base] + v[base + 1] + v[base + 2]) / 3;
  const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
  const stayTotal = stay.room.reduce((a, b) => a + b, 0) + call;
  const bestVisible = visible.best.reduce((a, b) => a + b, 0) + call;
  const targets: Array<[string, string, string, boolean, string]> = [
    ["1", "optimal walker earns -0.5 to 0 (missing call = miss)", f3(walkingMiss[STAT.value]), walkingMiss[STAT.value] >= -0.5 && walkingMiss[STAT.value] <= 0, "-0.382"],
    ["1*", "the same under the expiry rule as written", f3(walkingAsWritten[STAT.value]), walkingAsWritten[STAT.value] >= -0.5 && walkingAsWritten[STAT.value] <= 0, "+1.581 (missed)"],
    ["2", "optimal beats best visible-only by >= 1.5", f3(walkingMiss[STAT.value] - bestVisible), walkingMiss[STAT.value] - bestVisible >= 1.5, "+2.759"],
    ["3", "always stay earns -3 or worse", f3(stayTotal), stayTotal <= -3, "-3.814"],
    ["4a", "close choices in >= 30% of rooms", pct(avg(walkingMiss, STAT.close)), avg(walkingMiss, STAT.close) >= 0.3, "43.6%"],
    ["4b", "off the rule of thumb in >= 20% of rooms", pct(avg(walkingMiss, STAT.offRule)), avg(walkingMiss, STAT.offRule) >= 0.2, "20.3%"],
    ["5a", "call exact in >= 8% of nights", pct(walkingMiss[STAT.exact]), walkingMiss[STAT.exact] >= 0.08, "8.4%"],
    ["5b", "call within 4 in >= 50% of nights", pct(walkingMiss[STAT.near]), walkingMiss[STAT.near] >= 0.5, "52.9%"],
    ["6", "a ghost bolts in >= 60% of rooms", pct(boltRate), boltRate >= 0.6, "61.7%"],
    ["1b", "optimal, always acting, earns -0.5 to 0", f3(acting[STAT.value]), acting[STAT.value] >= -0.5 && acting[STAT.value] <= 0, "-0.382"],
  ];
  console.log("\nTargets recomputed independently (close and off-rule as RESULTS.md defines them; ties go to STAY):");
  for (const [id, text, measured, met, pub] of targets) {
    console.log(`  ${id.padEnd(3)} ${text.padEnd(56)} ${measured.padStart(8)}  ${met ? "met   " : "MISSED"}  RESULTS.md ${pub}`);
  }
}

// ---------------------------------------------------------------------------

function parseArgs(argv: readonly string[]): { nights: number; seed: number; workers: number } {
  const out = { nights: 4_000_000, seed: 7, workers: Math.max(1, Math.min(8, availableParallelism() - 1)) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--nights") out.nights = Number(argv[++i]);
    else if (a === "--seed") out.seed = Number(argv[++i]);
    else if (a === "--workers") out.workers = Number(argv[++i]);
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isInteger(out.nights) || out.nights <= 1) throw new Error("--nights must be an integer above 1");
  if (!Number.isInteger(out.workers) || out.workers < 1) throw new Error("--workers must be a positive integer");
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const share = Math.ceil(args.nights / args.workers);
  const file = fileURLToPath(import.meta.url);
  const parts = await Promise.all(
    Array.from({ length: args.workers }, (_, w) => {
      const nights = Math.min(share, args.nights - w * share);
      return new Promise<Tally[]>((resolve, reject) => {
        const worker = new Worker(file, { workerData: { seed: args.seed * 1009 + w, nights } });
        worker.once("message", resolve);
        worker.once("error", reject);
      });
    }),
  );
  const tallies = parts.reduce((acc, part) => acc.map((t, j) => merge(t, part[j])));
  report(tallies, players().map((p) => p.name), (Date.now() - started) / 1000, args.workers);
}

if (isMainThread) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
} else {
  const { seed, nights } = workerData as { seed: number; nights: number };
  parentPort?.postMessage(simulate(seed, nights));
}
