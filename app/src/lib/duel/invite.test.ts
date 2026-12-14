import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { duelPath, inviteUrl, parseInvite, parseTableId, recentTableIds, verifyDuelPath } from "./invite.ts";

describe("table ids", () => {
  it("accepts positive whole numbers only", () => {
    assert.equal(parseTableId("1"), 1n);
    assert.equal(parseTableId(" 42 "), 42n);
    for (const raw of ["", "0", "-1", "01", "1.5", "1e3", "0x10", "abc", "1 2"]) {
      assert.equal(parseTableId(raw), null, raw);
    }
  });

  it("builds the seat, invite and verify links", () => {
    assert.equal(duelPath(7n), "/duel/7");
    assert.equal(verifyDuelPath(7n), "/verify/duel/7");
    assert.equal(inviteUrl("https://example.org", 7n), "https://example.org/duel/7");
    assert.equal(inviteUrl("https://example.org/", 7n), "https://example.org/duel/7");
  });
});

describe("parseInvite", () => {
  it("reads every form a player might paste", () => {
    assert.equal(parseInvite("12"), 12n);
    assert.equal(parseInvite("#12"), 12n);
    assert.equal(parseInvite("/duel/12"), 12n);
    assert.equal(parseInvite("/duel/12/"), 12n);
    assert.equal(parseInvite("https://everyone-but-you.example/duel/12"), 12n);
    assert.equal(parseInvite("  https://everyone-but-you.example/duel/12?ref=x#top  "), 12n);
    assert.equal(parseInvite("http://localhost:3931/duel/305"), 305n);
  });

  it("round-trips the link the table page shares", () => {
    assert.equal(parseInvite(inviteUrl("https://example.org", 99n)), 99n);
  });

  it("refuses links that are not a table", () => {
    for (const raw of ["", "#", "/duel/", "/duel/0", "/duel/abc", "/verify/duel/12", "/night", "https://x.org/duel/12/extra", "duel 12"]) {
      assert.equal(parseInvite(raw), null, raw);
    }
  });
});

describe("recent tables", () => {
  it("lists the newest ids first, down to 1", () => {
    assert.deepEqual(recentTableIds(5n, 3), [5n, 4n, 3n]);
    assert.deepEqual(recentTableIds(2n, 12), [2n, 1n]);
    assert.deepEqual(recentTableIds(0n, 12), []);
  });
});
