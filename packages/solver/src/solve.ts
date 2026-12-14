/**
 * The dynamic program.
 *
 * The Night is one player deciding under hidden state. All that matters about
 * the past is what the player may believe about their own number, plus any
 * carry. A belief is a shape on an interval (see shapes.ts), so a state is
 * (room, shape, lo, hi, carry) and there are few enough of them to visit all.
 *
 * `Evaluation` computes the exact expected chips of any strategy by summing
 * over every sight and every outcome, weighted by the belief. With the optimal
 * strategy, which picks the best choice at every spot, that is the value of the
 * game. Arithmetic is in doubles; the sums are of dyadic fractions and the
 * error is far below anything reported.
 */

import type { Game } from "./game.ts";
import { Shapes } from "./shapes.ts";
import { tabulate, type Outcome, type RoomTable, type SightClass } from "./tabulate.ts";

/** A belief about the player's own number: weight `shape[n]` on lo..hi. */
export interface Belief {
  readonly shape: number;
  readonly lo: number;
  readonly hi: number;
}

/**
 * What a strategy returns from `choose` to stop acting and let the night
 * expire: the current room and every later one count as a PASS, and no call is
 * scored (see "Expiry" in docs/RULES.md).
 */
export const WALK_AWAY = -1;

/** What a strategy is shown when it must choose. The object is reused between calls. */
export interface Spot {
  room: number;
  carry: number;
  /** The class of what the player sees at the deal. */
  sight: SightClass;
  /** The belief once the deal has been seen. */
  shape: number;
  lo: number;
  hi: number;
  /** Expected chips from here to the end of the night after each choice, the strategy followed afterwards. */
  values: Float64Array;
  /** In the last room, the expected chips of the strategy's call under this belief; 0 elsewhere. */
  callValue: number;
  /** Chips from here to the end of the night if the player walks away now. */
  walkValue: number;
}

export interface Strategy {
  readonly name: string;
  /** Returns an index into the game's choices, or WALK_AWAY. */
  choose(spot: Spot): number;
  /**
   * The call sent with the last room, a number from 0 to `numbers` - 1. Omit
   * it to call what the belief makes most valuable.
   */
  call?(belief: Belief, numbers: number): number;
}

/**
 * Hooks for walking the nights a strategy can produce, each with its chance.
 * `call` is reported once for every decision in the last room that is not a
 * walk-away, so its chances sum to the chance of reaching the call.
 */
export interface Tracer {
  decision?(spot: Spot, picked: number, chance: number): void;
  outcome?(spot: Spot, outcome: Outcome, reward: number, chance: number): void;
  call?(belief: Belief, call: number, value: number, chance: number): void;
}

interface State extends Belief {
  readonly carry: number;
}

interface Walk {
  readonly tracer: Tracer;
  readonly chance: number;
  readonly next: Map<string, State & { chance: number }>;
}

/** A tabulated game, ready to evaluate strategies. */
export class Solver<D = unknown> {
  readonly game: Game<D>;
  readonly shapes: Shapes;
  readonly tables: RoomTable[];
  /** Call payoffs at own * numbers + call. */
  readonly callDeltas: Float64Array;

  /** Tabulates the game. Tables built earlier from the same shapes may be passed in to save the work. */
  constructor(game: Game<D>, shapes: Shapes = new Shapes(game.numbers), tables: RoomTable[] = tabulate(game, shapes)) {
    this.game = game;
    this.shapes = shapes;
    this.tables = tables;
    this.callDeltas = new Float64Array(game.numbers * game.numbers);
    for (let own = 0; own < game.numbers; own++) {
      for (let call = 0; call < game.numbers; call++) {
        this.callDeltas[own * game.numbers + call] = game.callDelta(own, call);
      }
    }
  }

  /** The belief before anything is seen. */
  get prior(): Belief {
    return { shape: Shapes.FLAT, lo: 0, hi: this.game.numbers - 1 };
  }

  evaluate(strategy: Strategy): Evaluation<D> {
    return new Evaluation(this, strategy);
  }

  /** The expected call payoff under a belief, per unit of belief. */
  callValue(belief: Belief, call: number): number {
    const vector = this.shapes.vectors[belief.shape];
    const numbers = this.game.numbers;
    let total = 0;
    for (let own = belief.lo; own <= belief.hi; own++) total += vector[own] * this.callDeltas[own * numbers + call];
    return total / this.shapes.mass(belief.shape, belief.lo, belief.hi);
  }

  /** The call a belief makes most valuable. Ties go to the lowest number. */
  bestCall(belief: Belief): number {
    let best = 0;
    let bestValue = -Infinity;
    for (let call = 0; call < this.game.numbers; call++) {
      const value = this.callValue(belief, call);
      if (value > bestValue + 1e-12) {
        best = call;
        bestValue = value;
      }
    }
    return best;
  }
}

/** One strategy's exact results on one game. */
export class Evaluation<D = unknown> {
  readonly solver: Solver<D>;
  readonly strategy: Strategy;

  private readonly size: number;
  private readonly lastRoom: number;
  /** Memo of state values: by room, by carry, by canonical shape, then at lo * size + hi. */
  private readonly memo: Map<number, (Float64Array | undefined)[]>[];
  /** The same memo for a carry of zero, which is nearly every state. */
  private readonly memoNoCarry: (Float64Array | undefined)[][];
  /** Memo of calls and their values: by canonical shape, then at lo * size + hi. */
  private readonly calls: (Int16Array | undefined)[] = [];
  private readonly callValues: (Float64Array | undefined)[] = [];
  /** One reusable spot per room, because valuing a room values the rooms after it. */
  private readonly spots: Spot[];
  /** Chips from each room to the end of the night when the player walks away there. */
  private readonly walkValues: number[];

  constructor(solver: Solver<D>, strategy: Strategy) {
    this.solver = solver;
    this.strategy = strategy;
    this.size = solver.game.numbers;
    this.lastRoom = solver.game.rooms - 1;
    this.memo = solver.tables.map(() => new Map());
    this.memoNoCarry = solver.tables.map(() => []);
    this.walkValues = solver.tables.map((_, room) => solver.game.expire(room));
    this.spots = solver.tables.map((table, room) => ({
      room,
      carry: 0,
      sight: table.classes[0],
      shape: Shapes.FLAT,
      lo: 0,
      hi: this.size - 1,
      values: new Float64Array(solver.game.choices.length),
      callValue: 0,
      walkValue: this.walkValues[room],
    }));
  }

  /** Expected chips per night. */
  get value(): number {
    const { shape, lo, hi } = this.solver.prior;
    return this.valueAt(0, shape, lo, hi, 0);
  }

  /** Walks every night the strategy can produce and reports each step with its chance. */
  walk(tracer: Tracer): void {
    let states = new Map<string, State & { chance: number }>();
    states.set("start", { ...this.solver.prior, carry: 0, chance: 1 });
    for (let room = 0; room <= this.lastRoom; room++) {
      const next = new Map<string, State & { chance: number }>();
      for (const state of states.values()) {
        this.expand(room, state.shape, state.lo, state.hi, state.carry, { tracer, chance: state.chance, next });
      }
      states = next;
    }
  }

  /**
   * What the strategy does at one spot of a real night: the choice, and in the
   * last room the call. `belief` is the belief on entering the room.
   */
  decide(room: number, belief: Belief, carry: number, sight: SightClass): { choice: number; call: number } {
    const shapes = this.solver.shapes;
    const atom = this.solver.tables[room].atoms[sight.atom];
    const seen: Belief = {
      shape: shapes.product(belief.shape, atom.shape),
      lo: Math.max(belief.lo, atom.lo),
      hi: Math.min(belief.hi, atom.hi),
    };
    if (seen.lo > seen.hi) throw new Error("this sight is impossible under this belief");
    this.rate(room, seen, carry, sight);
    const choice = this.strategy.choose(this.spots[room]);
    return { choice, call: room === this.lastRoom && choice !== WALK_AWAY ? this.callAt(seen.shape, seen.lo, seen.hi) : 0 };
  }

  /** The belief after a sight, a choice and the signal that followed. */
  update(room: number, belief: Belief, sight: SightClass, choice: number, signal: number): Belief {
    const shapes = this.solver.shapes;
    const atom = this.solver.tables[room].atoms[sight.atom];
    const outcome = sight.outcomes[choice].find((candidate) => candidate.signal === signal);
    if (outcome === undefined) throw new Error("this signal cannot follow this sight and choice");
    const shape = shapes.product(shapes.product(belief.shape, atom.shape), outcome.shape);
    const lo = Math.max(belief.lo, atom.lo, outcome.lo);
    const hi = Math.min(belief.hi, atom.hi, outcome.hi);
    return { shape: shapes.clamp(shape, lo, hi), lo, hi };
  }

  private valueAt(room: number, shape: number, lo: number, hi: number, carry: number): number {
    const canon = this.solver.shapes.clamp(shape, lo, hi);
    let byShape = carry === 0 ? this.memoNoCarry[room] : this.memo[room].get(carry);
    if (byShape === undefined) this.memo[room].set(carry, (byShape = []));
    let row = byShape[canon];
    if (row === undefined) byShape[canon] = row = new Float64Array(this.size * this.size).fill(NaN);
    const slot = lo * this.size + hi;
    if (Number.isNaN(row[slot])) row[slot] = this.expand(room, canon, lo, hi, carry, null);
    return row[slot];
  }

  /**
   * The value of a state: over every sight the room can show, the value of the
   * choice the strategy makes there. With a `walk` it also reports each step.
   */
  private expand(room: number, shape: number, lo: number, hi: number, carry: number, walk: Walk | null): number {
    const shapes = this.solver.shapes;
    const spot = this.spots[room];
    const last = room === this.lastRoom;
    const weight = shapes.mass(shape, lo, hi);
    let total = 0;

    for (const atom of this.solver.tables[room].atoms) {
      const lo1 = Math.max(lo, atom.lo);
      const hi1 = Math.min(hi, atom.hi);
      if (lo1 > hi1) continue;
      // The belief after the deal, in units of `seen`: shape * atom.shape = scale1 * seen.
      const seen = shapes.product(shape, atom.shape);
      const scale1 = shapes.productScale(shape, atom.shape);
      const sums1 = shapes.sums[seen];
      const mass1 = sums1[hi1 + 1] - sums1[lo1];

      let call = 0;
      let callValue = 0;
      if (last) {
        call = this.callAt(seen, lo1, hi1);
        callValue = this.callValues[shapes.clamp(seen, lo1, hi1)]![lo1 * this.size + hi1];
      }

      for (const sight of atom.classes) {
        for (let choice = 0; choice < sight.outcomes.length; choice++) {
          let value = 0;
          for (const outcome of sight.outcomes[choice]) {
            const lo2 = Math.max(lo1, outcome.lo);
            const hi2 = Math.min(hi1, outcome.hi);
            if (lo2 > hi2) continue;
            const mass = this.outcomeMass(seen, outcome, lo2, hi2);
            let worth = outcome.delta + (outcome.collects ? carry : 0);
            if (!last) {
              const after = shapes.product(seen, outcome.shape);
              worth += this.valueAt(room + 1, after, lo2, hi2, outcome.carryBase + (outcome.keeps ? carry : 0));
            }
            value += mass * worth;
          }
          spot.values[choice] = value / mass1;
        }

        spot.room = room;
        spot.carry = carry;
        spot.sight = sight;
        spot.shape = seen;
        spot.lo = lo1;
        spot.hi = hi1;
        spot.callValue = callValue;
        spot.walkValue = this.walkValues[room];
        const picked = this.strategy.choose(spot);
        const worth = picked === WALK_AWAY ? spot.walkValue : spot.values[picked] + callValue;
        total += sight.weight * scale1 * mass1 * worth;

        if (walk !== null) {
          const perMass = (sight.weight * scale1) / weight;
          this.report(walk, spot, picked, perMass, last);
          if (last && picked !== WALK_AWAY && walk.tracer.call) {
            const belief = { shape: seen, lo: lo1, hi: hi1 };
            walk.tracer.call(belief, call, callValue, walk.chance * perMass * mass1);
          }
        }
      }
    }
    return total / weight;
  }

  /** Fills the room's spot for one sight, as `expand` does for every sight. */
  private rate(room: number, seen: Belief, carry: number, sight: SightClass): void {
    const last = room === this.lastRoom;
    const spot = this.spots[room];
    const mass1 = this.solver.shapes.mass(seen.shape, seen.lo, seen.hi);
    for (let choice = 0; choice < sight.outcomes.length; choice++) {
      let value = 0;
      for (const outcome of sight.outcomes[choice]) {
        const lo2 = Math.max(seen.lo, outcome.lo);
        const hi2 = Math.min(seen.hi, outcome.hi);
        if (lo2 > hi2) continue;
        let worth = outcome.delta + (outcome.collects ? carry : 0);
        if (!last) {
          const after = this.solver.shapes.product(seen.shape, outcome.shape);
          worth += this.valueAt(room + 1, after, lo2, hi2, outcome.carryBase + (outcome.keeps ? carry : 0));
        }
        value += this.outcomeMass(seen.shape, outcome, lo2, hi2) * worth;
      }
      spot.values[choice] = value / mass1;
    }
    spot.room = room;
    spot.carry = carry;
    spot.sight = sight;
    spot.shape = seen.shape;
    spot.lo = seen.lo;
    spot.hi = seen.hi;
    spot.callValue = 0;
    if (last) {
      this.callAt(seen.shape, seen.lo, seen.hi);
      const canon = this.solver.shapes.clamp(seen.shape, seen.lo, seen.hi);
      spot.callValue = this.callValues[canon]![seen.lo * this.size + seen.hi];
    }
    spot.walkValue = this.walkValues[room];
  }

  /** The belief weight on an outcome, in units of the `seen` shape. */
  private outcomeMass(seen: number, outcome: Outcome, lo: number, hi: number): number {
    const shapes = this.solver.shapes;
    if (outcome.shape === Shapes.FLAT) return outcome.scale * shapes.mass(seen, lo, hi);
    const after = shapes.product(seen, outcome.shape);
    return outcome.scale * shapes.productScale(seen, outcome.shape) * shapes.mass(after, lo, hi);
  }

  /** Reports one decision and what follows it to a walk. `perMass` turns `seen` mass into chance. */
  private report(walk: Walk, spot: Spot, picked: number, perMass: number, last: boolean): void {
    const shapes = this.solver.shapes;
    const { tracer, next } = walk;
    const mass1 = shapes.mass(spot.shape, spot.lo, spot.hi);
    tracer.decision?.(spot, picked, walk.chance * perMass * mass1);
    if (picked === WALK_AWAY) return;

    for (const outcome of spot.sight.outcomes[picked]) {
      const lo = Math.max(spot.lo, outcome.lo);
      const hi = Math.min(spot.hi, outcome.hi);
      if (lo > hi) continue;
      const chance = walk.chance * perMass * this.outcomeMass(spot.shape, outcome, lo, hi);
      tracer.outcome?.(spot, outcome, outcome.delta + (outcome.collects ? spot.carry : 0), chance);
      if (last) continue;
      const shape = shapes.clamp(shapes.product(spot.shape, outcome.shape), lo, hi);
      const carry = outcome.carryBase + (outcome.keeps ? spot.carry : 0);
      const key = `${shape}/${lo}/${hi}/${carry}`;
      const state = next.get(key);
      if (state === undefined) next.set(key, { shape, lo, hi, carry, chance });
      else state.chance += chance;
    }
  }

  /** The strategy's call under a belief; its value is left in `callValues`. */
  private callAt(shape: number, lo: number, hi: number): number {
    const canon = this.solver.shapes.clamp(shape, lo, hi);
    let calls = this.calls[canon];
    let values = this.callValues[canon];
    if (calls === undefined || values === undefined) {
      this.calls[canon] = calls = new Int16Array(this.size * this.size).fill(-1);
      this.callValues[canon] = values = new Float64Array(this.size * this.size);
    }
    const slot = lo * this.size + hi;
    if (calls[slot] === -1) {
      const belief = { shape: canon, lo, hi };
      const call = this.strategy.call ? this.strategy.call(belief, this.size) : this.solver.bestCall(belief);
      if (!Number.isInteger(call) || call < 0 || call >= this.size) {
        throw new RangeError(`${this.strategy.name} called ${call}, outside 0 to ${this.size - 1}`);
      }
      calls[slot] = call;
      values[slot] = this.solver.callValue(belief, call);
    }
    return calls[slot];
  }
}
