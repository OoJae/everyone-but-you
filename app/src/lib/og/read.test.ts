import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockAtOrBefore, settle } from "./read.ts";

describe("blockAtOrBefore", () => {
  const latest = { number: 10_000n, timestamp: 1_200_000n };

  it("steps back one block per 12 seconds elapsed, plus a margin", () => {
    // 120 s ago: at most 10 blocks were made since, so 11 back is before it; 64 more for skew.
    assert.equal(blockAtOrBefore(1_200_000 - 120, latest, 0n), 10_000n - 11n - 64n);
  });

  it("never lands after the moment, even when every slot since made a block", () => {
    for (const seconds of [0, 1, 11, 12, 13, 3_600, 86_400]) {
      const made = BigInt(Math.floor(seconds / 12));
      assert.ok(blockAtOrBefore(1_200_000 - seconds, latest, 0n) <= latest.number - made);
    }
  });

  it("keeps the margin for a timestamp ahead of the latest block", () => {
    assert.equal(blockAtOrBefore(1_200_100, latest, 0n), 10_000n - 64n);
  });

  it("never goes below the contract's creation block", () => {
    assert.equal(blockAtOrBefore(0, latest, 9_000n), 9_000n);
  });

  it("never goes above the latest block", () => {
    assert.equal(blockAtOrBefore(0, latest, 20_000n), 10_000n);
  });
});

describe("settle", () => {
  it("resolves to the task's value", async () => {
    assert.equal(await settle(async () => 1, 1_000, 0), 1);
  });

  it("resolves to the fallback when the task fails", async () => {
    assert.equal(await settle(async () => Promise.reject(new Error("rpc down")), 1_000, 0), 0);
    assert.equal(await settle(() => { throw new Error("sync"); }, 1_000, 0), 0);
  });

  it("resolves to the fallback when the task is too slow", async () => {
    const slow = () => new Promise<number>((resolve) => setTimeout(() => resolve(1), 200));
    assert.equal(await settle(slow, 10, 0), 0);
  });
});
