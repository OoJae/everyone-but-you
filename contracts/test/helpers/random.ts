/**
 * A small seeded random source for the randomized tests, so that a failing case can be replayed exactly.
 *
 * The seed comes from the TEST_SEED environment variable when it is set and from a fixed default otherwise.
 * Every randomized suite names the seed in its title or its failure messages, and `TEST_SEED=<seed> npx hardhat
 * test` replays that run.
 */

/** The seed of this run. */
export const SEED: number = (() => {
  const raw = process.env.TEST_SEED?.trim();
  if (raw === undefined || raw === "") return 0x5eed_0001;
  const seed = Number(raw);
  if (!Number.isSafeInteger(seed)) throw new Error(`TEST_SEED must be an integer, got "${raw}"`);
  return seed >>> 0;
})();

/** A deterministic stream of uniform values (mulberry32). */
export class Random {
  private state: number;

  /** Starts a stream. Streams with different labels are independent for the same seed. */
  constructor(label: string, seed: number = SEED) {
    let state = seed >>> 0;
    for (const char of label) state = Math.imul(state ^ char.charCodeAt(0), 0x9e3779b1) >>> 0;
    this.state = state;
  }

  /** A float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }

  /** An integer from 0 to `range - 1`. */
  int(range: number): number {
    return Math.floor(this.next() * range);
  }

  /** An integer from `low` to `high`, both included. */
  between(low: number, high: number): number {
    return low + this.int(high - low + 1);
  }

  /** True with probability `p`. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** One of the values. */
  pick<T>(values: readonly T[]): T {
    return values[this.int(values.length)];
  }
}
