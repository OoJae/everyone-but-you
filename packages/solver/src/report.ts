/**
 * Solves one rule set: the exact value of every reference strategy, what the
 * optimal player's nights look like, and every design target.
 */

import { NUMBER_COUNT, ROOM_COUNT, escrow, type Deal, type NightRules } from "../../rules/src/index.ts";
import { nightGame, type ExpiryRule } from "./game.ts";
import { measure, perRoom, type Measures } from "./measure.ts";
import { Shapes } from "./shapes.ts";
import { Solver, type Strategy } from "./solve.ts";
import {
  RULE_OF_THUMB,
  alwaysPass,
  alwaysStay,
  bestVisibleOnly,
  naiveVisible,
  optimal,
  optimalWalking,
  simpleReader,
} from "./strategies.ts";
import { checkTargets, penalty, type TargetCheck } from "./targets.ts";
import { tabulateRoom, type RoomTable } from "./tabulate.ts";

/**
 * Room tables keyed by the constants they depend on, shared between rule sets
 * so a search re-tabulates only the rooms it changed. All tables share one
 * `Shapes`, as the solver requires.
 */
export class TableCache {
  readonly shapes = new Shapes(NUMBER_COUNT);
  private readonly tables = new Map<string, RoomTable>();
  private readonly limit: number;

  /** `limit` caps the tables kept; past it the cache starts over. */
  constructor(limit = 2000) {
    this.limit = limit;
  }

  /** A solver for a rule set. The expiry rule changes no table, so tables are shared across it. */
  solver(rules: NightRules, expiry: ExpiryRule = "miss"): Solver<Deal> {
    const game = nightGame(rules, NUMBER_COUNT, ROOM_COUNT, expiry);
    const tables: RoomTable[] = [];
    for (let room = 0; room < ROOM_COUNT; room++) {
      const key = roomKey(rules, room);
      let table = this.tables.get(key);
      if (table === undefined) {
        if (this.tables.size >= this.limit) this.tables.clear();
        table = tabulateRoom(game, this.shapes, room);
        this.tables.set(key, table);
      }
      tables.push(table);
    }
    return new Solver(game, this.shapes, tables);
  }
}

/** Everything a room's table depends on. The call constants only enter the solver. */
function roomKey(rules: NightRules, room: number): string {
  const nerve = rules.nerve[room];
  return `${rules.ante[room]}/${rules.stay[room]}/${nerve.A}/${nerve.B}/${rules.coinCount}`;
}

/** One strategy's exact results. */
export interface StrategyResult {
  readonly name: string;
  /** Expected chips per night. */
  readonly value: number;
  readonly measures: Measures;
}

export interface Report {
  readonly rules: NightRules;
  readonly expiry: ExpiryRule;
  readonly escrow: number;
  /** Optimal first, then the reference strategies, best first. */
  readonly strategies: readonly StrategyResult[];
  readonly optimal: Measures;
  readonly checks: readonly TargetCheck[];
  readonly penalty: number;
  readonly met: number;
  readonly seconds: number;
}

/**
 * Solves a rule set. With `full` every reference strategy is walked night by
 * night; without it only what the targets need is computed, which is what a
 * search wants. `expiry` defaults to RULES.md's rule ("miss"); "no call" weighs the earlier draft.
 */
export function solveRules(
  rules: NightRules,
  cache = new TableCache(),
  full = true,
  expiry: ExpiryRule = "miss",
): Report {
  const started = performance.now();
  const solver = cache.solver(rules, expiry);
  const rule = RULE_OF_THUMB;

  const optimalMeasures = measure(solver.evaluate(optimal), rule);
  const visible = bestVisibleOnly(solver);
  const references: Strategy[] = [optimalWalking, visible, alwaysStay];
  if (full) references.push(simpleReader, rule, naiveVisible(rules), alwaysPass);

  const strategies: StrategyResult[] = [{ name: optimal.name, value: optimalMeasures.value, measures: optimalMeasures }];
  for (const strategy of references) {
    const evaluation = solver.evaluate(strategy);
    const measures = full ? measure(evaluation, rule) : valueOnly(evaluation.value);
    strategies.push({ name: strategy.name, value: measures.value, measures });
  }
  const valueOf = (name: string) => strategies.find((s) => s.name === name)!.value;

  const checks = checkTargets({
    optimal: optimalMeasures.value,
    walking: valueOf(optimalWalking.name),
    visibleOnly: valueOf(visible.name),
    alwaysStay: valueOf(alwaysStay.name),
    closeRooms: perRoom(optimalMeasures, (room) => room.close),
    offRuleRooms: perRoom(optimalMeasures, (room) => room.offRule),
    callExact: optimalMeasures.callExact,
    callWithin4: optimalMeasures.callClose,
    boltRooms: perRoom(optimalMeasures, (room) => room.bolt),
  });

  const [first, ...rest] = strategies;
  rest.sort((a, b) => b.value - a.value);
  return {
    rules,
    expiry,
    escrow: escrow(rules),
    strategies: [first, ...rest],
    optimal: optimalMeasures,
    checks,
    penalty: penalty(checks),
    met: checks.filter((check) => check.met).length,
    seconds: (performance.now() - started) / 1000,
  };
}

function valueOnly(value: number): Measures {
  return { value, rooms: [], callMade: NaN, callExact: NaN, callClose: NaN, callDelta: NaN };
}
