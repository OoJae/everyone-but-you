/**
 * The strategies the solver compares.
 *
 * `optimal` is the value of the game. The others are reference players: two
 * that never think, two that look at the table but never ask what it says
 * about their own number, and one that reads only what is certain.
 */

import { NUMBER_COUNT, type NightRules } from "../../rules/src/index.ts";
import { PASS, STAY } from "./game.ts";
import { WALK_AWAY, type Belief, type Solver, type Spot, type Strategy } from "./solve.ts";

/** The call of a player with no idea: the middle of the range, raw 31 (shown 32) in a real Night. */
export function blindCall(_belief: Belief, numbers: number): number {
  return Math.floor((numbers - 1) / 2);
}

/** The blind call in a real Night. */
export const BLIND_CALL = blindCall({ shape: 0, lo: 0, hi: NUMBER_COUNT - 1 }, NUMBER_COUNT);

/** Picks the choice worth most at every spot and calls what the belief makes most valuable. */
export const optimal: Strategy = {
  name: "optimal",
  choose: (spot) => best(spot.values),
};

/**
 * The optimal player who will also walk away: when stopping and letting the
 * night expire is worth more than either choice (and, in the last room, the
 * call that comes with it), they stop. Expiry is in the rules, so this is the
 * strongest player the house faces.
 */
export const optimalWalking: Strategy = {
  name: "optimal, walking away when it pays",
  choose(spot) {
    const pick = best(spot.values);
    return spot.walkValue > spot.values[pick] + spot.callValue + 1e-12 ? WALK_AWAY : pick;
  },
};

/** Stays in every room and calls blind. */
export const alwaysStay: Strategy = {
  name: "always stay",
  choose: () => STAY,
  call: blindCall,
};

/** Passes in every room and calls blind. */
export const alwaysPass: Strategy = {
  name: "always pass",
  choose: () => PASS,
  call: blindCall,
};

/**
 * "Stay unless a ghost with a number above `shown` holds", calling blind.
 * With 40 this is the rule of thumb the targets measure the optimal strategy against.
 */
export function stayUnlessAbove(shown: number): Strategy {
  return {
    name: `stay unless a ghost above ${shown} holds`,
    choose: (spot) => (spot.sight.best >= shown ? PASS : STAY),
    call: blindCall,
  };
}

/** The rule of thumb target 4 compares the optimal strategy with. */
export const RULE_OF_THUMB: Strategy = stayUnlessAbove(40);

/**
 * The best visible-only strategy. A visible-only player decides from the room
 * and the numbers still at the table, that is from how many ghosts hold and
 * the highest number among them. They never ask why a ghost bolted or held,
 * never use a room result, and call blind.
 *
 * Such a player's rooms do not affect one another, so the best of them simply
 * makes, for each (room, holders, highest number), the choice that pays more on
 * average over all nights. That average is exact: it is summed here over every
 * spot a harmless probing strategy visits.
 */
export function bestVisibleOnly(solver: Solver): Strategy {
  const probe: Strategy = {
    name: "probe",
    choose: (spot) => (spot.sight.holders === 0 ? STAY : PASS),
    call: blindCall,
  };
  // The probe's future does not depend on its choice, so at each spot the
  // values differ between choices by exactly what the room itself pays.
  const totals = new Map<number, Float64Array>();
  solver.evaluate(probe).walk({
    decision(spot, _picked, chance) {
      const key = tableKey(spot);
      let total = totals.get(key);
      if (total === undefined) totals.set(key, (total = new Float64Array(spot.values.length)));
      for (let choice = 0; choice < total.length; choice++) total[choice] += chance * spot.values[choice];
    },
  });
  const choices = new Map<number, number>();
  for (const [key, total] of totals) choices.set(key, best(total));
  return {
    name: "best visible-only",
    choose: (spot) => choices.get(tableKey(spot)) ?? STAY,
    call: blindCall,
  };
}

/**
 * A visible-only player who also ignores what the table says about their own
 * number: to them every number is always equally likely. They stay when that
 * makes staying pay more in this room, and call blind.
 */
export function naiveVisible(rules: NightRules, numbers = NUMBER_COUNT): Strategy {
  return {
    name: "visible, no inference",
    choose(spot) {
      const ante = rules.ante[spot.room];
      const stay = rules.stay[spot.room];
      const { holders, best: highest } = spot.sight;
      let pay = 0;
      for (let own = 0; own < numbers; own++) {
        if (own > highest) pay += 2 * ante + holders * stay + spot.carry;
        else if (own < highest) pay -= ante + stay;
      }
      return pay / numbers >= -ante ? STAY : PASS;
    },
    call: blindCall,
  };
}

/**
 * A simple reader. They keep only what is certain: a floor when a ghost bolts
 * that can only have been looking at them, and a floor or a ceiling from each
 * room result. Inside that range they treat every number as equally likely.
 * They stay when that makes staying pay more in this room, and they call the
 * middle of the range.
 */
export const simpleReader: Strategy = {
  name: "simple reader",
  choose(spot) {
    const stay = payUnderRange(spot, STAY);
    const pass = payUnderRange(spot, PASS);
    return stay >= pass ? STAY : PASS;
  },
  call: (belief: Belief) => Math.floor((belief.lo + belief.hi) / 2),
};

/** What a choice pays in this room if every number in the certain range is equally likely. */
function payUnderRange(spot: Spot, choice: number): number {
  let pay = 0;
  for (const outcome of spot.sight.outcomes[choice]) {
    const overlap = Math.min(spot.hi, outcome.hi) - Math.max(spot.lo, outcome.lo) + 1;
    if (overlap > 0) pay += overlap * (outcome.delta + (outcome.collects ? spot.carry : 0));
  }
  return pay / (spot.hi - spot.lo + 1);
}

/** The visible table of a spot: room, holders and the highest holder, as one number. */
function tableKey(spot: Spot): number {
  return (spot.room * 4 + spot.sight.holders) * 1024 + spot.sight.best + 1;
}

/** The index of the largest value. Ties, to within rounding, go to the first. */
export function best(values: ArrayLike<number>): number {
  let pick = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[pick] + 1e-12) pick = i;
  return pick;
}
