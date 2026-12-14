/**
 * The few statistics the stats page needs, written out so every figure on it can be checked: a
 * chi-square test of uniform draws, a confidence interval for a rate and one for a mean. Pure.
 */

// ---------------------------------------------------------------------------
// Chi-square test of a uniform distribution
// ---------------------------------------------------------------------------

/**
 * The chi-square approximation is usually trusted once every cell is expected at least this many
 * times. Below it the p-value means little, so `uniformTest` gives none.
 */
export const MIN_EXPECTED = 5;

export interface ChiSquare {
  /** Total draws. */
  readonly draws: number;
  /** How many times each value is expected under a uniform draw. */
  readonly expected: number;
  /** Sum over values of (observed - expected)^2 / expected. */
  readonly statistic: number;
  /** Degrees of freedom: values - 1. */
  readonly df: number;
  /** Chance of a statistic at least this large from fair draws; null with no draws. */
  readonly pValue: number | null;
  /** True when every value is expected at least `MIN_EXPECTED` times. */
  readonly reliable: boolean;
}

/** Tests whether `counts` (one entry per possible value) look like uniform draws. */
export function chiSquareUniform(counts: readonly number[]): ChiSquare {
  if (counts.length < 2) throw new RangeError("A chi-square test needs at least two possible values.");
  for (const count of counts) {
    if (!Number.isInteger(count) || count < 0) throw new RangeError(`A count must be a whole number, got ${count}.`);
  }
  const draws = counts.reduce((total, count) => total + count, 0);
  const df = counts.length - 1;
  if (draws === 0) return { draws, expected: 0, statistic: 0, df, pValue: null, reliable: false };
  const expected = draws / counts.length;
  const statistic = counts.reduce((total, count) => total + (count - expected) ** 2 / expected, 0);
  return { draws, expected, statistic, df, pValue: chiSquareUpperTail(statistic, df), reliable: expected >= MIN_EXPECTED };
}

/** Adds up `counts` in consecutive runs of `size`: [1, 2, 3, 4] in runs of 2 is [3, 7]. */
export function groupCounts(counts: readonly number[], size: number): number[] {
  if (!Number.isInteger(size) || size < 1 || counts.length % size !== 0) {
    throw new RangeError(`Cannot split ${counts.length} values into runs of ${size}.`);
  }
  const grouped: number[] = [];
  for (let start = 0; start < counts.length; start += size) {
    grouped.push(counts.slice(start, start + size).reduce((total, count) => total + count, 0));
  }
  return grouped;
}

/** A uniformity test that runs only when the chi-square approximation can be trusted. */
export interface UniformTest {
  /** Total draws. */
  readonly draws: number;
  /** Possible values: 64 for the numbers, 4 for the coins. */
  readonly values: number;
  /** Values per cell: 1 when each value is its own cell, 8 when 64 values are tested as 8 groups of 8. */
  readonly groupSize: number;
  /** Cells the test runs over: values / groupSize. */
  readonly cells: number;
  /** How many times each single value is expected: draws / values. */
  readonly expectedPerValue: number;
  /** The test over the cells, or null while even the coarsest cells are expected fewer than `MIN_EXPECTED` times. */
  readonly chiSquare: ChiSquare | null;
  /** Draws still needed before any test can run; 0 once one does. */
  readonly drawsNeeded: number;
}

/**
 * Tests whether `counts` look like uniform draws, but only once every cell is expected at least
 * `MIN_EXPECTED` times. With enough draws each value is its own cell. With fewer, and when `groups`
 * is given, consecutive values are pooled into that many equal groups (64 numbers into 8 groups of 8),
 * which needs far fewer draws. With fewer still there is no test, only how many more draws it needs:
 * a p-value from a handful of draws says nothing and can look alarming.
 */
export function uniformTest(counts: readonly number[], groups?: number): UniformTest {
  const values = counts.length;
  if (groups !== undefined && (!Number.isInteger(groups) || groups < 2 || groups >= values || values % groups !== 0)) {
    throw new RangeError(`Cannot pool ${values} values into ${groups} equal groups.`);
  }
  const full = chiSquareUniform(counts);
  const { draws } = full;
  const expectedPerValue = full.expected;
  if (draws >= MIN_EXPECTED * values) {
    return { draws, values, groupSize: 1, cells: values, expectedPerValue, chiSquare: full, drawsNeeded: 0 };
  }
  const cells = groups ?? values;
  const groupSize = values / cells;
  if (groups !== undefined && draws >= MIN_EXPECTED * groups) {
    const pooled = chiSquareUniform(groupCounts(counts, groupSize));
    return { draws, values, groupSize, cells, expectedPerValue, chiSquare: pooled, drawsNeeded: 0 };
  }
  return { draws, values, groupSize, cells, expectedPerValue, chiSquare: null, drawsNeeded: MIN_EXPECTED * cells - draws };
}

/** P(X >= x) for X chi-square distributed with `df` degrees of freedom. */
export function chiSquareUpperTail(x: number, df: number): number {
  if (!(df > 0)) throw new RangeError(`Degrees of freedom must be positive, got ${df}.`);
  if (!(x >= 0)) throw new RangeError(`A chi-square statistic is never negative, got ${x}.`);
  return gammaQ(df / 2, x / 2);
}

const EPSILON = 1e-14;
const TINY = 1e-300;
const MAX_ITERATIONS = 1_000;

/** ln Γ(x) for x > 0 (Lanczos, g = 7, nine terms: about 15 significant digits). */
export function lnGamma(x: number): number {
  if (!(x > 0)) throw new RangeError(`lnGamma takes a positive number, got ${x}.`);
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  const z = x - 1;
  let sum = c[0] as number;
  for (let i = 1; i < c.length; i += 1) sum += (c[i] as number) / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

/** The regularized upper incomplete gamma function Q(a, x) = Γ(a, x) / Γ(a). */
export function gammaQ(a: number, x: number): number {
  if (x === 0) return 1;
  return x < a + 1 ? 1 - gammaSeries(a, x) : gammaContinuedFraction(a, x);
}

/** P(a, x) by its series; converges fast for x < a + 1. */
function gammaSeries(a: number, x: number): number {
  let term = 1 / a;
  let sum = term;
  for (let n = 1; n <= MAX_ITERATIONS; n += 1) {
    term *= x / (a + n);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * EPSILON) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lnGamma(a));
}

/** Q(a, x) by its continued fraction (modified Lentz); converges fast for x >= a + 1. */
function gammaContinuedFraction(a: number, x: number): number {
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= MAX_ITERATIONS; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < EPSILON) break;
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h;
}

// ---------------------------------------------------------------------------
// Intervals
// ---------------------------------------------------------------------------

/** z for a two-sided 95% interval. */
export const Z95 = 1.959963984540054;

export interface Interval {
  readonly low: number;
  readonly high: number;
}

export interface Rate {
  readonly hits: number;
  readonly trials: number;
  /** hits / trials, or null with no trials. */
  readonly rate: number | null;
  /** Wilson 95% interval, or null with no trials. */
  readonly interval: Interval | null;
}

/** A rate with its Wilson score interval, which stays inside 0..1 and behaves with few trials. */
export function rateOf(hits: number, trials: number): Rate {
  if (!Number.isInteger(hits) || !Number.isInteger(trials) || hits < 0 || trials < 0 || hits > trials) {
    throw new RangeError(`A rate needs 0 <= hits <= trials, got ${hits} of ${trials}.`);
  }
  if (trials === 0) return { hits, trials, rate: null, interval: null };
  const p = hits / trials;
  const z2 = Z95 * Z95;
  const scale = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / scale;
  const half = (Z95 * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / scale;
  // At 0 and at 1 the bounds are exactly 0 and 1; computed, they can land a rounding error away.
  const low = hits === 0 ? 0 : Math.max(0, center - half);
  const high = hits === trials ? 1 : Math.min(1, center + half);
  return { hits, trials, rate: p, interval: { low, high } };
}

export interface MeanSummary {
  readonly count: number;
  /** null with no values. */
  readonly mean: number | null;
  /** Sample standard deviation; null with fewer than two values. */
  readonly sd: number | null;
  /** Standard error of the mean; null with fewer than two values. */
  readonly standardError: number | null;
  /** 95% interval for the mean (Student's t); null with fewer than two values. */
  readonly interval: Interval | null;
}

/** Mean, spread and a 95% interval for the mean of `values`. */
export function summarizeMean(values: readonly number[]): MeanSummary {
  const count = values.length;
  if (count === 0) return { count, mean: null, sd: null, standardError: null, interval: null };
  const mean = values.reduce((total, value) => total + value, 0) / count;
  if (count < 2) return { count, mean, sd: null, standardError: null, interval: null };
  const variance = values.reduce((total, value) => total + (value - mean) ** 2, 0) / (count - 1);
  const sd = Math.sqrt(variance);
  const standardError = sd / Math.sqrt(count);
  const half = tCritical95(count - 1) * standardError;
  return { count, mean, sd, standardError, interval: { low: mean - half, high: mean + half } };
}

/** Two-sided 95% critical values of Student's t for 1 to 30 degrees of freedom. */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12,
  2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
] as const;

/**
 * The two-sided 95% critical value of Student's t: from the table up to 30 degrees of freedom, and
 * from the Cornish-Fisher expansion beyond (within 0.001 of the exact value there).
 */
export function tCritical95(df: number): number {
  if (!Number.isInteger(df) || df < 1) throw new RangeError(`Degrees of freedom must be a whole number from 1, got ${df}.`);
  const tabled = T95[df - 1];
  if (tabled !== undefined) return tabled;
  const z = Z95;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
}
