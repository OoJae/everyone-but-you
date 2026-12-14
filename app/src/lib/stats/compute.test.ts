import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALL_FEE, ESCROW, settleNight } from "@rules";
import { computeStats, interpretNight } from "./compute.ts";
import { EXACT, EXPIRED, factsFor, liveRecord, openRecord, PLAYER, WORKED } from "./fixtures.ts";
import type { NightRecord, OpenRecord } from "./records.ts";
import { SOLVER_BOLT_RATE, SOLVER_BOLT_RATE_ALL } from "./solver.ts";

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** The same opened night with another number in position 0. */
const withNumber = (record: OpenRecord, number: bigint): OpenRecord => ({
  ...record,
  words: record.words.map((word, index) => (index === 0 ? number : word)),
});

describe("the fixtures", () => {
  it("settle as their comments say", () => {
    assert.equal(settleNight(WORKED.hidden, WORKED.moves).net, -10);
    assert.equal(settleNight(EXACT.hidden, EXACT.moves).net, -2);
    assert.equal(settleNight(EXPIRED.hidden, EXPIRED.moves).net, -16);
  });
});

describe("computeStats with no nights", () => {
  it("has zero counts, no rates and no p-values", () => {
    const stats = computeStats([]);
    assert.equal(stats.counts.played, 0);
    assert.equal(stats.counts.replayed, 0);
    assert.equal(stats.rows.length, 0);
    assert.equal(stats.draws.tests.all.draws, 0);
    assert.equal(stats.draws.tests.all.chiSquare, null);
    assert.equal(stats.draws.tests.all.drawsNeeded, 40);
    assert.equal(stats.bolts.all.rate, null);
    assert.equal(stats.bolts.expected, null);
    assert.equal(stats.bolts.solver, SOLVER_BOLT_RATE_ALL);
    assert.equal(stats.calls.exactRate.rate, null);
    assert.equal(stats.chips.net.mean, null);
    assert.equal(stats.chips.total, 0);
    assert.equal(stats.rooms.length, 3);
    for (const room of stats.rooms) {
      assert.equal(room.dealt, 0);
      assert.equal(room.anyBolted.rate, null);
      assert.equal(room.stays.rate, null);
      assert.equal(room.chips.mean, null);
    }
  });

  it("shows nights as loading, then opening once their facts are read", () => {
    const records: NightRecord[] = [
      { kind: "pending", id: 1n },
      { kind: "opening", id: 2n, facts: factsFor(2n, { proven: true }) },
    ];
    const stats = computeStats(records);
    assert.equal(stats.counts.played, 2);
    assert.equal(stats.counts.factsRead, 1);
    assert.equal(stats.counts.loaded, 0);
    assert.equal(stats.counts.finished, 1);
    assert.equal(stats.counts.proven, 1);
    assert.equal(stats.counts.replayed, 0);
    assert.deepEqual(
      stats.rows.map((row) => [row.id, row.status, row.proven, row.player]),
      [
        [2n, "opening", true, PLAYER],
        [1n, "loading", null, null],
      ],
    );
  });
});

describe("computeStats on one worked night", () => {
  const stats = computeStats([openRecord(1n, WORKED.hidden, WORKED.moves, { proven: true })]);

  it("counts it as finished, proven and matching", () => {
    assert.equal(stats.counts.played, 1);
    assert.equal(stats.counts.finished, 1);
    assert.equal(stats.counts.proven, 1);
    assert.equal(stats.counts.replayed, 1);
    assert.equal(stats.counts.matching, 1);
    assert.equal(stats.counts.mismatched, 0);
    assert.equal(stats.counts.fromProof, 1);
    assert.equal(stats.counts.fromKeyNetwork, 0);
  });

  it("counts the player's number and the six ghosts", () => {
    assert.equal(stats.draws.players[60], 1);
    assert.equal(sum(stats.draws.players), 1);
    assert.equal(sum(stats.draws.ghosts), 6);
    for (const ghost of [10, 30, 5, 6, 63, 1]) assert.equal(stats.draws.ghosts[ghost], 1, `ghost ${ghost}`);
    assert.equal(stats.draws.all[60], 1);
    assert.equal(sum(stats.draws.all), 7);
    // Coins 2, 0, 0, 0, 0, 3.
    assert.deepEqual(stats.draws.coins, [4, 0, 1, 1]);
    assert.equal(stats.draws.tests.all.draws, 7);
    assert.equal(stats.draws.tests.all.expectedPerValue, 7 / 64);
  });

  it("gives no p-value for so few draws, only how many more are needed", () => {
    const { tests } = stats.draws;
    assert.equal(tests.all.chiSquare, null);
    assert.equal(tests.all.drawsNeeded, 40 - 7);
    assert.equal(tests.players.chiSquare, null);
    assert.equal(tests.players.drawsNeeded, 40 - 1);
    assert.equal(tests.ghosts.chiSquare, null);
    assert.equal(tests.ghosts.drawsNeeded, 40 - 6);
    assert.equal(tests.coins.chiSquare, null);
    assert.equal(tests.coins.drawsNeeded, 20 - 6);
  });

  it("finds a bolt in rooms 0 and 2, not in room 1", () => {
    const [room0, room1, room2] = stats.rooms;
    assert.ok(room0 && room1 && room2);
    assert.deepEqual([room0.anyBolted.hits, room1.anyBolted.hits, room2.anyBolted.hits], [1, 0, 1]);
    assert.deepEqual([room0.aBolted.hits, room0.bBolted.hits], [1, 0]);
    assert.deepEqual([room2.aBolted.hits, room2.bBolted.hits], [0, 1]);
    assert.equal(stats.bolts.all.hits, 2);
    assert.equal(stats.bolts.all.trials, 3);
    assert.equal(room0.solverBolted, SOLVER_BOLT_RATE[0]);
    // Three full rooms: the rules expect the plain average of the three rooms.
    assert.ok(stats.bolts.expected !== null && Math.abs(stats.bolts.expected - SOLVER_BOLT_RATE_ALL) < 0.001);
  });

  it("records the choices, the results and each room's chips", () => {
    const [room0, room1, room2] = stats.rooms;
    assert.ok(room0 && room1 && room2);
    assert.deepEqual([room0.stays.hits, room1.stays.hits, room2.stays.hits], [1, 0, 1]);
    assert.equal(room0.results.won, 1);
    assert.equal(room1.results.passed, 1);
    assert.equal(room2.results.lost, 1);
    assert.deepEqual([room0.chips.mean, room1.chips.mean, room2.chips.mean], [3, -1, -10]);
  });

  it("scores the call as near and the night at -10", () => {
    assert.equal(stats.calls.sent, 1);
    assert.equal(stats.calls.near, 1);
    assert.equal(stats.calls.exactRate.rate, 0);
    assert.equal(stats.calls.withinNearRate.rate, 1);
    assert.equal(stats.calls.distance.mean, 2);
    assert.equal(stats.calls.chips.mean, -2);
    assert.equal(stats.chips.net.mean, -10);
    assert.equal(stats.chips.total, -10);
    assert.equal(stats.chips.paid, ESCROW - 10);
    assert.equal(stats.chips.unfunded, 0);
  });

  it("writes a row with everything the table shows", () => {
    const [row] = stats.rows;
    assert.ok(row);
    assert.equal(row.status, "finished");
    assert.equal(row.proven, true);
    assert.equal(row.player, PLAYER);
    assert.equal(row.number, 60);
    assert.deepEqual(row.bolts, [1, 0, 1]);
    assert.deepEqual(row.choices, ["stay", "pass", "stay"]);
    assert.equal(row.call?.result, "near");
    assert.equal(row.net, -10);
    assert.equal(row.paid, 10);
    assert.equal(row.matches, true);
    assert.equal(row.source, "proof");
    assert.ok(row.proofTx !== null);
    assert.equal(row.note, null);
  });
});

describe("computeStats tests the draws only once there are enough", () => {
  /** `count` copies of the worked night (7 numbers and 6 coins each), the player's number spread over 1 to 64. */
  const nights = (count: number) =>
    computeStats(
      Array.from({ length: count }, (_, index) => withNumber(openRecord(BigInt(index + 1), WORKED.hidden, WORKED.moves), BigInt(index % 64))),
    );

  it("tests a medium sample as 8 groups of 8", () => {
    // 6 nights: 42 numbers (8.4 expected in each group of 8, 0.66 per number), 36 ghosts, 6 players, 36 coins.
    const { tests } = nights(6).draws;
    assert.equal(tests.all.draws, 42);
    assert.equal(tests.all.groupSize, 8);
    assert.equal(tests.all.cells, 8);
    assert.equal(tests.all.drawsNeeded, 0);
    assert.ok(tests.all.chiSquare !== null);
    assert.equal(tests.all.chiSquare.df, 7);
    assert.equal(tests.all.chiSquare.expected, 42 / 8);
    assert.ok(tests.all.chiSquare.pValue !== null);
    // Too few ghosts and players for even the groups; enough coins, which are never grouped.
    assert.equal(tests.ghosts.chiSquare, null);
    assert.equal(tests.ghosts.drawsNeeded, 4);
    assert.equal(tests.players.chiSquare, null);
    assert.equal(tests.players.drawsNeeded, 34);
    assert.equal(tests.coins.groupSize, 1);
    assert.equal(tests.coins.chiSquare?.df, 3);
  });

  it("tests a large sample number by number", () => {
    // 46 nights: 322 numbers, at least 5 expected for every one of the 64.
    const { tests } = nights(46).draws;
    assert.equal(tests.all.draws, 322);
    assert.equal(tests.all.groupSize, 1);
    assert.equal(tests.all.cells, 64);
    assert.equal(tests.all.chiSquare?.df, 63);
    assert.equal(tests.all.chiSquare?.expected, 322 / 64);
    // 276 ghosts and 46 players: grouped.
    assert.equal(tests.ghosts.groupSize, 8);
    assert.equal(tests.ghosts.chiSquare?.df, 7);
    assert.equal(tests.players.groupSize, 8);
    assert.equal(tests.players.chiSquare?.df, 7);
  });
});

describe("computeStats on a mixed set", () => {
  const records: NightRecord[] = [
    openRecord(1n, WORKED.hidden, WORKED.moves),
    openRecord(2n, EXACT.hidden, EXACT.moves, { proven: true, fallbackReason: "Its proof transaction was not found in the blocks searched.", source: "keyNetwork" }),
    openRecord(3n, EXPIRED.hidden, EXPIRED.moves),
    liveRecord(4n),
    { kind: "unavailable", id: 5n, facts: null, reason: "Its public facts could not be read: timeout" },
    { kind: "unavailable", id: 6n, facts: factsFor(6n, { proven: true }), reason: "Its opened values could not be fetched: 503" },
    // The contract opened 11 where the rules give 10.
    openRecord(7n, WORKED.hidden, WORKED.moves, { openedOwed: 11 }),
    // The rules refuse a number of 70.
    withNumber(openRecord(8n, WORKED.hidden, WORKED.moves), 70n),
    { kind: "pending", id: 9n },
  ];
  const stats = computeStats(records);

  it("counts every kind of night", () => {
    const { counts } = stats;
    assert.equal(counts.played, 9);
    assert.equal(counts.factsRead, 8);
    assert.equal(counts.loaded, 8);
    assert.equal(counts.inProgress, 1);
    // Facts known: 1, 2, 3, 4 (live), 6, 7, 8. Finished: all but 4.
    assert.equal(counts.finished, 6);
    assert.equal(counts.expired, 1);
    assert.equal(counts.proven, 2);
    assert.equal(counts.replayed, 4);
    assert.equal(counts.matching, 3);
    assert.equal(counts.mismatched, 1);
    assert.equal(counts.malformed, 1);
    assert.equal(counts.unavailable, 2);
    assert.equal(counts.fromProof, 0);
    assert.equal(counts.fromKeyNetwork, 5);
  });

  it("lists every night, newest first, with a status and a note where one is due", () => {
    assert.deepEqual(
      stats.rows.map((row) => [row.id, row.status]),
      [
        [9n, "loading"],
        [8n, "malformed"],
        [7n, "finished"],
        [6n, "unavailable"],
        [5n, "unavailable"],
        [4n, "in progress"],
        [3n, "expired"],
        [2n, "finished"],
        [1n, "finished"],
      ],
    );
    const byId = new Map(stats.rows.map((row) => [row.id, row]));
    assert.match(byId.get(8n)?.note ?? "", /rules refuse the opened values: number must be a whole number from 0 to 63, got 70/);
    assert.equal(byId.get(7n)?.matches, false);
    assert.equal(byId.get(7n)?.note, "Mismatch: the replay gives 10 chips owed; the contract opened 11.");
    assert.equal(byId.get(6n)?.proven, true);
    assert.match(byId.get(5n)?.note ?? "", /timeout/);
    assert.equal(byId.get(5n)?.player, null);
    assert.equal(byId.get(4n)?.player, PLAYER);
    assert.equal(byId.get(2n)?.note, "Its proof transaction was not found in the blocks searched.");
  });

  it("leaves undealt rooms and unopened nights out of the draws", () => {
    // Four replayed nights: 3 + 3 + 2 + 3 rooms dealt.
    assert.equal(sum(stats.draws.players), 4);
    assert.equal(sum(stats.draws.ghosts), 2 * 11);
    assert.equal(sum(stats.draws.coins), 2 * 11);
    assert.deepEqual(
      stats.rooms.map((room) => room.dealt),
      [4, 4, 3],
    );
  });

  it("weights the expected bolt rate by the rooms actually dealt", () => {
    const [room0, room1, room2] = stats.rooms;
    assert.ok(room0 && room1 && room2);
    const expected = (4 * room0.odds.any + 4 * room1.odds.any + 3 * room2.odds.any) / 11;
    assert.ok(stats.bolts.expected !== null && Math.abs(stats.bolts.expected - expected) < 1e-12);
    // The worked night twice (rooms 0 and 2), the exact night (rooms 0 and 2), the expired night (room 1).
    assert.equal(stats.bolts.all.hits, 2 + 2 + 2 + 1);
    assert.equal(stats.bolts.all.trials, 11);
  });

  it("counts choices only in rooms the player acted in", () => {
    const [room0, room1, room2] = stats.rooms;
    assert.ok(room0 && room1 && room2);
    // Room 1 of the expired night was dealt but never played.
    assert.equal(room1.stays.trials, 3);
    assert.equal(room0.stays.trials, 4);
    assert.equal(room2.stays.trials, 3);
    // A never-dealt room still costs its ante in the chips: -8 for the expired night's room 2.
    assert.equal(room2.chips.count, 4);
    assert.equal(room2.chips.mean, (-10 + -8 + -8 + -10) / 4);
  });

  it("scores missing calls apart from the rates, and charges them the fee", () => {
    const { calls } = stats;
    assert.equal(calls.nights, 4);
    assert.equal(calls.none, 1);
    assert.equal(calls.sent, 3);
    assert.equal(calls.exact, 1);
    assert.equal(calls.near, 2);
    assert.equal(calls.miss, 0);
    assert.equal(calls.exactRate.rate, 1 / 3);
    assert.equal(calls.withinNearRate.rate, 1);
    assert.equal(calls.missRate.rate, 0);
    assert.equal(calls.chips.mean, (-2 + 6 + -CALL_FEE + -2) / 4);
  });

  it("averages net chips over every night replayed, and apart over the nights played to the end", () => {
    const { chips } = stats;
    assert.equal(chips.net.count, 4);
    assert.equal(chips.net.mean, (-10 + -2 + -16 + -10) / 4);
    assert.equal(chips.netPlayedOut.count, 3);
    assert.equal(chips.netPlayedOut.mean, (-10 + -2 + -10) / 3);
    assert.equal(chips.total, -38);
    // Paid what was opened where the escrow moved: 10 + 18 + 4 + 11.
    assert.equal(chips.paid, 43);
  });
});

describe("interpretNight", () => {
  it("flags a proven night whose recorded amount differs from its opened values", () => {
    const night = interpretNight(openRecord(1n, WORKED.hidden, WORKED.moves, { proven: true, recordedOwed: 12 }));
    assert.equal(night.kind, "played");
    assert.equal(night.kind === "played" && night.matches, false);
    const [row] = computeStats([openRecord(1n, WORKED.hidden, WORKED.moves, { proven: true, recordedOwed: 12 })]).rows;
    assert.equal(row?.note, "Mismatch: the replay gives 10 chips owed; the contract opened 10 and recorded 12.");
  });

  it("counts an unfunded night as paying nothing", () => {
    const stats = computeStats([openRecord(1n, WORKED.hidden, WORKED.moves, { funded: false })]);
    assert.equal(stats.chips.paid, 0);
    assert.equal(stats.chips.unfunded, 1);
    assert.equal(stats.rows[0]?.paid, 0);
    // The rules' result is unchanged: the comparison with the solver uses it.
    assert.equal(stats.chips.net.mean, -10);
  });

  it("refuses a night whose deals do not match its moves", () => {
    const record = openRecord(1n, WORKED.hidden, WORKED.moves);
    const night = interpretNight({ ...record, facts: { ...record.facts, dealt: 2 } });
    assert.equal(night.kind, "malformed");
  });
});
