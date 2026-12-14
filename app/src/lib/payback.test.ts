import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { difference, escrowNote, MINUS, paidBackText, pointsNote } from "./payback.ts";

describe("the payout line", () => {
  it("says what came back, the escrow and the difference", () => {
    assert.equal(paidBackText(34, 24), "Paid back 34 (escrow 24, +10)");
    assert.equal(paidBackText(18, 24), `Paid back 18 (escrow 24, ${MINUS}6)`);
    assert.equal(paidBackText(38, 20), "Paid back 38 (escrow 20, +18)");
    assert.equal(paidBackText(24, 24), "Paid back 24 (escrow 24, even)");
  });

  it("writes a loss with a minus sign, not a hyphen", () => {
    assert.equal(difference(-6), "−6");
    assert.equal(difference(0), "even");
    assert.equal(difference(10), "+10");
    assert.equal(escrowNote(0, 20), `escrow 20, ${MINUS}20`);
  });

  it("has a points version for party tables", () => {
    assert.equal(pointsNote(30, 24), "started on 24, +6");
    assert.equal(pointsNote(20, 24), `started on 24, ${MINUS}4`);
  });
});
