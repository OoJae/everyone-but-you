import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LINK_LENGTH, POST_LIMIT, postLength, shareMessage, sharePath, xIntentUrl, type SharedGame } from "./share.ts";

const ORIGIN = "https://example.org";

// Numbers are raw: raw 45 is shown as 46.
const chainNight: SharedGame = { kind: "night", nightId: 3n, wore: 45, called: 43 };
const practiceNight: SharedGame = { kind: "night", nightId: null, wore: 45, called: 43 };
const chainDuel: SharedGame = { kind: "duel", tableId: 2n, mine: 1, others: [33] };
const practiceDuel: SharedGame = { kind: "duel", tableId: null, mine: 1, others: [33] };

describe("shareMessage", () => {
  it("words a chain night and links its verify page", () => {
    assert.deepEqual(shareMessage(chainNight, ORIGIN), {
      text: "I wore 46 and called 44. Everyone could read my number but me.",
      url: "https://example.org/verify/3",
    });
  });

  it("marks a practice night and links the Night", () => {
    assert.deepEqual(shareMessage(practiceNight, ORIGIN), {
      text: "Practice night: I wore 46 and called 44. Everyone could read my number but me.",
      url: "https://example.org/night",
    });
  });

  it("leaves the call out of a night that ended before it", () => {
    const { text } = shareMessage({ kind: "night", nightId: 9n, wore: 0, called: null }, ORIGIN);
    assert.equal(text, "I wore 1. Everyone could read my number but me.");
  });

  it("words a two-seat chain duel and links its verify page", () => {
    assert.deepEqual(shareMessage(chainDuel, ORIGIN), {
      text: "I read their 34. They read my 2. Neither of us could read our own.",
      url: "https://example.org/verify/duel/2",
    });
  });

  it("marks a practice duel and links the practice table", () => {
    assert.deepEqual(shareMessage(practiceDuel, ORIGIN), {
      text: "Practice duel: I read their 34. They read my 2. Neither of us could read our own.",
      url: "https://example.org/duel/practice",
    });
  });

  it("lists every other seat at a party table", () => {
    const three = shareMessage({ kind: "duel", tableId: 5n, mine: 9, others: [33, 16] }, ORIGIN);
    assert.equal(three.text, "I read their 34 and 17. They read my 10. None of us could read our own.");
    const four = shareMessage({ kind: "duel", tableId: 5n, mine: 9, others: [33, 16, 63] }, ORIGIN);
    assert.equal(four.text, "I read their 34, 17 and 64. They read my 10. None of us could read our own.");
  });

  it("still says something for a table with no other seat", () => {
    const { text } = shareMessage({ kind: "duel", tableId: 5n, mine: 9, others: [] }, ORIGIN);
    assert.equal(text, "Everyone at the table could read my 10 but me.");
  });

  it("ignores trailing slashes on the origin", () => {
    assert.equal(shareMessage(chainNight, "https://example.org//").url, "https://example.org/verify/3");
  });
});

describe("sharePath", () => {
  it("points chain games at their verify pages and practice games at the practice pages", () => {
    assert.equal(sharePath(chainNight), "/verify/3");
    assert.equal(sharePath(practiceNight), "/night");
    assert.equal(sharePath(chainDuel), "/verify/duel/2");
    assert.equal(sharePath(practiceDuel), "/duel/practice");
  });
});

describe("xIntentUrl", () => {
  it("fills in X's compose window with the text and the link, encoded", () => {
    const message = shareMessage(chainDuel, ORIGIN);
    const url = new URL(xIntentUrl(message));
    assert.equal(url.origin + url.pathname, "https://x.com/intent/post");
    assert.equal(url.searchParams.get("text"), message.text);
    assert.equal(url.searchParams.get("url"), message.url);
    assert.ok(!xIntentUrl(message).includes(" "), "spaces are encoded");
  });
});

describe("postLength", () => {
  it("counts the link as 23 characters whatever its length", () => {
    const short = shareMessage(chainNight, "https://a.io");
    const long = shareMessage(chainNight, `https://${"x".repeat(200)}.example.org`);
    assert.equal(postLength(short), short.text.length + 1 + LINK_LENGTH);
    assert.equal(postLength(long), postLength(short));
  });

  it("keeps every kind of game under X's limit, at its longest", () => {
    const longest: SharedGame[] = [
      { kind: "night", nightId: null, wore: 63, called: 63 },
      { kind: "night", nightId: 10n ** 30n, wore: 63, called: 63 },
      { kind: "duel", tableId: null, mine: 63, others: [63, 63, 63] },
      { kind: "duel", tableId: 10n ** 30n, mine: 63, others: [63, 63, 63] },
    ];
    for (const game of longest) {
      const message = shareMessage(game, ORIGIN);
      assert.ok(postLength(message) <= POST_LIMIT, `${message.text} is ${postLength(message)} characters`);
    }
  });
});
