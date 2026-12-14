/**
 * The Duel's design targets, in priority order. Each is measured exactly
 * against the symmetric equilibrium (measure.ts).
 */

/** What the targets read from a solved rule set. */
export interface DuelTargetInputs {
  /** Expected chips per match against the equilibrium. */
  readonly alwaysStay: number;
  readonly alwaysPass: number;
  /** The best strategy that ignores the number it sees (it may read the history and glance). */
  readonly bestBlind: number;
  /** Per lap, max - min over numbers seen of the equilibrium's chance to stay. */
  readonly spreads: readonly number[];
  /** Share of the equilibrium's decisions where its two choices are less than one ante apart (all laps). */
  readonly close: number;
  /** The best responder with the glance: its chance of glancing in a match. */
  readonly glanceRate: number;
  /** How much the best glancing policy beats "always glance in lap 0" and "never glance" by, per match. */
  readonly glanceOverAlways: number;
  readonly glanceOverNever: number;
}

export interface DuelTarget {
  readonly id: string;
  readonly name: string;
  readonly goal: string;
  measure(x: DuelTargetInputs): number;
  shortfall(x: DuelTargetInputs): number;
  /** The unit a shortfall is weighed in when targets are traded against each other. */
  readonly scale: number;
  readonly unit: "chips" | "share";
}

export interface DuelTargetCheck {
  readonly target: DuelTarget;
  readonly measured: number;
  readonly shortfall: number;
  readonly met: boolean;
}

const atLeast = (goal: number, pick: (x: DuelTargetInputs) => number) => (x: DuelTargetInputs) =>
  Math.max(0, goal - pick(x));
const atMost = (goal: number, pick: (x: DuelTargetInputs) => number) => (x: DuelTargetInputs) =>
  Math.max(0, pick(x) - goal);
const minSpread = (x: DuelTargetInputs) => Math.min(...x.spreads);
const glanceGap = (x: DuelTargetInputs) => Math.min(x.glanceOverAlways, x.glanceOverNever);

export const DUEL_TARGETS: readonly DuelTarget[] = [
  {
    id: "T1",
    name: "Reading matters",
    goal: "the best strategy that ignores the number it sees loses at least 0.5 chips a match",
    measure: (x) => x.bestBlind,
    shortfall: atMost(-0.5, (x) => x.bestBlind),
    scale: 0.25,
    unit: "chips",
  },
  {
    id: "T2a",
    name: "Always stay costs",
    goal: "always stay loses at least 1 chip a match",
    measure: (x) => x.alwaysStay,
    shortfall: atMost(-1, (x) => x.alwaysStay),
    scale: 0.25,
    unit: "chips",
  },
  {
    id: "T2b",
    name: "Always pass costs",
    goal: "always pass loses at least 1 chip a match",
    measure: (x) => x.alwaysPass,
    shortfall: atMost(-1, (x) => x.alwaysPass),
    scale: 0.25,
    unit: "chips",
  },
  {
    id: "T3",
    name: "The number seen matters in every lap",
    goal: "in every lap the equilibrium's chance to stay varies by at least 50 points with the number seen",
    measure: minSpread,
    shortfall: atLeast(0.5, minSpread),
    scale: 0.1,
    unit: "share",
  },
  {
    id: "T4",
    name: "Decisions are real",
    goal: "in at least 25% of decisions the two choices are less than one ante apart",
    measure: (x) => x.close,
    shortfall: atLeast(0.25, (x) => x.close),
    scale: 0.05,
    unit: "share",
  },
  {
    id: "T5a",
    name: "Glance is situational: how often",
    goal: "the best responder glances in 10% to 90% of matches",
    measure: (x) => x.glanceRate,
    shortfall: (x) => Math.max(0, 0.1 - x.glanceRate) + Math.max(0, x.glanceRate - 0.9),
    scale: 0.1,
    unit: "share",
  },
  {
    id: "T5b",
    name: "Glance is situational: neither always nor never",
    goal: "glancing when it pays beats both always glancing (lap 0) and never glancing by 0.05 chips a match",
    measure: glanceGap,
    shortfall: atLeast(0.05, glanceGap),
    scale: 0.05,
    unit: "chips",
  },
];

export function checkDuelTargets(x: DuelTargetInputs): DuelTargetCheck[] {
  return DUEL_TARGETS.map((target) => {
    const shortfall = target.shortfall(x);
    return { target, measured: target.measure(x), shortfall, met: shortfall < 1e-9 };
  });
}

/** One number to minimise when no rule set meets every target (earlier targets weigh more). */
export function duelPenalty(checks: readonly DuelTargetCheck[]): number {
  let total = 0;
  checks.forEach((check, i) => {
    total += 2 ** (checks.length - i) * (check.shortfall / check.target.scale);
  });
  return total;
}
