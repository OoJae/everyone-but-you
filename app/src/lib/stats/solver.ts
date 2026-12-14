/**
 * What the solver expects, for comparison with the nights actually played. Copied from
 * packages/solver/RESULTS.md (frozen constants v1, the expiry rule of docs/RULES.md); solver.test.ts
 * fails if that file and these figures disagree, and checks the bolt rates against the rules engine.
 *
 * Every figure is exact: the solver sums over every night a strategy can produce. Rates are 0 to 1.
 */
import { CALL_NEAR_RANGE, NUMBER_COUNT } from "@rules";

/** Share of rooms where at least one ghost bolts, by room. It does not depend on how the player plays. */
export const SOLVER_BOLT_RATE: readonly [number, number, number] = [0.698, 0.624, 0.528];

/** The same over all three rooms of a night (target 6). */
export const SOLVER_BOLT_RATE_ALL = 0.617;

/** The optimal believer's call: exact (target 5a), and within 4 with exact calls included (target 5b). */
export const SOLVER_CALL = { exact: 0.084, withinNear: 0.529 } as const;

/**
 * A blind call (the same number every night, as the solver's simple strategies make) is exact one
 * night in 64 and within 4 in nine nights in 64: the number and the four on each side.
 */
export const BLIND_CALL = {
  exact: 1 / NUMBER_COUNT,
  withinNear: (2 * CALL_NEAR_RANGE + 1) / NUMBER_COUNT,
} as const;

/** The optimal player's room-by-room figures, from the solver's room table. */
export interface SolverRoom {
  /** Share of rooms in which the optimal player stays. */
  readonly stays: number;
  /** Expected chips the room adds. */
  readonly chips: number;
}

export const SOLVER_ROOMS: readonly [SolverRoom, SolverRoom, SolverRoom] = [
  { stays: 0.795, chips: 0.386 },
  { stays: 0.647, chips: 0.443 },
  { stays: 0.546, chips: 1.999 },
];

/** Expected chips the optimal player's call adds (fee included). */
export const SOLVER_CALL_CHIPS = -3.21;

export interface SolverStrategy {
  readonly name: string;
  readonly description: string;
  /** Expected net chips a night: what the player ends with minus the escrow. */
  readonly chips: number;
}

/** Expected net chips a night for each strategy the solver measured, best first. */
export const SOLVER_STRATEGIES: readonly SolverStrategy[] = [
  { name: "optimal", description: "the best choice under the exact belief, and the best call", chips: -0.382 },
  { name: "simple reader", description: "keeps only what is certain", chips: -0.914 },
  { name: "best visible-only", description: "sees who holds, never reads why", chips: -3.141 },
  { name: "visible, no inference", description: "treats its own number as uniform", chips: -3.303 },
  { name: "always stay", description: "blind call", chips: -3.814 },
  { name: "stay unless a ghost above 40 holds", description: "blind call", chips: -3.931 },
  { name: "always pass", description: "blind call", chips: -15.313 },
];
