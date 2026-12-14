/**
 * The design targets the Night's constants are frozen against, in priority
 * order. Each one is measured exactly by the solver (see report.ts).
 *
 * Target 1 is measured on the strongest player the rules allow: optimal play
 * that also walks away (lets the night expire) when that pays, because an
 * expired night scores no call. Target 1b, added last, asks the same band of
 * a player who always acts, which is every player of the app.
 */

/** What the targets read from a solved rule set. */
export interface TargetInputs {
  /** Expected chips per night of optimal play that acts in every room. */
  readonly optimal: number;
  /**
   * Expected chips per night of optimal play that also walks away (lets the
   * night expire) when that pays. Expiry is in the rules, so this is the
   * strongest player the house faces.
   */
  readonly walking: number;
  /** Expected chips per night of the best visible-only player, and of always stay. */
  readonly visibleOnly: number;
  readonly alwaysStay: number;
  /** Share of rooms where the optimal player's two choices are worth less than one ante apart. */
  readonly closeRooms: number;
  /** Share of rooms where the optimal choice differs from "stay unless a ghost above 40 holds". */
  readonly offRuleRooms: number;
  /** Chance the optimal believer's call is exact, and within 4. */
  readonly callExact: number;
  readonly callWithin4: number;
  /** Share of rooms where at least one ghost bolts. */
  readonly boltRooms: number;
}

export interface Target {
  readonly id: string;
  readonly name: string;
  /** The goal in words, for reports. */
  readonly goal: string;
  /** The measured value shown in reports. */
  measure(inputs: TargetInputs): number;
  /** How far the rule set is from the goal, in the goal's own units; 0 when met. */
  shortfall(inputs: TargetInputs): number;
  /** The unit a shortfall is weighed in when targets are traded against each other. */
  readonly scale: number;
  /** Chips, or a share of rooms or nights. */
  readonly unit: "chips" | "share";
}

export interface TargetCheck {
  readonly target: Target;
  readonly measured: number;
  readonly shortfall: number;
  readonly met: boolean;
}

const atLeast = (goal: number, pick: (x: TargetInputs) => number) => (x: TargetInputs) => Math.max(0, goal - pick(x));
const atMost = (goal: number, pick: (x: TargetInputs) => number) => (x: TargetInputs) => Math.max(0, pick(x) - goal);

const reading = (x: TargetInputs) => x.optimal - x.visibleOnly;

export const TARGETS: readonly Target[] = [
  {
    id: "1",
    name: "The house never loses on average",
    goal: "optimal play, walking away when that pays, earns between -0.5 and 0 chips a night",
    measure: (x) => x.walking,
    shortfall: (x) => Math.max(0, x.walking) + Math.max(0, -0.5 - x.walking),
    scale: 0.25,
    unit: "chips",
  },
  {
    id: "2",
    name: "Reading matters",
    goal: "optimal play beats the best visible-only player by at least 1.5 chips a night",
    measure: reading,
    shortfall: atLeast(1.5, reading),
    scale: 0.5,
    unit: "chips",
  },
  {
    id: "3",
    name: "Recklessness costs",
    goal: "always stay earns -3 chips a night or worse",
    measure: (x) => x.alwaysStay,
    shortfall: atMost(-3, (x) => x.alwaysStay),
    scale: 1,
    unit: "chips",
  },
  {
    id: "4a",
    name: "Decisions are real: close calls",
    goal: "in at least 30% of rooms the two choices differ by less than one ante",
    measure: (x) => x.closeRooms,
    shortfall: atLeast(0.3, (x) => x.closeRooms),
    scale: 0.05,
    unit: "share",
  },
  {
    id: "4b",
    name: "Decisions are real: no rule of thumb",
    goal: 'the optimal choice differs from "stay unless a ghost above 40 holds" in at least 20% of rooms',
    measure: (x) => x.offRuleRooms,
    shortfall: atLeast(0.2, (x) => x.offRuleRooms),
    scale: 0.05,
    unit: "share",
  },
  {
    id: "5a",
    name: "The call is a skill: exact",
    goal: "the optimal believer's call is exact in at least 8% of nights",
    measure: (x) => x.callExact,
    shortfall: atLeast(0.08, (x) => x.callExact),
    scale: 0.01,
    unit: "share",
  },
  {
    id: "5b",
    name: "The call is a skill: close",
    goal: "the optimal believer's call is within 4 in at least 50% of nights",
    measure: (x) => x.callWithin4,
    shortfall: atLeast(0.5, (x) => x.callWithin4),
    scale: 0.05,
    unit: "share",
  },
  {
    id: "6",
    name: "Something happens",
    goal: "at least one ghost bolts in at least 60% of rooms",
    measure: (x) => x.boltRooms,
    shortfall: atLeast(0.6, (x) => x.boltRooms),
    scale: 0.05,
    unit: "share",
  },
  {
    id: "1b",
    name: "The house never loses, for players who always act",
    goal: "optimal play that never lets a night expire earns between -0.5 and 0 chips a night",
    measure: (x) => x.optimal,
    shortfall: (x) => Math.max(0, x.optimal) + Math.max(0, -0.5 - x.optimal),
    scale: 0.25,
    unit: "chips",
  },
];

/** Measures every target. */
export function checkTargets(inputs: TargetInputs): TargetCheck[] {
  return TARGETS.map((target) => {
    const shortfall = target.shortfall(inputs);
    // A hair of tolerance so a value printed as meeting its goal does meet it.
    return { target, measured: target.measure(inputs), shortfall, met: shortfall < 1e-9 };
  });
}

/**
 * One number to minimise when no rule set meets every target: the shortfalls,
 * each in its own unit, weighted so that an earlier target always counts for
 * more than a later one of the same size.
 */
export function penalty(checks: readonly TargetCheck[]): number {
  let total = 0;
  checks.forEach((check, i) => {
    total += 2 ** (checks.length - i) * (check.shortfall / check.target.scale);
  });
  return total;
}
