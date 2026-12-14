import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drawNight, MAX_OWED, replayNight, settleNight, type HiddenNight, type Move } from "@rules";
import {
  choiceFromResult,
  decodeOpened,
  decodeWords,
  encodeWords,
  OPENED_COUNT,
  OPENED_INDEX,
  openedLabel,
  roomResultFromCode,
  tamperedValue,
  tamperWord,
} from "./opened.ts";

/** The 21 words a contract would open for this night, zeros where nothing was dealt or played. */
function wordsFor(hidden: HiddenNight, moves: readonly Move[], owed: number, funded: boolean): bigint[] {
  const words = new Array<bigint>(OPENED_COUNT).fill(0n);
  words[OPENED_INDEX.number] = BigInt(hidden.number);
  hidden.deals.forEach((deal, room) => {
    words[OPENED_INDEX.ghostA(room)] = BigInt(deal.ghostA);
    words[OPENED_INDEX.ghostB(room)] = BigInt(deal.ghostB);
    words[OPENED_INDEX.coinA(room)] = BigInt(deal.coinA);
    words[OPENED_INDEX.coinB(room)] = BigInt(deal.coinB);
  });
  moves.forEach((move, room) => {
    words[OPENED_INDEX.stay(room)] = move.choice === "stay" ? 1n : 0n;
    words[OPENED_INDEX.call(room)] = BigInt(move.call);
  });
  words[OPENED_INDEX.funded] = funded ? 1n : 0n;
  words[OPENED_INDEX.owed] = BigInt(owed);
  return words;
}

/** A deterministic source of uniform integers. */
function seeded(seed: number): (range: number) => number {
  let state = seed >>> 0;
  return (range) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % range;
  };
}

describe("canonical order", () => {
  it("places every value where ARCHITECTURE.md says", () => {
    assert.equal(OPENED_INDEX.number, 0);
    assert.deepEqual([0, 1, 2].flatMap((r) => [OPENED_INDEX.ghostA(r), OPENED_INDEX.ghostB(r)]), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual([0, 1, 2].flatMap((r) => [OPENED_INDEX.coinA(r), OPENED_INDEX.coinB(r)]), [7, 8, 9, 10, 11, 12]);
    assert.deepEqual([0, 1, 2].map(OPENED_INDEX.stay), [13, 14, 15]);
    assert.deepEqual([0, 1, 2].map(OPENED_INDEX.call), [16, 17, 18]);
    assert.equal(OPENED_INDEX.funded, 19);
    assert.equal(OPENED_INDEX.owed, 20);
  });

  it("labels each position", () => {
    assert.equal(openedLabel(0), "number");
    assert.equal(openedLabel(3), "ghostA, room 1");
    assert.equal(openedLabel(12), "coinB, room 2");
    assert.equal(openedLabel(14), "stay, room 1");
    assert.equal(openedLabel(18), "call, room 2");
    assert.equal(openedLabel(19), "funded");
    assert.equal(openedLabel(20), "owed");
    assert.throws(() => openedLabel(21), RangeError);
  });
});

describe("words", () => {
  it("round-trips through the ABI encoding", () => {
    const words = Array.from({ length: OPENED_COUNT }, (_, i) => BigInt(i * 3));
    const encoded = encodeWords(words);
    assert.equal(encoded.length, 2 + OPENED_COUNT * 64);
    assert.deepEqual(decodeWords(encoded), words);
  });

  it("refuses a payload of the wrong length", () => {
    assert.throws(() => decodeWords(`0x${"00".repeat(32 * 20)}`), /Expected 21 opened values/);
  });

  it("changes exactly one value when tampering", () => {
    const words = Array.from({ length: OPENED_COUNT }, () => 7n);
    const tampered = decodeWords(tamperWord(encodeWords(words), OPENED_INDEX.number, 8n));
    assert.equal(tampered[0], 8n);
    assert.deepEqual(tampered.slice(1), words.slice(1));
    assert.throws(() => tamperWord(encodeWords(words), 21, 0n), RangeError);
  });
});

describe("decodeOpened", () => {
  it("gives back the night the engine settles, for many random full nights", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const draw = seeded(seed);
      const hidden = drawNight(draw);
      const moves: Move[] = [0, 1, 2].map(() => ({ choice: draw(2) === 0 ? "stay" : "pass", call: draw(64) }));
      const settled = settleNight(hidden, moves);
      const decoded = decodeOpened(wordsFor(hidden, moves, settled.owed, true), { dealt: 3, acted: 3 });

      assert.deepEqual(decoded.revealed, { number: hidden.number, deals: hidden.deals, moves });
      assert.equal(decoded.owed, settled.owed);
      assert.equal(decoded.funded, true);
      assert.equal(replayNight(decoded.revealed).owed, settled.owed);
    }
  });

  it("keeps only the dealt rooms and the moves made in an expired night", () => {
    const hidden = drawNight(seeded(42));
    const partial: HiddenNight = { number: hidden.number, deals: hidden.deals.slice(0, 2) };
    const moves: Move[] = [{ choice: "stay", call: 5 }];
    const settled = settleNight(partial, moves);
    // The contract leaves encryptions of zero for what never happened; here they are noise to ignore.
    const words = wordsFor(hidden, [...moves, { choice: "stay", call: 9 }, { choice: "stay", call: 9 }], settled.owed, true);

    const decoded = decodeOpened(words, { dealt: 2, acted: 1 });
    assert.equal(decoded.revealed.deals.length, 2);
    assert.deepEqual(decoded.revealed.moves, moves);
    assert.equal(replayNight(decoded.revealed).owed, settled.owed);
    assert.equal(replayNight(decoded.revealed).expired, true);
  });

  it("refuses counts that cannot happen", () => {
    const words = new Array<bigint>(OPENED_COUNT).fill(0n);
    assert.throws(() => decodeOpened(words, { dealt: 4, acted: 0 }), RangeError);
    assert.throws(() => decodeOpened(words, { dealt: 1, acted: 2 }), RangeError);
    assert.throws(() => decodeOpened(words.slice(1), { dealt: 1, acted: 0 }), /Expected 21/);
  });

  it("refuses a flag that is not 0 or 1 and a value wider than 8 bits", () => {
    const words = new Array<bigint>(OPENED_COUNT).fill(0n);
    words[OPENED_INDEX.funded] = 2n;
    assert.throws(() => decodeOpened(words, { dealt: 1, acted: 0 }), /funded/);
    words[OPENED_INDEX.funded] = 1n;
    words[OPENED_INDEX.number] = 256n;
    assert.throws(() => decodeOpened(words, { dealt: 1, acted: 0 }), /8 bits/);
  });

  it("leaves rule ranges to the engine, which rejects them", () => {
    const words = new Array<bigint>(OPENED_COUNT).fill(0n);
    words[OPENED_INDEX.coinA(0)] = 9n;
    const decoded = decodeOpened(words, { dealt: 1, acted: 0 });
    assert.throws(() => replayNight(decoded.revealed), RangeError);
  });
});

describe("room results", () => {
  it("maps the four result codes", () => {
    assert.deepEqual([0, 1, 2, 3].map(roomResultFromCode), ["passed", "lost", "tied", "won"]);
    assert.equal(roomResultFromCode(3n), "won");
    assert.throws(() => roomResultFromCode(4), RangeError);
  });

  it("reads the choice off the result", () => {
    assert.equal(choiceFromResult("passed"), "pass");
    for (const result of ["lost", "tied", "won"] as const) assert.equal(choiceFromResult(result), "stay");
  });
});

describe("tamperedValue", () => {
  it("always changes the value", () => {
    for (let index = 0; index < OPENED_COUNT; index += 1) {
      for (const word of [0n, 1n, 3n, 63n]) {
        assert.notEqual(tamperedValue(index, word), word, `${openedLabel(index)} = ${word}`);
      }
    }
  });

  it("stays inside what the rules accept, so only the signatures can catch it", () => {
    assert.equal(tamperedValue(OPENED_INDEX.number, 63n), 0n);
    assert.equal(tamperedValue(OPENED_INDEX.ghostB(2), 10n), 11n);
    assert.equal(tamperedValue(OPENED_INDEX.coinA(1), 3n), 0n);
    assert.equal(tamperedValue(OPENED_INDEX.stay(0), 1n), 0n);
    assert.equal(tamperedValue(OPENED_INDEX.funded, 0n), 1n);
    assert.equal(tamperedValue(OPENED_INDEX.call(2), 5n), 6n);
    assert.equal(tamperedValue(OPENED_INDEX.owed, BigInt(MAX_OWED)), BigInt(MAX_OWED - 1));
    assert.equal(tamperedValue(OPENED_INDEX.owed, 23n), 24n);
  });

  it("refuses a position that does not exist", () => {
    assert.throws(() => tamperedValue(OPENED_COUNT, 0n), RangeError);
  });
});
