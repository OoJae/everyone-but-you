import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Hex } from "viem";
import { seatAclVerdict, showedByOf } from "./acl.ts";

const tx = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

describe("who showed whom", () => {
  it("lists, per seat, the seats whose show named it", () => {
    assert.deepEqual(showedByOf([1, null, 1, 0], 4), [[3], [0, 2], [], []]);
    assert.deepEqual(showedByOf([null, null], 2), [[], []]);
  });
});

describe("a seat's own number on the access list", () => {
  it("holds when the player was never on it", () => {
    const verdict = seatAclVerdict({ seat: 0, allowedNow: false, showedBy: [], shownTxs: [], grantTxs: [] });
    assert.equal(verdict.status, "never");
    assert.equal(verdict.ok, true);
  });

  it("holds on the current state alone when the log could not be searched", () => {
    const verdict = seatAclVerdict({ seat: 1, allowedNow: false, showedBy: [], shownTxs: null, grantTxs: null });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.status, "never");
  });

  it("is broken when the player is on the list and nobody showed it", () => {
    const verdict = seatAclVerdict({ seat: 1, allowedNow: true, showedBy: [], shownTxs: [], grantTxs: [tx(7)] });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.status, "unexplained");
    assert.deepEqual(verdict.strayGrants, [tx(7)]);
  });

  it("holds when every grant is a Show's transaction", () => {
    const verdict = seatAclVerdict({ seat: 0, allowedNow: true, showedBy: [1], shownTxs: [tx(5)], grantTxs: [tx(5)] });
    assert.equal(verdict.ok, true);
    assert.equal(verdict.status, "shown");
    assert.match(verdict.sentence, /seat 2/);
  });

  it("matches transaction hashes whatever their case", () => {
    const upper = tx(0xabc).toUpperCase().replace("0X", "0x") as Hex;
    const verdict = seatAclVerdict({ seat: 0, allowedNow: true, showedBy: [1], shownTxs: [upper], grantTxs: [tx(0xabc)] });
    assert.equal(verdict.ok, true);
  });

  it("is broken by a grant outside the Show, even when a Show happened", () => {
    const verdict = seatAclVerdict({ seat: 2, allowedNow: true, showedBy: [0], shownTxs: [tx(5)], grantTxs: [tx(5), tx(9)] });
    assert.equal(verdict.ok, false);
    assert.deepEqual(verdict.strayGrants, [tx(9)]);
  });

  it("cannot tell when a Show explains the list but the events are missing", () => {
    const verdict = seatAclVerdict({ seat: 0, allowedNow: true, showedBy: [1], shownTxs: null, grantTxs: [tx(5)] });
    assert.equal(verdict.ok, null);
    assert.equal(verdict.status, "unknown");
  });

  it("accepts a Show as the reason when the log could not be searched", () => {
    const verdict = seatAclVerdict({ seat: 0, allowedNow: true, showedBy: [1, 2], shownTxs: null, grantTxs: null });
    assert.equal(verdict.ok, true);
    assert.match(verdict.sentence, /seat 2 and seat 3/);
  });

  it("cannot tell when the list and the log disagree", () => {
    assert.equal(seatAclVerdict({ seat: 0, allowedNow: true, showedBy: [1], shownTxs: [tx(1)], grantTxs: [] }).ok, null);
    assert.equal(seatAclVerdict({ seat: 0, allowedNow: false, showedBy: [], shownTxs: [], grantTxs: [tx(1)] }).ok, null);
  });
});
