/**
 * One step of the constants search: solve a structure (antes, stays, call
 * ante) once, then price every glance (cost and line) that fits the escrow
 * cap. The equilibrium does not depend on the glance (nobody glances in it),
 * so one solve serves every glance.
 */

import { selfPlayProfile } from "./analysis.ts";
import { bestResponse } from "./best-response.ts";
import { solveEquilibrium } from "./equilibrium.ts";
import { evaluate } from "./evaluate.ts";
import { makePolicy } from "./policy.ts";
import { escrowOf, type DuelConstants } from "./rules.ts";
import { checkDuelTargets, duelPenalty, type DuelTargetInputs } from "./targets.ts";

export interface Structure {
  readonly ante: readonly number[];
  readonly stay: readonly number[];
  readonly callAnte: number;
}

export interface GlanceOption {
  readonly glanceCost: number;
  readonly glanceLine: number;
}

export interface Priced {
  readonly rules: DuelConstants;
  readonly escrow: number;
  readonly exploitability: number;
  readonly inputs: DuelTargetInputs;
  readonly met: number;
  readonly penalty: number;
}

export interface StudyOptions {
  readonly maxEscrow: number;
  /** Glance lines to try (raw). */
  readonly lines: readonly number[];
  /** Glance costs to try, at most what the escrow cap leaves. */
  readonly costs: readonly number[];
  /** CFR+ iterations at most. */
  readonly maxIterations?: number;
}

export function study(structure: Structure, options: StudyOptions): Priced[] {
  const base: DuelConstants = {
    numberCount: 64,
    lapCount: 3,
    ante: structure.ante,
    stay: structure.stay,
    glanceCost: 0,
    glanceLine: 32,
    callAnte: structure.callAnte,
  };
  const equilibrium = solveEquilibrium(base, { maxIterations: options.maxIterations ?? 12000, tolerance: 0.01 });
  const sigma = equilibrium.policy;
  const profile = selfPlayProfile(base, sigma);
  const alwaysStay = evaluate(base, makePolicy(base, "always stay", () => 1, sigma.call), sigma);
  const alwaysPass = evaluate(base, makePolicy(base, "always pass", () => 0, sigma.call), sigma);
  const blind = bestResponse(base, sigma, { blind: true }).value;
  const close = profile.reduce((t, lap) => t + lap.close, 0) / profile.length;
  const priced: Priced[] = [];
  for (const glanceLine of options.lines) {
    for (const glanceCost of options.costs) {
      const rules: DuelConstants = { ...base, glanceCost, glanceLine };
      const escrow = escrowOf(rules);
      if (escrow > options.maxEscrow) continue;
      const best = bestResponse(rules, sigma, { glance: "best" });
      const first = bestResponse(rules, sigma, { glance: "first" }).value;
      const blindGlance = bestResponse(rules, sigma, { glance: "best", blind: true }).value;
      const inputs: DuelTargetInputs = {
        alwaysStay,
        alwaysPass,
        bestBlind: Math.max(blind, blindGlance),
        spreads: profile.map((lap) => lap.spread),
        close,
        glanceRate: best.glanceRate.reduce((t, x) => t + x, 0),
        glanceOverAlways: best.value - first,
        glanceOverNever: best.value - equilibrium.exploitability,
      };
      const checks = checkDuelTargets(inputs);
      priced.push({
        rules,
        escrow,
        exploitability: equilibrium.exploitability,
        inputs,
        met: checks.filter((check) => check.met).length,
        penalty: duelPenalty(checks),
      });
    }
  }
  return priced;
}
