import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNightId, recentNightIds, verifyPath } from "./ids.ts";

describe("parseNightId", () => {
  it("accepts positive whole numbers", () => {
    assert.equal(parseNightId("1"), 1n);
    assert.equal(parseNightId(" 42 "), 42n);
    assert.equal(parseNightId("123456789012345678901234567890"), 123456789012345678901234567890n);
  });

  it("refuses everything else", () => {
    for (const raw of ["", "0", "-1", "01", "1.5", "1e3", "0x10", "abc", "1 2"]) {
      assert.equal(parseNightId(raw), null, raw);
    }
  });
});

describe("recentNightIds", () => {
  it("counts down from the newest", () => {
    assert.deepEqual(recentNightIds(5n, 3), [5n, 4n, 3n]);
    assert.deepEqual(recentNightIds(2n, 10), [2n, 1n]);
    assert.deepEqual(recentNightIds(0n, 10), []);
  });
});

describe("verifyPath", () => {
  it("links to the night's verify page", () => {
    assert.equal(verifyPath(7n), "/verify/7");
  });
});
