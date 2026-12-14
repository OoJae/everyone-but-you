/**
 * PRESS, the candidate third choice of docs/RULES.md ("Candidate addition:
 * PRESS"), weighed by the solver.
 *
 * PRESS is not in the rules engine and must not be until it ships, so this file
 * plays it on top of the engine: STAY and PASS are the engine's, and only the
 * press itself is written out here, from the RULES.md text:
 *
 * - PRESS puts `2 * STAY[k]` at risk instead of `STAY[k]`.
 * - Each ghost that held at the deal is tested again with its nerve lowered by
 *   `PRESS_DROP` and a second, independent coin: it bolts when
 *   `seen >= NERVE - PRESS_DROP` and that coin is not 0.
 * - The room then resolves as a STAY against the ghosts still holding. A ghost
 *   that bolted from the press leaves its ante and its stay in the pot; a ghost
 *   still holding has matched the press, `2 * STAY[k]`.
 *
 * So a press that wins pays `2 * ANTE + (pressBolted) * STAY + (stillHolding) * 2 * STAY + carry`,
 * a tie pays nothing and keeps the carry, and a loss costs `ANTE + 2 * STAY`.
 * The player sees which ghosts bolted from the press, as they see every bolt.
 */

import { GHOST_COUNT, NUMBER_COUNT, ROOM_COUNT, bolts, type Deal, type NightRules } from "../../rules/src/index.ts";
import { coinClasses, nightGame, STAY, viewOf, type Completion, type ExpiryRule, type Game, type Play } from "./game.ts";
import { measure, perRoom, type Measures } from "./measure.ts";
import { Shapes } from "./shapes.ts";
import { Solver, type Spot, type Strategy } from "./solve.ts";
import { RULE_OF_THUMB, alwaysStay, bestVisibleOnly, optimal, optimalWalking } from "./strategies.ts";
import { checkTargets, type TargetCheck } from "./targets.ts";

/** The choice index of PRESS. */
export const PRESS = 2;

/** How far a press lowers each holding ghost's nerve, as RULES.md proposes. */
export const PRESS_DROP = 16;

/** A deal with the two press coins, drawn with the deal and used only if the player presses. */
export interface PressDeal extends Deal {
  readonly pressA: number;
  readonly pressB: number;
}

const RESULTS = ["won", "tied", "lost"] as const;

/** The Night with PRESS as a third choice. */
export function pressGame(
  rules: NightRules,
  pressDrop = PRESS_DROP,
  numbers = NUMBER_COUNT,
  rooms = ROOM_COUNT,
  expiry: ExpiryRule = "miss",
): Game<PressDeal> {
  const base = nightGame(rules, numbers, rooms, expiry);
  // After a press the player sees the result and which ghosts bolted from it.
  const pressSignals: string[] = [];
  for (const result of RESULTS) for (let flags = 0; flags < 4; flags++) pressSignals.push(`pressed, ${result}, bolts ${flags}`);
  const signals = [...base.signals, ...pressSignals];

  return {
    rules,
    rooms,
    numbers,
    expiry,
    choices: [...base.choices, "press"],
    signals,
    views: base.views,

    completions(ghostA, ghostB) {
      const deals: Completion<PressDeal>[] = [];
      const classes = coinClasses(rules.coinCount);
      for (const a of classes) {
        for (const b of classes) {
          for (const pa of classes) {
            for (const pb of classes) {
              deals.push({
                deal: { ghostA, ghostB, coinA: a.coin, coinB: b.coin, pressA: pa.coin, pressB: pb.coin },
                weight: a.weight * b.weight * pa.weight * pb.weight,
              });
            }
          }
        }
      }
      return deals;
    },

    play(room, own, deal, choice, carry): Play {
      if (choice !== PRESS) return base.play(room, own, deal, choice, carry);
      const ante = rules.ante[room];
      const stay = rules.stay[room];
      const nerve = rules.nerve[room];
      const flags = bolts(room, own, deal, rules);
      const holdA = !flags.boltA;
      const holdB = !flags.boltB;
      const pressBoltA = holdA && Math.max(own, deal.ghostB) >= nerve.A - pressDrop && deal.pressA !== 0;
      const pressBoltB = holdB && Math.max(own, deal.ghostA) >= nerve.B - pressDrop && deal.pressB !== 0;
      const stillA = holdA && !pressBoltA;
      const stillB = holdB && !pressBoltB;
      const before = Number(holdA) + Number(holdB);
      const after = Number(stillA) + Number(stillB);
      const best = Math.max(stillA ? deal.ghostA : -1, stillB ? deal.ghostB : -1);
      const result = own > best ? "won" : own === best ? "tied" : "lost";
      const delta =
        result === "won"
          ? GHOST_COUNT * ante + (before - after) * stay + after * 2 * stay + carry
          : result === "tied"
            ? 0
            : -(ante + 2 * stay);
      const firstHolder = Math.max(holdA ? deal.ghostA : -1, holdB ? deal.ghostB : -1);
      return {
        view: viewOf(flags.boltA, flags.boltB),
        holders: before,
        best: firstHolder,
        signal: base.signals.length + RESULTS.indexOf(result) * 4 + viewOf(pressBoltA, pressBoltB),
        delta,
        carry: result === "tied" ? carry : 0,
      };
    },

    callDelta: base.callDelta,
    expire: base.expire,
  };
}

/** ESCROW with PRESS: every ante, twice every stay and the call fee. */
export function pressEscrow(rules: NightRules): number {
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
  return sum(rules.ante) + 2 * sum(rules.stay) + rules.callFee;
}

/** What PRESS does to the Night under a rule set. */
export interface PressStudy {
  readonly rules: NightRules;
  readonly pressDrop: number;
  readonly escrow: number;
  /** Expected chips per night with PRESS available. */
  readonly optimal: number;
  readonly walking: number;
  readonly visibleOnly: number;
  readonly alwaysStay: number;
  readonly measures: Measures;
  /** Per room and over the night: the share of rooms where the optimal player presses. */
  readonly pressRooms: readonly number[];
  readonly pressShare: number;
  /**
   * Bluffs: presses made when a STAY would more likely lose than win, as a
   * share of all rooms and of presses. A press like that pays only because it
   * makes ghosts bolt.
   */
  readonly bluffShare: number;
  readonly bluffOfPresses: number;
  /** Every target, measured with PRESS available. */
  readonly checks: readonly TargetCheck[];
}

/** Solves the Night with PRESS and measures it against the targets. */
export function studyPress(rules: NightRules, pressDrop = PRESS_DROP, expiry: ExpiryRule = "miss"): PressStudy {
  const solver = new Solver(pressGame(rules, pressDrop, NUMBER_COUNT, ROOM_COUNT, expiry), new Shapes(NUMBER_COUNT));
  const evaluation = solver.evaluate(optimal);
  const measures = measure(evaluation, RULE_OF_THUMB);
  const { shapes } = solver;

  let bluffs = 0;
  let presses = 0;
  evaluation.walk({
    decision(spot: Spot, picked: number, chance: number) {
      if (picked !== PRESS) return;
      presses += chance;
      if (chanceStayWins(shapes, spot) < 0.5) bluffs += chance;
    },
  });

  const value = (strategy: Strategy) => solver.evaluate(strategy).value;
  const walking = value(optimalWalking);
  const visibleOnly = value(bestVisibleOnly(solver));
  const stay = value(alwaysStay);
  const pressRooms = measures.rooms.map((room) => room.choices[PRESS]);
  const checks = checkTargets({
    optimal: measures.value,
    walking,
    visibleOnly,
    alwaysStay: stay,
    closeRooms: perRoom(measures, (room) => room.close),
    offRuleRooms: perRoom(measures, (room) => room.offRule),
    callExact: measures.callExact,
    callWithin4: measures.callClose,
    boltRooms: perRoom(measures, (room) => room.bolt),
  });
  return {
    rules,
    pressDrop,
    escrow: pressEscrow(rules),
    optimal: measures.value,
    walking,
    visibleOnly,
    alwaysStay: stay,
    measures,
    pressRooms,
    pressShare: pressRooms.reduce((a, b) => a + b, 0) / pressRooms.length,
    bluffShare: bluffs / ROOM_COUNT,
    bluffOfPresses: presses > 0 ? bluffs / presses : 0,
    checks,
  };
}

/** The chance a STAY would win at this spot, under the spot's belief. */
function chanceStayWins(shapes: Shapes, spot: Spot): number {
  const belief = shapes.vectors[spot.shape];
  const mass = shapes.mass(spot.shape, spot.lo, spot.hi);
  let won = 0;
  for (const outcome of spot.sight.outcomes[STAY]) {
    if (outcome.signal !== 0) continue; // "won"
    const vector = shapes.vectors[outcome.shape];
    for (let n = Math.max(spot.lo, outcome.lo); n <= Math.min(spot.hi, outcome.hi); n++) {
      won += belief[n] * outcome.scale * vector[n];
    }
  }
  return won / mass;
}
