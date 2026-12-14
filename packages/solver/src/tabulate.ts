/**
 * Tabulates a game: plays every possible room through the rules engine and
 * records, for everything the player can see, how likely each own number makes
 * it and what each choice then pays.
 *
 * For one room that is 64 own numbers x 64 x 64 ghost numbers x every way to
 * complete the deal (the coins, as weighted classes) x every choice. Sights
 * that say the same thing about the player's number and pay the same for every
 * choice are merged into one class, which leaves a few hundred classes per room
 * instead of sixteen thousand sights.
 */

import type { Game, Play } from "./game.ts";
import { Shapes, lcm, type Likelihood } from "./shapes.ts";

/** One thing that can follow a choice, as the player sees it. */
export interface Outcome extends Likelihood {
  /** Index into the game's signals. */
  readonly signal: number;
  /** Chips the room adds to the player's result, before any carry. */
  readonly delta: number;
  /** True when the carry is paid out on top of `delta`. */
  readonly collects: boolean;
  /** The carry afterwards is `carryBase`, plus the old carry when `keeps`. */
  readonly carryBase: number;
  readonly keeps: boolean;
}

/** Every sight at the deal that says the same about the player and pays the same. */
export interface SightClass {
  readonly index: number;
  /** Index of the class's atom in the room table. */
  readonly atom: number;
  /** The chance of a sight in this class is `weight * shape[n]` on the atom's interval. */
  weight: number;
  readonly holders: number;
  /** The highest number among the ghosts that hold, or -1. */
  readonly best: number;
  /** What can follow each choice. */
  readonly outcomes: readonly (readonly Outcome[])[];
}

/** The classes that share one likelihood over own numbers. */
export interface Atom {
  readonly shape: number;
  readonly lo: number;
  readonly hi: number;
  readonly classes: SightClass[];
  /** The sum of the classes' weights. */
  weight: number;
}

export interface RoomTable {
  readonly atoms: Atom[];
  readonly classes: SightClass[];
  /** The class of each sight, at (ghostA * numbers + ghostB) * views + view; -1 if it cannot happen. */
  readonly classAt: Int32Array;
}

export function tabulate<D>(game: Game<D>, shapes: Shapes): RoomTable[] {
  const tables: RoomTable[] = [];
  for (let room = 0; room < game.rooms; room++) tables.push(tabulateRoom(game, shapes, room));
  return tables;
}

/** The first play seen for a (view, choice, signal), kept to probe how the carry enters. */
interface Sample<D> {
  readonly own: number;
  readonly deal: D;
  readonly play: Play;
}

export function tabulateRoom<D>(game: Game<D>, shapes: Shapes, room: number): RoomTable {
  const numbers = game.numbers;
  const choices = game.choices.length;
  const signals = game.signals.length;
  const slots = game.views * choices * signals;

  // Scratch space for one pair of ghost numbers.
  const seen = new Float64Array(game.views * numbers); // coin draws that show own number n this view
  const followed = new Float64Array(slots * numbers); // ... and then this signal after this choice
  const samples = new Array<Sample<D> | undefined>(slots);
  const holders = new Int32Array(game.views);
  const best = new Int32Array(game.views);

  const table: RoomTable = {
    atoms: [],
    classes: [],
    classAt: new Int32Array(numbers * numbers * game.views).fill(-1),
  };
  const classIds = new Map<string, number>();
  const atomIds = new Map<string, number>();

  for (let ghostA = 0; ghostA < numbers; ghostA++) {
    for (let ghostB = 0; ghostB < numbers; ghostB++) {
      const completions = game.completions(ghostA, ghostB);
      let draws = 0;
      for (const completion of completions) draws += completion.weight;
      seen.fill(0);
      followed.fill(0);
      samples.fill(undefined);

      for (let own = 0; own < numbers; own++) {
        for (const { deal, weight } of completions) {
          for (let choice = 0; choice < choices; choice++) {
            const play = game.play(room, own, deal, choice, 0);
            if (choice === 0) {
              seen[play.view * numbers + own] += weight;
              holders[play.view] = play.holders;
              best[play.view] = play.best;
            }
            const slot = (play.view * choices + choice) * signals + play.signal;
            followed[slot * numbers + own] += weight;
            const sample = samples[slot];
            if (sample === undefined) samples[slot] = { own, deal, play };
            else if (sample.play.delta !== play.delta || sample.play.carry !== play.carry) {
              throw new Error("a signal must fix the payoff: two plays the player cannot tell apart paid differently");
            }
          }
        }
      }

      const chance = 1 / (numbers * numbers * draws);
      for (let view = 0; view < game.views; view++) {
        const counts = seen.subarray(view * numbers, (view + 1) * numbers);
        const sight = shapes.split(counts);
        if (sight === null) continue;

        const outcomes: Outcome[][] = [];
        for (let choice = 0; choice < choices; choice++) {
          const list: Outcome[] = [];
          for (let signal = 0; signal < signals; signal++) {
            const slot = (view * choices + choice) * signals + signal;
            const sample = samples[slot];
            if (sample === undefined) continue;
            const joint = followed.subarray(slot * numbers, (slot + 1) * numbers);
            list.push({ signal, ...conditional(shapes, joint, counts, sight), ...payoff(game, room, choice, sample) });
          }
          outcomes.push(list);
        }

        const atomKey = `${sight.shape}/${sight.lo}/${sight.hi}`;
        const classKey = `${atomKey}|${holders[view]}/${best[view]}|${outcomes.map(outcomesKey).join("|")}`;
        let index = classIds.get(classKey);
        if (index === undefined) {
          let atom = atomIds.get(atomKey);
          if (atom === undefined) {
            atom = table.atoms.length;
            atomIds.set(atomKey, atom);
            table.atoms.push({ shape: sight.shape, lo: sight.lo, hi: sight.hi, classes: [], weight: 0 });
          }
          index = table.classes.length;
          classIds.set(classKey, index);
          const fresh = { index, atom, weight: 0, holders: holders[view], best: best[view], outcomes };
          table.classes.push(fresh);
          table.atoms[atom].classes.push(fresh);
        }
        const weight = sight.scale * chance;
        table.classes[index].weight += weight;
        table.atoms[table.classes[index].atom].weight += weight;
        table.classAt[(ghostA * numbers + ghostB) * game.views + view] = index;
      }
    }
  }

  check(game, shapes, table);
  return table;
}

/** A key that is equal exactly when two lists of outcomes are. */
function outcomesKey(list: readonly Outcome[]): string {
  let key = "";
  for (const o of list) {
    key += `${o.signal},${o.shape},${o.lo},${o.hi},${o.scale},${o.delta},${o.collects},${o.carryBase},${o.keeps};`;
  }
  return key;
}

/** The likelihood of a signal given the sight: joint counts over sight counts, on the sight's interval. */
function conditional(
  shapes: Shapes,
  joint: ArrayLike<number>,
  counts: ArrayLike<number>,
  sight: Likelihood,
): Likelihood {
  let common = 1;
  for (let n = sight.lo; n <= sight.hi; n++) common = lcm(common, counts[n]);
  const ratio = new Array<number>(shapes.size).fill(0);
  for (let n = sight.lo; n <= sight.hi; n++) ratio[n] = (joint[n] * common) / counts[n];
  const likelihood = shapes.split(ratio);
  if (likelihood === null) throw new Error("a signal was sampled but has no likelihood");
  return { ...likelihood, scale: likelihood.scale / common };
}

/** How a signal pays, with the carry's part found by replaying one sample with a carry. */
function payoff<D>(game: Game<D>, room: number, choice: number, sample: Sample<D>) {
  const base = sample.play;
  const one = game.play(room, sample.own, sample.deal, choice, 1);
  const two = game.play(room, sample.own, sample.deal, choice, 2);
  const paid = one.delta - base.delta;
  const kept = one.carry - base.carry;
  const linear = two.delta === base.delta + 2 * paid && two.carry === base.carry + 2 * kept;
  if (!linear || (paid !== 0 && paid !== 1) || (kept !== 0 && kept !== 1) || one.signal !== base.signal) {
    throw new Error("the solver expects a carry to be paid out, kept or dropped, and nothing else");
  }
  return { delta: base.delta, collects: paid === 1, carryBase: base.carry, keeps: kept === 1 };
}

/** Every own number must see some sight with certainty, and some signal after every choice. */
function check<D>(game: Game<D>, shapes: Shapes, table: RoomTable): void {
  const close = (x: number) => Math.abs(x - 1) < 1e-9;
  for (let own = 0; own < game.numbers; own++) {
    let total = 0;
    for (const atom of table.atoms) {
      if (own < atom.lo || own > atom.hi) continue;
      total += atom.weight * shapes.vectors[atom.shape][own];
      for (const sight of atom.classes) {
        for (const list of sight.outcomes) {
          let after = 0;
          for (const outcome of list) {
            if (own >= outcome.lo && own <= outcome.hi) after += outcome.scale * shapes.vectors[outcome.shape][own];
          }
          if (!close(after)) throw new Error(`signals of class ${sight.index} do not sum to 1 for own number ${own}`);
        }
      }
    }
    if (!close(total)) throw new Error(`sights do not sum to 1 for own number ${own}`);
  }
}
