import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decimal, intervalText, NO_VALUE, percent, plural, pValueText, signed } from "./format.ts";
import { pendingRecords, shortReason, withRecord } from "./records.ts";

describe("pendingRecords and withRecord", () => {
  it("makes one placeholder per night, in id order", () => {
    assert.deepEqual(pendingRecords(0n), []);
    assert.deepEqual(
      pendingRecords(3n).map((record) => [record.kind, record.id]),
      [
        ["pending", 1n],
        ["pending", 2n],
        ["pending", 3n],
      ],
    );
  });

  it("puts a record in its night's place without touching the original", () => {
    const records = pendingRecords(3n);
    const next = withRecord(records, { kind: "unavailable", id: 2n, facts: null, reason: "x" });
    assert.equal(next[1]?.kind, "unavailable");
    assert.equal(records[1]?.kind, "pending");
    assert.deepEqual(withRecord(records, { kind: "pending", id: 9n }), records);
  });
});

describe("shortReason", () => {
  it("keeps the first non-empty line and shortens long ones", () => {
    assert.equal(shortReason(new Error("\nHTTP request failed.\n\nURL: x")), "HTTP request failed.");
    assert.equal(shortReason("plain"), "plain");
    const long = shortReason(new Error("a".repeat(500)), 20);
    assert.equal(long.length, 20);
    assert.ok(long.endsWith("…"));
  });
});

describe("format", () => {
  it("writes rates, chips and intervals", () => {
    assert.equal(percent(0.617), "61.7%");
    assert.equal(percent(null), NO_VALUE);
    assert.equal(decimal(-0.0001), "0.00");
    assert.equal(signed(0.3816), "+0.38");
    assert.equal(signed(-3.814, 3), "-3.814");
    assert.equal(signed(-0.001), "0.00");
    assert.equal(signed(null), NO_VALUE);
    assert.equal(intervalText({ low: 0.451, high: 0.702 }, (value) => percent(value)), "45.1% to 70.2%");
    assert.equal(intervalText(null, (value) => percent(value)), NO_VALUE);
  });

  it("writes p-values and counts", () => {
    assert.equal(pValueText(0.0004), "< 0.001");
    assert.equal(pValueText(0.0042), "0.004");
    assert.equal(pValueText(0.431), "0.43");
    assert.equal(pValueText(null), NO_VALUE);
    assert.equal(plural(1, "night"), "1 night");
    assert.equal(plural(0, "night"), "0 nights");
  });
});
