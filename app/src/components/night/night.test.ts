/**
 * Tests for what the table shows: the practice driver, the night's derived state (belief, odds, call
 * values, chip tally) and the words of the reads. The rules engine is the reference throughout: whatever
 * the screens compute must agree with `settleNight`, `observe` and `belief`.
 *
 * Run with the app's tests: `npm test` from app/.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ANTE,
  CALL_EXACT,
  CALL_FEE,
  ESCROW,
  GHOST_COUNT,
  NERVE,
  NUMBER_COUNT,
  ROOM_COUNT,
  STAY,
  observe,
  replayNight,
  settleNight,
  type Choice,
  type HiddenNight,
  type Move,
} from "@rules";
import { cryptoDraw, NO_PACING, PRACTICE_PACING, PracticeDriver, type Draw } from "../../lib/night/practice.ts";
import type { NightStage, RoomView } from "../../lib/night/types.ts";
import {
  beliefOf,
  callValues,
  observationsOf,
  peakOf,
  stayOdds,
  summarizeBelief,
  tallyOf,
  type PlayedRoom,
} from "../../lib/night/useNight.ts";
import { ROOMS, percent, shortHandle, shown, signed } from "./cast.ts";
import { coachScroll, placeCoach } from "./coachPlace.ts";
import { readGhost, readResult } from "./reads.ts";

/** A draw that replays the values of a night in the order `drawNight` asks for them. */
function scripted(hidden: HiddenNight): Draw {
  const values = [hidden.number];
  for (const deal of hidden.deals) values.push(deal.ghostA, deal.ghostB, deal.coinA, deal.coinB);
  let next = 0;
  return (range) => {
    const value = values[next++];
    if (value === undefined || value >= range) throw new Error(`scripted draw ran out or overflowed at ${next}`);
    return value;
  };
}

/** A small seeded generator, so the random nights below are the same on every run. */
function seeded(seed: number): Draw {
  let state = seed >>> 0;
  return (range) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * range);
  };
}

// Number 50 (shown 51). Room 0: A bolts (sees 50 >= 20, coin 2), B holds (steady). Stay against B's 30: won +4.
// Room 1: both low and steady, nobody bolts; pass: -2. Room 2: A 63 holds (steady), B bolts (sees 63, coin 3);
// stay against 63: lost -12. Call 52 is 2 away: near, 0.
const NIGHT: HiddenNight = {
  number: 50,
  deals: [
    { ghostA: 10, ghostB: 30, coinA: 2, coinB: 0 },
    { ghostA: 5, ghostB: 6, coinA: 0, coinB: 0 },
    { ghostA: 63, ghostB: 1, coinA: 0, coinB: 3 },
  ],
};
const MOVES: Move[] = [
  { choice: "stay", call: 40 },
  { choice: "pass", call: 41 },
  { choice: "stay", call: 52 },
];

/** Plays `moves` on a practice driver and returns everything the screens would have been given. */
async function play(driver: PracticeDriver, moves: readonly Move[]) {
  const rooms: PlayedRoom[] = [];
  const first = await driver.enter();
  rooms.push({ view: first });
  const acts = [];
  for (const move of moves) {
    const done = await driver.act(move.choice, move.call);
    acts.push(done);
    const played = rooms[done.room];
    assert.ok(played !== undefined);
    rooms[done.room] = { ...played, choice: done.choice, call: move.call, result: done.result };
    if (done.next !== null) rooms.push({ view: done.next });
  }
  const flip = await driver.flip();
  return { rooms, acts, flip };
}

describe("PracticeDriver", () => {
  it("plays a scripted night exactly as the rules engine settles it", async () => {
    const driver = new PracticeDriver({ draw: scripted(NIGHT), pacing: NO_PACING });
    const { rooms, acts, flip } = await play(driver, MOVES);

    assert.deepEqual(rooms[0]?.view, { room: 0, ghostA: 10, ghostB: 30, boltA: true, boltB: false });
    assert.deepEqual(
      acts.map((act) => act.result),
      ["won", "passed", "lost"],
    );
    assert.equal(acts[2]?.next, null);

    const settled = settleNight(NIGHT, MOVES);
    assert.equal(flip.owed, settled.owed);
    assert.equal(flip.owed, ESCROW + 4 - 2 - 12 + 0);
    assert.equal(flip.funded, true);
    assert.equal(flip.chain, null);
    assert.deepEqual(flip.revealed, { number: 50, deals: NIGHT.deals, moves: MOVES });
    assert.equal(replayNight(flip.revealed).owed, flip.owed);
  });

  it("hands over only what the player may decrypt, room by room", async () => {
    const driver = new PracticeDriver({ draw: scripted(NIGHT), pacing: NO_PACING });
    const view = await driver.enter();
    const seen = observe(NIGHT, [])[0];
    assert.ok(seen !== undefined);
    assert.deepEqual(view, { room: 0, ghostA: seen.ghostA, ghostB: seen.ghostB, boltA: seen.boltA, boltB: seen.boltB });
    // A RoomView carries no number and no coins: the keys are the whole of it.
    assert.deepEqual(Object.keys(view).sort(), ["boltA", "boltB", "ghostA", "ghostB", "room"]);
  });

  it("refuses steps out of order and values out of range", async () => {
    const driver = new PracticeDriver({ draw: scripted(NIGHT), pacing: NO_PACING });
    await assert.rejects(driver.act("stay", 0), /Enter the night/);
    await assert.rejects(driver.flip(), /Enter the night/);
    await driver.enter();
    await assert.rejects(driver.enter(), /already begun/);
    await assert.rejects(driver.flip(), /Play every room/);
    await assert.rejects(driver.act("stay", NUMBER_COUNT), RangeError);
    await assert.rejects(driver.act("stay", -1), RangeError);
    await assert.rejects(driver.act("fold" as Choice, 3), RangeError);
    for (const move of MOVES) await driver.act(move.choice, move.call);
    await assert.rejects(driver.act("pass", 0), /Every room has been played/);
  });

  it("keeps stand-in handles shaped like Sepolia's, one set per room dealt", async () => {
    const driver = new PracticeDriver({ draw: scripted(NIGHT), pacing: NO_PACING });
    assert.equal(driver.handles(), null);
    await driver.enter();
    let book = driver.handles();
    assert.ok(book !== null);
    assert.equal(book.simulated, true);
    assert.equal(book.rooms.length, 1);
    assert.equal(book.rooms[0]?.result, null);
    assert.match(book.number ?? "", /^0x[0-9a-f]{64}$/);
    // Type byte: euint8 (2) for numbers, ebool (0) for bolt flags; Sepolia's chain id before it.
    assert.equal(book.rooms[0]?.ghostA.slice(-4), "0200");
    assert.equal(book.rooms[0]?.boltA.slice(-4), "0000");
    assert.equal(book.number?.slice(-20, -4), (11155111).toString(16).padStart(16, "0"));

    await driver.act("stay", 1);
    book = driver.handles();
    assert.equal(book?.rooms.length, 2);
    assert.match(book?.rooms[0]?.result ?? "", /^0x[0-9a-f]{64}$/);
    // The book handed out is a copy: changing it changes nothing inside the driver.
    const before = driver.handles()?.rooms[1]?.ghostA;
    const handedOut = book?.rooms[1] as { ghostA: string } | undefined;
    assert.ok(handedOut !== undefined);
    handedOut.ghostA = "0x00";
    assert.equal(driver.handles()?.rooms[1]?.ghostA, before);
  });

  it("goes through the same stages as a chain night, in order", async () => {
    const stages: NightStage["kind"][] = [];
    const driver = new PracticeDriver({ draw: scripted(NIGHT), sleep: async () => {} });
    await driver.enter((stage) => stages.push(stage.kind));
    assert.deepEqual(stages, PRACTICE_PACING.enter.map((pause) => pause.stage.kind));
    stages.length = 0;
    await driver.act("stay", 0, (stage) => stages.push(stage.kind));
    assert.deepEqual(stages, ["sealing", "sending", "dealing", "decrypting"]);
  });
});

describe("cryptoDraw", () => {
  it("draws whole numbers in range", () => {
    for (const range of [1, 4, 64, 1000]) {
      for (let i = 0; i < 200; i++) {
        const value = cryptoDraw(range);
        assert.ok(Number.isInteger(value) && value >= 0 && value < range, `${value} out of 0..${range - 1}`);
      }
    }
  });

  it("covers every value of a small range", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 400; i++) seen.add(cryptoDraw(4));
    assert.equal(seen.size, 4);
  });

  it("refuses a range that is not a whole number from 1 to 2^32", () => {
    for (const range of [0, -1, 1.5, 2 ** 32 + 1, Number.NaN]) assert.throws(() => cryptoDraw(range), RangeError);
  });
});

describe("the night as the screens derive it", () => {
  it("never rules out the true number, and the tally always matches the engine", async () => {
    const choices: Choice[] = ["stay", "pass"];
    for (let seed = 1; seed <= 300; seed++) {
      const pick = seeded(seed * 7919);
      const moves: Move[] = Array.from({ length: ROOM_COUNT }, () => ({
        choice: choices[pick(2)] ?? "stay",
        call: pick(NUMBER_COUNT),
      }));
      const driver = new PracticeDriver({ draw: seeded(seed), pacing: NO_PACING });
      const { rooms, flip } = await play(driver, moves);
      const truth = flip.revealed.number;

      // After every observation the true number keeps some weight.
      for (let upTo = 1; upTo <= rooms.length; upTo++) {
        const read = beliefOf(observationsOf(rooms.slice(0, upTo)));
        assert.ok((read.weights[truth] ?? 0) > 0, `seed ${seed}: room ${upTo} ruled out the truth`);
        const total = read.probabilities.reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(total - 1) < 1e-9, `seed ${seed}: probabilities sum to ${total}`);
      }

      // The running tally is the engine's room deltas; the flip adds only the call.
      const settled = settleNight(flip.revealed, flip.revealed.moves);
      const tally = tallyOf(rooms);
      assert.deepEqual(tally.deltas, settled.rooms.map((room) => room.delta), `seed ${seed}`);
      assert.equal(tally.escrow + tally.net + settled.call.delta, flip.owed, `seed ${seed}`);
    }
  });

  it("a resumed night reads from the room it resumed at, with that room's nerves", () => {
    // Room 1 alone, where ghost A's nerve is 28: A bolted while B's number is low, so the player is above 28.
    const view: RoomView = { room: 1, ghostA: 0, ghostB: 2, boltA: true, boltB: false };
    const read = beliefOf(observationsOf([{ view }]), 1);
    for (let n = 0; n < NUMBER_COUNT; n++) {
      if (shown(n) <= ROOMS[1]!.ghosts.A.nerve) assert.equal(read.weights[n], 0, `${shown(n)} should be ruled out`);
      else assert.ok((read.weights[n] ?? 0) > 0);
    }
  });
});

describe("stayOdds", () => {
  it("weighs a room against the ghosts that held and pays the room table", () => {
    const uniform = Array.from({ length: NUMBER_COUNT }, () => 1 / NUMBER_COUNT);
    const view: RoomView = { room: 2, ghostA: 31, ghostB: 50, boltA: false, boltB: true };
    const odds = stayOdds(uniform, view, 3);
    assert.equal(odds.holders, 1);
    assert.equal(odds.best, 31);
    assert.ok(Math.abs(odds.won - 32 / 64) < 1e-12);
    assert.ok(Math.abs(odds.tied - 1 / 64) < 1e-12);
    assert.ok(Math.abs(odds.lost - 31 / 64) < 1e-12);
    assert.equal(odds.winGain, GHOST_COUNT * ANTE[2] + 1 * STAY[2] + 3);
    assert.equal(odds.loseCost, ANTE[2] + STAY[2]);
    assert.equal(odds.passCost, ANTE[2]);
  });

  it("wins for certain when both ghosts fled", () => {
    const uniform = Array.from({ length: NUMBER_COUNT }, () => 1 / NUMBER_COUNT);
    const odds = stayOdds(uniform, { room: 0, ghostA: 60, ghostB: 61, boltA: true, boltB: true }, 0);
    assert.equal(odds.best, null);
    assert.ok(Math.abs(odds.won - 1) < 1e-12);
    assert.equal(odds.winGain, GHOST_COUNT * ANTE[0]);
  });
});

describe("callValues", () => {
  it("calls the number when it is certain, worth the exact prize less the fee", () => {
    const certain = Array.from({ length: NUMBER_COUNT }, (_, n) => (n === 37 ? 1 : 0));
    const calls = callValues(certain);
    assert.equal(calls.best, 37);
    assert.equal(calls.values[37], CALL_EXACT - CALL_FEE);
  });
});

describe("summarizeBelief", () => {
  const flat = Array.from({ length: NUMBER_COUNT }, () => 1 / NUMBER_COUNT);

  it("says when nothing is known", () => {
    const summary = summarizeBelief(flat);
    assert.equal(summary.possible, NUMBER_COUNT);
    assert.equal(summary.words, `anything from 1 to ${NUMBER_COUNT}`);
  });

  it("names a range in shown numbers", () => {
    const band = flat.map((_, n) => (n >= 37 && n <= 51 ? 1 / 15 : 0));
    const summary = summarizeBelief(band);
    assert.equal(summary.possible, 15);
    assert.match(summary.words, /^probably \d+ to \d+$/);
    assert.ok(summary.low >= 37 && summary.high <= 51);
  });

  it("is certain of a single number, and says so when nothing fits", () => {
    assert.equal(summarizeBelief(flat.map((_, n) => (n === 9 ? 1 : 0))).words, "certainly 10");
    assert.equal(summarizeBelief(flat.map(() => 0)).words, "no number fits what you saw");
  });
});

describe("peakOf", () => {
  const weigh = (weight: (n: number) => number) => {
    const raw = Array.from({ length: NUMBER_COUNT }, (_, n) => weight(n));
    const total = raw.reduce((a, b) => a + b, 0);
    return summarizeBelief(raw.map((w) => w / total));
  };

  it("names a single most likely number when one stands out", () => {
    const peak = peakOf(weigh((n) => (n === 40 ? 9 : n >= 30 && n <= 50 ? 1 : 0)));
    assert.deepEqual(peak, { kind: "one", number: 40 });
  });

  it("names a tie for the top as a run, never the lowest of the run", () => {
    // Raw 24 to 31 (shown 25 to 32) share the top; the rest of the read is thinner.
    const summary = weigh((n) => (n >= 24 && n <= 31 ? 4 : n < 56 ? 1 : 0));
    assert.equal(summary.modeCount, 8);
    assert.deepEqual(peakOf(summary), { kind: "run", low: 24, high: 31 });
  });

  it("counts a tie that is not one run", () => {
    const summary = weigh((n) => (n === 3 || n === 9 || n === 20 ? 5 : n < 40 ? 1 : 0));
    assert.deepEqual(peakOf(summary), { kind: "spread", count: 3 });
  });

  it("names nothing on a flat read", () => {
    assert.deepEqual(peakOf(weigh(() => 1)), { kind: "flat" });
    assert.deepEqual(peakOf(weigh((n) => (n < 14 ? 1 : 0))), { kind: "flat" });
    assert.deepEqual(peakOf(weigh(() => 0)), { kind: "flat" });
  });
});

describe("reads", () => {
  it("tells the player when a bolt was about them, and when it was not", () => {
    // Room 0: B's 5 is below A's nerve, so A's bolt was the player's number.
    const telling = readGhost({ room: 0, ghostA: 10, ghostB: 5, boltA: true, boltB: false }, "A");
    assert.equal(telling.telling, true);
    assert.match(telling.text, new RegExp(`above ${NERVE[0]!.A}\\b`));
    // B's 50 beats A's nerve already: A's bolt says nothing.
    const silent = readGhost({ room: 0, ghostA: 10, ghostB: 50, boltA: true, boltB: false }, "A");
    assert.equal(silent.telling, false);
    assert.match(silent.text, /nothing about you/);
  });

  it("agrees with the belief: a read that rules numbers out matches the engine's zero weights", () => {
    const view: RoomView = { room: 0, ghostA: 10, ghostB: 5, boltA: true, boltB: false };
    const read = beliefOf(observationsOf([{ view }]));
    for (let n = 0; n < NUMBER_COUNT; n++) {
      assert.equal((read.weights[n] ?? 0) > 0, shown(n) > NERVE[0]!.A, `shown ${shown(n)}`);
    }
  });

  it("words each room result with the number that bounds it", () => {
    const view: RoomView = { room: 1, ghostA: 30, ghostB: 40, boltA: false, boltB: true };
    assert.match(readResult(view, "won"), /above 31/);
    assert.match(readResult(view, "lost"), /below 31/);
    assert.match(readResult(view, "tied"), /exactly 31/);
    assert.match(readResult(view, "passed"), /nothing new/);
  });
});

describe("cast", () => {
  it("seats two ghosts per room with the engine's nerves and stakes", () => {
    assert.equal(ROOMS.length, ROOM_COUNT);
    ROOMS.forEach((room, index) => {
      assert.equal(room.ante, ANTE[index]);
      assert.equal(room.stay, STAY[index]);
      assert.ok(room.ghosts.A.nerve < room.ghosts.B.nerve, "the jumpy ghost sits in seat A");
    });
    assert.equal(new Set(ROOMS.flatMap((room) => [room.ghosts.A.id, room.ghosts.B.id])).size, ROOM_COUNT * 2);
  });

  it("formats chips, chances and handles for the table", () => {
    assert.equal(signed(4), "+4");
    assert.equal(signed(-3), "−3");
    assert.equal(signed(0), "±0");
    assert.equal(percent(0.004), "<1%");
    assert.equal(percent(0.996), ">99%");
    assert.equal(percent(0.5), "50%");
    assert.equal(shortHandle(null), "0x…");
    assert.equal(shortHandle(`0x${"ab".repeat(32)}`, 6, 4), "0xabab…abab");
  });
});

describe("placeCoach", () => {
  const room = { width: 1440, height: 900, top: 60 };
  const card = { width: 380, height: 240 };

  it("sets the card on the first side where it fits whole, beside the target and never over it", () => {
    const note = { top: 555, left: 415, width: 215, height: 160 };
    const place = placeCoach(note, card, room, ["above", "right"]);
    assert.equal(place.side, "above");
    assert.ok(place.top + card.height <= note.top, "the card ends above the note");
    assert.ok(place.top >= room.top, "the card stays under the header");

    const panel = { top: 575, left: 976, width: 340, height: 110 };
    const left = placeCoach(panel, card, room, ["left", "above"]);
    assert.equal(left.side, "left");
    assert.ok(left.left + card.width <= panel.left);
  });

  it("skips a side without room, and on a phone stacks the card above or below", () => {
    const phone = { width: 390, height: 844, top: 55 };
    const wide = { width: 358, height: 260 };
    const note = { top: 380, left: 135, width: 120, height: 130 };
    const place = placeCoach(note, wide, phone, ["right", "left", "above", "below"]);
    assert.equal(place.side, "above");
    assert.ok(place.left >= 0 && place.left + wide.width <= phone.width);
  });

  it("scrolls just enough to make room beside the target, or not at all", () => {
    const phone = { width: 390, height: 844, top: 55 };
    const wide = { width: 358, height: 260 };
    // The note half under the header: scroll up until the card fits above it.
    const tucked = { top: 20, left: 135, width: 120, height: 130 };
    const delta = coachScroll(tucked, wide, phone, ["above", "below"]);
    assert.ok(delta !== null && delta < 0);
    const after = { ...tucked, top: tucked.top - (delta ?? 0) };
    assert.equal(placeCoach(after, wide, phone, ["above", "below"]).side, "above");
    // Already fits: no scroll.
    assert.equal(coachScroll({ ...tucked, top: 400 }, wide, phone, ["above"]), 0);
    // Too tall for any side: null, and the caller falls back to bringing it into view.
    assert.equal(coachScroll({ top: 100, left: 16, width: 358, height: 700 }, wide, phone, ["above", "below"]), null);
  });

  it("keeps the card on screen when no side has room for it", () => {
    const phone = { width: 390, height: 844, top: 55 };
    const tall = { top: 100, left: 16, width: 358, height: 700 };
    const place = placeCoach(tall, card, phone, ["right", "left", "above", "below"]);
    assert.ok(place.top >= phone.top && place.top + card.height <= phone.height);
  });
});
