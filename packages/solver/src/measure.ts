/**
 * What a strategy's nights look like: how often things happen, room by room.
 * These are exact chances, summed over every night the strategy can produce.
 */

import { WALK_AWAY, type Evaluation, type Strategy } from "./solve.ts";

/** The targets count a call as close when it misses by this much or less. */
export const CLOSE_CALL = 4;

export interface RoomMeasures {
  /** Chance that at least one ghost bolts. */
  bolt: number;
  /** Chance of each choice. */
  choices: number[];
  /** Chance the player walks away here and lets the night expire. */
  walked: number;
  /** Chance that the best two choices are worth less than one ante apart. */
  close: number;
  /** Chance that the choice differs from the rule of thumb's. */
  offRule: number;
  /** Chance of each signal. */
  signals: number[];
  /** Expected chips the room adds. */
  delta: number;
}

export interface Measures {
  /** Expected chips per night. */
  value: number;
  rooms: RoomMeasures[];
  /** Chance the night reaches the call (every night, unless the strategy walks away). */
  callMade: number;
  /** Chance the call is the number. */
  callExact: number;
  /** Chance the call misses by `CLOSE_CALL` or less, exact calls included. */
  callClose: number;
  /** Expected chips the call adds. */
  callDelta: number;
}

/** Walks every night of an evaluated strategy. `rule` is the rule of thumb to compare its choices with. */
export function measure(evaluation: Evaluation, rule: Strategy): Measures {
  const { game, shapes } = evaluation.solver;
  const measures: Measures = {
    value: evaluation.value,
    rooms: Array.from({ length: game.rooms }, () => ({
      bolt: 0,
      choices: game.choices.map(() => 0),
      walked: 0,
      close: 0,
      offRule: 0,
      signals: game.signals.map(() => 0),
      delta: 0,
    })),
    callMade: 0,
    callExact: 0,
    callClose: 0,
    callDelta: 0,
  };

  evaluation.walk({
    decision(spot, picked, chance) {
      const room = measures.rooms[spot.room];
      if (spot.sight.holders < 2) room.bolt += chance;
      if (picked === WALK_AWAY) {
        // The walk-away's chips, for this room and every later one, are booked to this room.
        room.walked += chance;
        room.delta += chance * spot.walkValue;
      } else {
        room.choices[picked] += chance;
      }
      if (gapBetweenBestTwo(spot.values) < game.rules.ante[spot.room]) room.close += chance;
      if (rule.choose(spot) !== picked) room.offRule += chance;
    },
    outcome(spot, outcome, reward, chance) {
      const room = measures.rooms[spot.room];
      room.signals[outcome.signal] += chance;
      room.delta += chance * reward;
    },
    call(belief, call, value, chance) {
      const vector = shapes.vectors[belief.shape];
      const mass = shapes.mass(belief.shape, belief.lo, belief.hi);
      const from = Math.max(belief.lo, call - CLOSE_CALL);
      const to = Math.min(belief.hi, call + CLOSE_CALL);
      measures.callMade += chance;
      if (call >= belief.lo && call <= belief.hi) measures.callExact += (chance * vector[call]) / mass;
      if (from <= to) measures.callClose += (chance * shapes.mass(belief.shape, from, to)) / mass;
      measures.callDelta += chance * value;
    },
  });
  return measures;
}

/** How much the best value exceeds the second best. */
function gapBetweenBestTwo(values: ArrayLike<number>): number {
  let first = -Infinity;
  let second = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (values[i] > first) [first, second] = [values[i], first];
    else if (values[i] > second) second = values[i];
  }
  return first - second;
}

/** The mean of a per-room measure over the rooms of a night. */
export function perRoom(measures: Measures, pick: (room: RoomMeasures) => number): number {
  return measures.rooms.reduce((total, room) => total + pick(room), 0) / measures.rooms.length;
}
