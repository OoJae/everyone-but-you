import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { glanceWords, listWords, ownAccessLine } from "./cast.ts";

describe("the access line on a seat's own card", () => {
  it("names the other seats and leaves the seat itself off", () => {
    assert.equal(ownAccessLine({ simulated: false, seats: 2, shownToMe: false }), "access list: the other seat, not you");
    assert.equal(ownAccessLine({ simulated: false, seats: 4, shownToMe: false }), "access list: the other 3 seats, not you");
  });

  it("adds the seat once another seat showed it its number", () => {
    assert.equal(ownAccessLine({ simulated: false, seats: 3, shownToMe: true }), "access list: the other 2 seats and you, by a Show");
  });

  it("says when the handle is a practice stand-in", () => {
    assert.equal(ownAccessLine({ simulated: true, seats: 2, shownToMe: false }), "practice stand-in");
  });
});

describe("glance words", () => {
  it("speaks in shown numbers around the line", () => {
    assert.equal(glanceWords(true), "33 or higher");
    assert.equal(glanceWords(false), "32 or lower");
  });
});

describe("lists of seats", () => {
  it("joins names and writes the house in lower case after the first", () => {
    assert.equal(listWords(["You", "The house"]), "You and the house");
    assert.equal(listWords(["The house"]), "The house");
    assert.equal(listWords(["You", "Seat 2", "Seat 3"]), "You, Seat 2 and Seat 3");
    assert.equal(listWords([]), "");
  });
});
