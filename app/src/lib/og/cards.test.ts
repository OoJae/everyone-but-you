import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeFunctionData, type Hex } from "viem";
import { duelAbi } from "../../abi/duel.ts";
import { nightAbi } from "../../abi/night.ts";
import { encodeWords, OPENED_COUNT, OPENED_INDEX } from "../night/opened.ts";
import { ProveInputError } from "../stats/proof.ts";
import {
  duelCardFromProof,
  duelCardText,
  nightCardFromProof,
  nightCardText,
  OPEN_FOOT,
  PROVEN_FOOT,
  type CardTableFacts,
} from "./cards.ts";

const PROOF: Hex = "0xdeadbeef";

/** Night #3 of the README: wore 46, called 44, paid back 38 (raw 45 and 43). */
function nightWords(overrides: Partial<Record<number, bigint>> = {}): bigint[] {
  const words = new Array<bigint>(OPENED_COUNT).fill(0n);
  words[OPENED_INDEX.number] = 45n;
  for (let room = 0; room < 3; room += 1) {
    words[OPENED_INDEX.ghostA(room)] = 10n + BigInt(room);
    words[OPENED_INDEX.ghostB(room)] = 50n - BigInt(room);
    words[OPENED_INDEX.coinA(room)] = 1n;
    words[OPENED_INDEX.stay(room)] = 1n;
    words[OPENED_INDEX.call(room)] = 40n + BigInt(room);
  }
  words[OPENED_INDEX.call(2)] = 43n;
  words[OPENED_INDEX.funded] = 1n;
  words[OPENED_INDEX.owed] = 38n;
  for (const [index, value] of Object.entries(overrides)) words[Number(index)] = value as bigint;
  return words;
}

const proveNight = (id: bigint, words: readonly bigint[]) =>
  encodeFunctionData({ abi: nightAbi, functionName: "proveNight", args: [id, encodeWords(words), PROOF] });

describe("nightCardFromProof", () => {
  it("reads the number, the last room's call and the payout of a full night", () => {
    assert.deepEqual(nightCardFromProof(3n, { dealt: 3, acted: 3 }, proveNight(3n, nightWords())), {
      kind: "proven",
      id: 3n,
      wore: 45,
      called: 43,
      owed: 38,
    });
  });

  it("has no call for a night that ended before the last room", () => {
    const card = nightCardFromProof(4n, { dealt: 2, acted: 1 }, proveNight(4n, nightWords()));
    assert.equal(card.kind === "proven" && card.called, null);
  });

  it("refuses a proof of another night", () => {
    assert.throws(() => nightCardFromProof(5n, { dealt: 3, acted: 3 }, proveNight(3n, nightWords())), ProveInputError);
  });

  it("refuses a number off the scale", () => {
    const input = proveNight(3n, nightWords({ [OPENED_INDEX.number]: 64n }));
    assert.throws(() => nightCardFromProof(3n, { dealt: 3, acted: 3 }, input), RangeError);
  });
});

describe("nightCardText", () => {
  it("words a proven night like the README's table", () => {
    const text = nightCardText({ kind: "proven", id: 3n, wore: 45, called: 43, owed: 38 });
    assert.equal(text.title, "Night #3");
    assert.deepEqual(text.facts, ["wore 46", "called 44", "paid back 38"]);
    assert.equal(text.foot, PROVEN_FOOT);
    assert.equal(text.line, "Night #3 · wore 46 · called 44 · paid back 38 · Proven on Sepolia");
  });

  it("says when there was no call", () => {
    assert.deepEqual(nightCardText({ kind: "proven", id: 4n, wore: 0, called: null, owed: 0 }).facts, ["wore 1", "no call", "paid back 0"]);
  });

  it("invites a replay of any other night", () => {
    const text = nightCardText({ kind: "open", id: 7n });
    assert.equal(text.line, `Night #7 · ${OPEN_FOOT}`);
    assert.deepEqual(text.facts, []);
  });
});

/** Duel #2 of the README: seat 1 wore 34, seat 2 wore 2 (raw 33 and 1), both played every lap. */
const TWO_SEATS: CardTableFacts = { seats: 2, staked: true, actedMasks: [0b11, 0b11, 0b11], glanceLap: [null, null] };

// numbers, stays of laps 1 to 3, calls, owed, funded
const DUEL_WORDS = [33n, 1n, 1n, 0n, 1n, 1n, 0n, 1n, 30n, 2n, 28n, 20n, 1n, 1n];

const proveDuel = (id: bigint, words: readonly bigint[]) =>
  encodeFunctionData({ abi: duelAbi, functionName: "proveDuel", args: [id, encodeWords(words), PROOF] });

describe("duelCardFromProof", () => {
  it("reads every seat's number from a two-seat table's proof", () => {
    assert.deepEqual(duelCardFromProof(2n, TWO_SEATS, proveDuel(2n, DUEL_WORDS)), { kind: "proven", id: 2n, numbers: [33, 1] });
  });

  it("refuses values that do not fit the table's layout", () => {
    assert.throws(() => duelCardFromProof(2n, TWO_SEATS, proveDuel(2n, DUEL_WORDS.slice(0, -1))));
    const partyFacts: CardTableFacts = { ...TWO_SEATS, staked: false };
    assert.throws(() => duelCardFromProof(2n, partyFacts, proveDuel(2n, DUEL_WORDS)));
  });

  it("refuses a proof of another table", () => {
    assert.throws(() => duelCardFromProof(3n, TWO_SEATS, proveDuel(2n, DUEL_WORDS)), ProveInputError);
  });
});

describe("duelCardText", () => {
  it("words a proven two-seat table", () => {
    const text = duelCardText({ kind: "proven", id: 2n, numbers: [33, 1] });
    assert.equal(text.line, "Duel #2 · seat 1 wore 34 · seat 2 wore 2 · each read the other’s, never their own · Proven on Sepolia");
  });

  it("words a party table with every seat", () => {
    const text = duelCardText({ kind: "proven", id: 9n, numbers: [0, 63, 20] });
    assert.deepEqual(text.facts, ["seat 1 wore 1", "seat 2 wore 64", "seat 3 wore 21"]);
    assert.equal(text.note, "each read the others’, never their own");
  });

  it("invites a replay of any other table", () => {
    assert.equal(duelCardText({ kind: "open", id: 7n }).line, `Duel #7 · ${OPEN_FOOT}`);
  });
});
