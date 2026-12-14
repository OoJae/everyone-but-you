import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chiSquareUniform,
  chiSquareUpperTail,
  gammaQ,
  groupCounts,
  lnGamma,
  MIN_EXPECTED,
  rateOf,
  summarizeMean,
  tCritical95,
  uniformTest,
} from "./math.ts";

const close = (actual: number | null, expected: number, tolerance: number, what = "value") => {
  assert.ok(actual !== null, `${what} is null`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: expected ${expected} ± ${tolerance}, got ${actual}`);
};

/** Q(k, x) for a whole number k, in closed form: e^-x * sum of x^i / i! for i < k. */
function gammaQWhole(k: number, x: number): number {
  let term = 1;
  let sum = 1;
  for (let i = 1; i < k; i += 1) {
    term *= x / i;
    sum += term;
  }
  return Math.exp(-x) * sum;
}

describe("lnGamma", () => {
  it("matches known values", () => {
    close(lnGamma(1), 0, 1e-13, "lnGamma(1)");
    close(lnGamma(2), 0, 1e-13, "lnGamma(2)");
    close(lnGamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-13, "lnGamma(0.5)");
    close(lnGamma(10), Math.log(362_880), 1e-12, "lnGamma(10)");
    close(lnGamma(5.5), Math.log((945 / 32) * Math.sqrt(Math.PI)), 1e-12, "lnGamma(5.5)");
    for (const x of [0.3, 3.7, 31.5, 120.25]) close(lnGamma(x + 1) - lnGamma(x), Math.log(x), 1e-10, `recurrence at ${x}`);
  });

  it("refuses zero and negatives", () => {
    assert.throws(() => lnGamma(0), RangeError);
    assert.throws(() => lnGamma(-1), RangeError);
  });
});

describe("chi-square upper tail", () => {
  it("gives the textbook critical values", () => {
    close(chiSquareUpperTail(3.841458820694124, 1), 0.05, 1e-9, "df 1 at 5%");
    close(chiSquareUpperTail(6.6348966010212145, 1), 0.01, 1e-9, "df 1 at 1%");
    close(chiSquareUpperTail(7.814727903251178, 3), 0.05, 1e-9, "df 3 at 5%");
    close(chiSquareUpperTail(82.52872654147629, 63), 0.05, 1e-4, "df 63 at 5%");
  });

  it("is exp(-x/2) for two degrees of freedom", () => {
    for (const x of [0.1, 1, 4, 9.5, 40]) close(chiSquareUpperTail(x, 2), Math.exp(-x / 2), 1e-12, `x ${x}`);
  });

  it("agrees with the closed form for even degrees of freedom, on both sides of the switch", () => {
    for (const df of [4, 10, 64]) {
      for (const x of [0.5, df / 2, df - 1, df, df + 3, 2 * df, 4 * df]) {
        close(chiSquareUpperTail(x, df), gammaQWhole(df / 2, x / 2), 1e-11, `df ${df}, x ${x}`);
      }
    }
  });

  it("is 1 at zero and falls as the statistic grows", () => {
    assert.equal(chiSquareUpperTail(0, 63), 1);
    assert.equal(gammaQ(3, 0), 1);
    let previous = 1;
    for (let x = 1; x <= 200; x += 7) {
      const p = chiSquareUpperTail(x, 63);
      assert.ok(p <= previous && p >= 0, `p must fall: ${x} gave ${p} after ${previous}`);
      previous = p;
    }
  });

  it("refuses impossible input", () => {
    assert.throws(() => chiSquareUpperTail(-1, 3), RangeError);
    assert.throws(() => chiSquareUpperTail(1, 0), RangeError);
  });
});

describe("chiSquareUniform", () => {
  it("is zero with p = 1 for perfectly even counts", () => {
    const test = chiSquareUniform([10, 10, 10, 10]);
    assert.equal(test.draws, 40);
    assert.equal(test.expected, 10);
    assert.equal(test.statistic, 0);
    assert.equal(test.df, 3);
    assert.equal(test.pValue, 1);
    assert.equal(test.reliable, true);
  });

  it("sums (observed - expected)^2 / expected", () => {
    // Expected 5 each: (15^2 + 3 * 5^2) / 5 = 60.
    const test = chiSquareUniform([20, 0, 0, 0]);
    assert.equal(test.statistic, 60);
    assert.ok((test.pValue ?? 1) < 1e-11);
  });

  it("marks small samples as unreliable and gives no p-value with no draws", () => {
    const sparse = chiSquareUniform(new Array<number>(64).fill(0).map((_, i) => (i < 10 ? 1 : 0)));
    assert.equal(sparse.draws, 10);
    assert.equal(sparse.reliable, false);
    assert.ok(sparse.pValue !== null);

    const empty = chiSquareUniform(new Array<number>(64).fill(0));
    assert.equal(empty.draws, 0);
    assert.equal(empty.pValue, null);
    assert.equal(empty.statistic, 0);
    assert.equal(empty.df, 63);
  });

  it("refuses bad counts", () => {
    assert.throws(() => chiSquareUniform([1]), RangeError);
    assert.throws(() => chiSquareUniform([1, -1]), RangeError);
    assert.throws(() => chiSquareUniform([1, 0.5]), RangeError);
  });
});

describe("groupCounts", () => {
  it("adds up consecutive runs", () => {
    assert.deepEqual(groupCounts([1, 2, 3, 4], 2), [3, 7]);
    assert.deepEqual(groupCounts([1, 2, 3], 1), [1, 2, 3]);
    const sixtyFour = Array.from({ length: 64 }, (_, i) => i);
    const eight = groupCounts(sixtyFour, 8);
    assert.equal(eight.length, 8);
    assert.equal(eight[0], 0 + 1 + 2 + 3 + 4 + 5 + 6 + 7);
    assert.equal(eight[7], 56 + 57 + 58 + 59 + 60 + 61 + 62 + 63);
  });

  it("refuses runs that do not divide the values", () => {
    assert.throws(() => groupCounts([1, 2, 3], 2), RangeError);
    assert.throws(() => groupCounts([1, 2], 0), RangeError);
  });
});

describe("uniformTest", () => {
  /** 64 counts holding `draws` draws, spread as evenly as possible from value 0 up. */
  const spread = (draws: number) => Array.from({ length: 64 }, (_, i) => Math.floor(draws / 64) + (i < draws % 64 ? 1 : 0));

  it("gives no p-value for a small sample, only the draws still needed", () => {
    // 21 draws (three nights of seven numbers): 2.6 expected in each group of 8, under the 5 the test needs.
    const small = uniformTest(spread(21), 8);
    assert.equal(small.draws, 21);
    assert.equal(small.chiSquare, null);
    assert.equal(small.drawsNeeded, MIN_EXPECTED * 8 - 21);
    assert.equal(small.groupSize, 8);
    assert.equal(small.cells, 8);
    assert.equal(small.expectedPerValue, 21 / 64);

    const none = uniformTest(new Array<number>(64).fill(0), 8);
    assert.equal(none.chiSquare, null);
    assert.equal(none.drawsNeeded, 40);

    // Without groups the bar is every value: 20 coins for 4 values.
    const coins = uniformTest([4, 4, 5, 5]);
    assert.equal(coins.chiSquare, null);
    assert.equal(coins.drawsNeeded, 2);
  });

  it("tests a medium sample as 8 groups of 8", () => {
    // 40 draws: exactly 5 expected in each group, 0.6 per value.
    const counts = spread(40);
    const medium = uniformTest(counts, 8);
    assert.equal(medium.groupSize, 8);
    assert.equal(medium.cells, 8);
    assert.equal(medium.drawsNeeded, 0);
    assert.ok(medium.chiSquare !== null);
    assert.equal(medium.chiSquare.expected, 5);
    assert.equal(medium.chiSquare.df, 7);
    assert.deepEqual(medium.chiSquare, chiSquareUniform(groupCounts(counts, 8)));

    // 40 draws all in values 0 to 7 is as uneven as 8 groups can be.
    const lopsided = uniformTest([...new Array<number>(8).fill(5), ...new Array<number>(56).fill(0)], 8);
    assert.equal(lopsided.chiSquare?.statistic, 280);
    assert.ok((lopsided.chiSquare?.pValue ?? 1) < 1e-9);
  });

  it("tests a large sample value by value", () => {
    // 320 draws: 5 expected for every one of the 64 values.
    const counts = spread(320);
    const large = uniformTest(counts, 8);
    assert.equal(large.groupSize, 1);
    assert.equal(large.cells, 64);
    assert.equal(large.drawsNeeded, 0);
    assert.equal(large.chiSquare?.df, 63);
    assert.equal(large.chiSquare?.expected, 5);
    assert.equal(large.chiSquare?.pValue, 1);
    assert.deepEqual(large.chiSquare, chiSquareUniform(counts));
    assert.equal(uniformTest(spread(319), 8).groupSize, 8);
  });

  it("refuses groups that do not split the values evenly", () => {
    assert.throws(() => uniformTest(spread(100), 7), RangeError);
    assert.throws(() => uniformTest(spread(100), 1), RangeError);
    assert.throws(() => uniformTest(spread(100), 64), RangeError);
  });
});

describe("rateOf", () => {
  it("gives the Wilson interval", () => {
    const half = rateOf(5, 10);
    assert.equal(half.rate, 0.5);
    close(half.interval?.low ?? null, 0.2366, 1e-4, "5 of 10 low");
    close(half.interval?.high ?? null, 0.7634, 1e-4, "5 of 10 high");

    const none = rateOf(0, 10);
    assert.equal(none.rate, 0);
    assert.equal(none.interval?.low, 0);
    close(none.interval?.high ?? null, 0.2775, 1e-4, "0 of 10 high");

    const all = rateOf(10, 10);
    assert.equal(all.interval?.high, 1);
    close(all.interval?.low ?? null, 0.7225, 1e-4, "10 of 10 low");
  });

  it("has no rate with no trials, and refuses impossible counts", () => {
    assert.deepEqual(rateOf(0, 0), { hits: 0, trials: 0, rate: null, interval: null });
    assert.throws(() => rateOf(3, 2), RangeError);
    assert.throws(() => rateOf(-1, 2), RangeError);
  });
});

describe("summarizeMean", () => {
  it("gives mean, sample sd and a t interval", () => {
    const summary = summarizeMean([1, 2, 3, 4, 5]);
    assert.equal(summary.count, 5);
    assert.equal(summary.mean, 3);
    close(summary.sd, Math.sqrt(2.5), 1e-12, "sd");
    close(summary.standardError, Math.sqrt(0.5), 1e-12, "se");
    close(summary.interval?.low ?? null, 3 - 2.776 * Math.sqrt(0.5), 1e-12, "low");
    close(summary.interval?.high ?? null, 3 + 2.776 * Math.sqrt(0.5), 1e-12, "high");
  });

  it("has no spread with fewer than two values", () => {
    assert.deepEqual(summarizeMean([]), { count: 0, mean: null, sd: null, standardError: null, interval: null });
    assert.deepEqual(summarizeMean([-6]), { count: 1, mean: -6, sd: null, standardError: null, interval: null });
  });
});

describe("tCritical95", () => {
  it("uses the table, then an expansion within 0.001 of the exact values", () => {
    assert.equal(tCritical95(1), 12.706);
    assert.equal(tCritical95(30), 2.042);
    close(tCritical95(31), 2.0395, 1e-3, "df 31");
    close(tCritical95(40), 2.0211, 1e-3, "df 40");
    close(tCritical95(60), 2.0003, 1e-3, "df 60");
    close(tCritical95(120), 1.9799, 1e-3, "df 120");
    close(tCritical95(100_000), 1.96, 1e-3, "df 100000");
  });

  it("refuses zero degrees of freedom", () => {
    assert.throws(() => tCritical95(0), RangeError);
  });
});
