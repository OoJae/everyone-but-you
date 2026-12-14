/**
 * Brute force for tiny Nights, written to share nothing with the solver but
 * the rules engine.
 *
 * It lists every hidden world (the player's number, every ghost number and
 * every coin), all equally likely, and plays the night by backward induction
 * over the player's information sets: a set is the worlds that agree on
 * everything the player has seen so far. No beliefs, no shapes, no classes.
 * It is exponential, so it only runs on games with a handful of numbers.
 */

import { resolveRoom, scoreCall, type Choice, type Deal, type NightRules } from "../../rules/src/index.ts";

interface World {
  readonly own: number;
  readonly deals: readonly Deal[];
}

/**
 * A tiny Night: the rule set, how many numbers and how many rooms. `expiry`
 * says how an expired night scores its missing call: "miss" (the default,
 * RULES.md) or "no call" (the earlier rule).
 */
export interface TinyGame {
  readonly rules: NightRules;
  readonly numbers: number;
  readonly rooms: number;
  readonly expiry?: "miss" | "no call";
}

/** How the player plays: optimally, optimally with walking away, or a fixed choice every room with a fixed call. */
export type BrutePolicy =
  | { readonly kind: "optimal" }
  | { readonly kind: "walking" }
  | { readonly kind: "fixed"; readonly choice: Choice; readonly call: number };

/** What brute force measures along the nights the policy plays. Every chance is per night. */
export interface BruteMeasures {
  value: number;
  /** Per room: chance at least one ghost bolts, chance the two choices are less than one ante apart. */
  bolt: number[];
  close: number[];
  /** Per room: chance of each choice ("stay", "pass") and of walking away. */
  stays: number[];
  walked: number[];
  callExact: number;
  callClose: number;
}

const CHOICES: readonly Choice[] = ["stay", "pass"];

/** Every hidden world of a tiny game. */
export function worlds(game: TinyGame): World[] {
  const { numbers, rooms, rules } = game;
  let partial: Deal[][] = [[]];
  for (let room = 0; room < rooms; room++) {
    const next: Deal[][] = [];
    for (const deals of partial) {
      for (let ghostA = 0; ghostA < numbers; ghostA++) {
        for (let ghostB = 0; ghostB < numbers; ghostB++) {
          for (let coinA = 0; coinA < rules.coinCount; coinA++) {
            for (let coinB = 0; coinB < rules.coinCount; coinB++) {
              next.push([...deals, { ghostA, ghostB, coinA, coinB }]);
            }
          }
        }
      }
    }
    partial = next;
  }
  const all: World[] = [];
  for (let own = 0; own < numbers; own++) for (const deals of partial) all.push({ own, deals });
  return all;
}

/** Chips the rest of the night adds when the player stops acting before choosing in `room`. */
function walkAway(game: TinyGame, room: number): number {
  let chips = (game.expiry ?? "miss") === "miss" ? -game.rules.callFee : 0;
  for (let later = room; later < game.rooms; later++) chips -= game.rules.ante[later];
  return chips;
}

/** Splits worlds by a key. */
function groupBy<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group === undefined) groups.set(k, [item]);
    else group.push(item);
  }
  return [...groups.values()];
}

/** The best call for a set of worlds: the most total chips, ties to the lowest number. */
function bestCall(game: TinyGame, set: readonly World[]): { call: number; total: number } {
  let best = { call: 0, total: -Infinity };
  for (let call = 0; call < game.numbers; call++) {
    let total = 0;
    for (const world of set) total += scoreCall(world.own, call, game.rules).delta;
    if (total > best.total) best = { call, total };
  }
  return best;
}

/** One choice in one information set: the total chips from here, and the worlds behind each signal. */
function afterChoice(
  game: TinyGame,
  room: number,
  set: readonly World[],
  choice: Choice,
  carry: number,
  policy: BrutePolicy,
): { total: number; branches: { worlds: World[]; carry: number }[] } {
  let total = 0;
  const bySignal = groupBy(set, (world) => resolveRoom(room, world.own, world.deals[room], choice, carry, game.rules).result);
  const branches: { worlds: World[]; carry: number }[] = [];
  for (const group of bySignal) {
    const first = resolveRoom(room, group[0].own, group[0].deals[room], choice, carry, game.rules);
    for (const world of group) {
      const outcome = resolveRoom(room, world.own, world.deals[room], choice, carry, game.rules);
      if (outcome.delta !== first.delta || outcome.carry !== first.carry) {
        throw new Error("two worlds the player cannot tell apart paid differently");
      }
      total += outcome.delta;
    }
    if (room < game.rooms - 1) total += totalFrom(game, room + 1, group, first.carry, policy);
    branches.push({ worlds: group, carry: first.carry });
  }
  return { total, branches };
}

/** What the player sees at the deal of a world. */
function sightKey(game: TinyGame, room: number, world: World): string {
  const deal = world.deals[room];
  const seen = resolveRoom(room, world.own, deal, "pass", 0, game.rules);
  return `${deal.ghostA}/${deal.ghostB}/${seen.boltA}/${seen.boltB}`;
}

interface Decision {
  /** Total chips of each choice from here, the call included in the last room. */
  readonly totals: number[];
  /** The pick: an index into CHOICES, or -1 to walk away. */
  readonly pick: number;
  readonly call: number;
}

function decide(game: TinyGame, room: number, set: readonly World[], carry: number, policy: BrutePolicy): Decision {
  const last = room === game.rooms - 1;
  const call = last ? (policy.kind === "fixed" ? { call: policy.call, total: callTotal(game, set, policy.call) } : bestCall(game, set)) : null;
  const totals = CHOICES.map((choice) => afterChoice(game, room, set, choice, carry, policy).total + (call?.total ?? 0));
  let pick: number;
  if (policy.kind === "fixed") pick = CHOICES.indexOf(policy.choice);
  else {
    pick = totals[1] > totals[0] ? 1 : 0;
    if (policy.kind === "walking" && set.length * walkAway(game, room) > totals[pick]) pick = -1;
  }
  return { totals, pick, call: call?.call ?? 0 };
}

function callTotal(game: TinyGame, set: readonly World[], call: number): number {
  let total = 0;
  for (const world of set) total += scoreCall(world.own, call, game.rules).delta;
  return total;
}

/** Total chips over `set` from `room` to the end of the night. */
function totalFrom(game: TinyGame, room: number, set: readonly World[], carry: number, policy: BrutePolicy): number {
  let total = 0;
  for (const group of groupBy(set, (world) => sightKey(game, room, world))) {
    const decision = decide(game, room, group, carry, policy);
    total += decision.pick === -1 ? group.length * walkAway(game, room) : decision.totals[decision.pick];
  }
  return total;
}

/** Plays every world under the policy and measures what happens. */
export function bruteForce(game: TinyGame, policy: BrutePolicy): BruteMeasures {
  const all = worlds(game);
  const measures: BruteMeasures = {
    value: 0,
    bolt: new Array(game.rooms).fill(0),
    close: new Array(game.rooms).fill(0),
    stays: new Array(game.rooms).fill(0),
    walked: new Array(game.rooms).fill(0),
    callExact: 0,
    callClose: 0,
  };
  const per = 1 / all.length;

  const trace = (room: number, set: readonly World[], carry: number): void => {
    for (const group of groupBy(set, (world) => sightKey(game, room, world))) {
      const chance = group.length * per;
      const seen = resolveRoom(room, group[0].own, group[0].deals[room], "pass", 0, game.rules);
      if (seen.holders < 2) measures.bolt[room] += chance;
      const decision = decide(game, room, group, carry, policy);
      const gap = Math.abs(decision.totals[0] - decision.totals[1]) / group.length;
      if (gap < game.rules.ante[room]) measures.close[room] += chance;
      if (decision.pick === -1) {
        measures.walked[room] += chance;
        measures.value += chance * walkAway(game, room);
        continue;
      }
      if (decision.pick === 0) measures.stays[room] += chance;
      if (room === game.rooms - 1) {
        measures.value += decision.totals[decision.pick] * per;
        for (const world of group) {
          const miss = Math.abs(world.own - decision.call);
          if (miss === 0) measures.callExact += per;
          if (miss <= 4) measures.callClose += per;
        }
        continue;
      }
      const { branches } = afterChoice(game, room, group, CHOICES[decision.pick], carry, policy);
      for (const world of group) {
        measures.value += resolveRoom(room, world.own, world.deals[room], CHOICES[decision.pick], carry, game.rules).delta * per;
      }
      for (const branch of branches) trace(room + 1, branch.worlds, branch.carry);
    }
  };
  trace(0, all, 0);
  return measures;
}
