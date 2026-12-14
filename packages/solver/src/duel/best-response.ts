/**
 * Exact best responses to a fixed policy, by backward induction over the
 * responder's information sets.
 *
 * The responder is seat A. Its information at a decision is the lap, the
 * history, the number it sees (unless it is `blind`) and, once it has
 * glanced, its glance bit. The opponent's policy is fixed and does not react
 * to the glance (it was built without one). Every value is a counterfactual
 * sum over the responder's own number a, weighted by the opponent's reach and
 * the uniform prior, so the values of an information set's actions compare
 * directly and the root values add up to the responder's expected chips.
 */

import { medianOf, type Policy } from "./policy.ts";
import { blindCall, matchChips, type DuelConstants, type PathSummary } from "./rules.ts";
import { terminalSummaries } from "./evaluate.ts";
import { extend, nodeOf, swapHistory } from "./tree.ts";

export interface ResponseOptions {
  /** Its choices may not depend on the number it sees (the class "ignores the number it sees"). */
  readonly blind?: boolean;
  /**
   * The glance: "never" (the default); "best", bought at the start of any lap when that pays;
   * "first", always bought at the start of lap 0.
   */
  readonly glance?: "never" | "best" | "first";
  /**
   * Chooses its call to maximise its chips, jointly with the last lap's STAY or PASS, instead of the
   * model's call (the median of its posterior).
   */
  readonly exactCall?: boolean;
  /** Knows its own number from the start, as if the opponent had shown it in lap 0. */
  readonly knowsOwn?: boolean;
  /** Calls from this table ([history * n + seen]) instead of the posterior median. */
  readonly calls?: Int16Array;
  /** Per lap: null to choose freely, 1 to always stay in that lap, 0 to always pass in it. */
  readonly fixed?: readonly (number | null)[];
}

export interface Response {
  /** The responder's expected chips per match. */
  readonly value: number;
  /** Per lap: the chance the responder buys its glance at the start of that lap. */
  readonly glanceRate: number[];
}

interface Out {
  /** Counterfactual value per number seen. */
  v: Float64Array;
  /** Counterfactual chance of glancing, per lap and number seen ([lap * n + seen]); null without the glance. */
  g: Float64Array | null;
}

/** The best response to `opponent` under `options`. */
export function bestResponse(c: DuelConstants, opponent: Policy, options: ResponseOptions = {}): Response {
  const n = c.numberCount;
  const laps = c.lapCount;
  const scale = 1 / (n * n);
  const blind = options.blind ?? false;
  const glance = options.glance ?? "never";
  const tracksGlance = glance !== "never";
  const summaries = new Map<number | null, PathSummary[]>();
  const summariesFor = (glanceLap: number | null) => {
    let s = summaries.get(glanceLap);
    if (!s) summaries.set(glanceLap, (s = terminalSummaries(c, glanceLap, null)));
    return s;
  };

  const allowed = (lap: number): number[] => {
    const f = options.fixed?.[lap];
    return f === null || f === undefined ? [0, 1] : [f];
  };

  const empty = (): Out => ({ v: new Float64Array(n), g: tracksGlance ? new Float64Array(laps * n) : null });
  const add = (into: Out, from: Out) => {
    for (let i = 0; i < n; i++) into.v[i] += from.v[i];
    if (into.g && from.g) for (let i = 0; i < laps * n; i++) into.g[i] += from.g[i];
  };

  /** The best of several actions: per number seen, or one action for all when blind. */
  const pick = (candidates: readonly Out[]): Out => {
    if (blind) {
      let best = 0;
      let bestTotal = -Infinity;
      candidates.forEach((cand, index) => {
        const total = cand.v.reduce((t, x) => t + x, 0);
        if (total > bestTotal + 1e-15) {
          bestTotal = total;
          best = index;
        }
      });
      return candidates[best];
    }
    const out = empty();
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = 1; k < candidates.length; k++) if (candidates[k].v[i] > candidates[best].v[i] + 1e-15) best = k;
      out.v[i] = candidates[best].v[i];
      if (out.g) {
        const g = candidates[best].g!;
        for (let lap = 0; lap < laps; lap++) out.g[lap * n + i] = g[lap * n + i];
      }
    }
    return out;
  };

  const opponentStep = (lap: number, history: number, reach: Float64Array, choice: number): Float64Array | null => {
    const node = nodeOf(lap, swapHistory(history, lap));
    const next = new Float64Array(n);
    let any = false;
    for (let a = 0; a < n; a++) {
      const p = opponent.stay[node * n + a];
      next[a] = reach[a] * (choice === 1 ? p : 1 - p);
      if (next[a] !== 0) any = true;
    }
    return any ? next : null;
  };

  const lastLap = (history: number, reach: Float64Array, glanceLap: number | null): Out => {
    const lap = laps - 1;
    const theirs = swapHistory(history, lap);
    const s = summariesFor(glanceLap);
    const weights: (Float64Array | null)[] = [opponentStep(lap, history, reach, 0), opponentStep(lap, history, reach, 1)];
    const valueOf = (own: number, callA: number): Out => {
      const out = empty();
      for (let choice = 0; choice < 2; choice++) {
        const w = weights[choice];
        if (!w) continue;
        const summary = s[extend(history, lap, own, choice)];
        for (let a = 0; a < n; a++) {
          if (w[a] === 0) continue;
          const weight = w[a] * scale;
          const callB = opponent.call[theirs * n + a];
          for (let seen = 0; seen < n; seen++) out.v[seen] += weight * matchChips(summary, a, seen, callA, callB);
        }
      }
      return out;
    };
    const owns = allowed(lap);
    if (options.calls) {
      const table = options.calls;
      const out = owns.map((own) => {
        const v = empty();
        for (let seen = 0; seen < n; seen++) {
          const one = valueOf(own, table[history * n + seen]);
          v.v[seen] = one.v[seen];
        }
        return v;
      });
      return pick(out);
    }
    if (!options.exactCall) {
      const callA = medianOf(reach, blindCall(c));
      return pick(owns.map((own) => valueOf(own, callA)));
    }
    const candidates: Out[] = [];
    for (const own of owns) for (let call = 0; call < n; call++) candidates.push(valueOf(own, call));
    return pick(candidates);
  };

  const play = (lap: number, history: number, reach: Float64Array, glanceLap: number | null): Out => {
    if (lap === laps - 1) return lastLap(history, reach, glanceLap);
    const candidates: Out[] = [];
    for (const own of allowed(lap)) {
      const out = empty();
      for (let choice = 0; choice < 2; choice++) {
        const next = opponentStep(lap, history, reach, choice);
        if (next) add(out, node(lap + 1, extend(history, lap, own, choice), next, glanceLap));
      }
      candidates.push(out);
    }
    return pick(candidates);
  };

  const glanceNow = (lap: number, history: number, reach: Float64Array): Out => {
    const out = empty();
    for (let bit = 0; bit < 2; bit++) {
      const masked = reach.map((r, a) => (Number(a >= c.glanceLine) === bit ? r : 0));
      add(out, play(lap, history, masked, lap));
    }
    const mass = reach.reduce((t, r) => t + r, 0) * scale;
    for (let seen = 0; seen < n; seen++) out.g![lap * n + seen] += mass;
    return out;
  };

  const node = (lap: number, history: number, reach: Float64Array, glanceLap: number | null): Out => {
    if (glanceLap === null && !options.knowsOwn) {
      if (glance === "first" && lap === 0) return glanceNow(lap, history, reach);
      if (glance === "best") return pick([play(lap, history, reach, null), glanceNow(lap, history, reach)]);
    }
    return play(lap, history, reach, glanceLap);
  };

  let root: Out;
  if (options.knowsOwn) {
    root = empty();
    for (let a = 0; a < n; a++) {
      const reach = new Float64Array(n);
      reach[a] = 1;
      add(root, node(0, 0, reach, null));
    }
  } else {
    root = node(0, 0, new Float64Array(n).fill(1), null);
  }

  const glanceRate = Array.from({ length: laps }, (_, lap) => {
    if (!root.g) return 0;
    let total = 0;
    for (let seen = 0; seen < n; seen++) total += root.g[lap * n + seen];
    return total;
  });
  return { value: root.v.reduce((t, x) => t + x, 0), glanceRate };
}
