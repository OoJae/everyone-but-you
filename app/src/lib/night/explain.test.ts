import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CALL_FEE, ESCROW, settleNight, type HiddenNight, type Move, type RevealedNight } from "@rules";
import { explainNight, signedChips, type NightExplanation } from "./explain.ts";

function explained(revealed: RevealedNight, owed: number, funded = true): NightExplanation {
  const result = explainNight(revealed, { owed, funded });
  if (!("rooms" in result)) throw new Error(`expected an explanation, got: ${result.error}`);
  return result;
}

// Worked under the frozen constants (docs/RULES.md): ANTE 1, 1, 8; STAY 1, 1, 2; nerve A 24, 32, 40;
// nerve B 56 in every room; call fee 6, exact pays 12, within 4 pays 4.
//
// Number 60 (shown 61). Room 0: ghost A 10 with coin 2, ghost B 30 with coin 0.
//   A sees max(60, 30) = 60 >= 24 and is skittish: bolts. B sees max(60, 10) = 60 >= 56, steady: holds.
//   The player stays against B (30): 60 > 30, won 2*1 + 1 = +3.
// Room 1: both ghosts low and steady, so both hold; the player passes: -1.
// Room 2: ghost A 63 sees max(60, 1) = 60 >= 40 but is steady: holds. Ghost B 1 sees max(60, 63) = 63 >= 56
//   and is skittish: bolts. The player stays against A (63) and loses: -(8 + 2) = -10.
//   The call 62 is two away from 60: near, 4 - 6 = -2.
const hidden: HiddenNight = {
  number: 60,
  deals: [
    { ghostA: 10, ghostB: 30, coinA: 2, coinB: 0 },
    { ghostA: 5, ghostB: 6, coinA: 0, coinB: 0 },
    { ghostA: 63, ghostB: 1, coinA: 0, coinB: 3 },
  ],
};
const moves: Move[] = [
  { choice: "stay", call: 40 },
  { choice: "pass", call: 41 },
  { choice: "stay", call: 62 },
];

describe("explainNight", () => {
  it("tells who bolted and why, room by room", () => {
    const settled = settleNight(hidden, moves);
    const story = explained({ ...hidden, moves }, settled.owed);

    const [a, b] = story.rooms[0]?.ghosts ?? [];
    assert.ok(a && b);
    assert.equal(a.seen, 60);
    assert.equal(a.seenFrom, "player");
    assert.equal(a.nerve, 24);
    assert.equal(a.beatsNerve, true);
    assert.equal(a.skittish, true);
    assert.equal(a.bolted, true);
    assert.match(a.reason, /saw 61 \(the player's number\), above its nerve of 24, and its coin came up 2/);
    assert.equal(b.bolted, false);
    assert.match(b.reason, /coin came up 0 \(steady\): it held/);

    assert.equal(story.rooms[0]?.result, "won");
    assert.equal(story.rooms[0]?.delta, 3);
    assert.equal(story.rooms[1]?.result, "passed");
    assert.equal(story.rooms[1]?.delta, -1);
    assert.equal(story.rooms[2]?.result, "lost");
    assert.equal(story.rooms[2]?.delta, -10);
    assert.equal(story.rooms[2]?.call, 62);
    assert.equal(story.call.result, "near");
    assert.equal(story.call.delta, -2);
    assert.equal(story.net, 3 - 1 - 10 - 2);
    assert.equal(story.replayedOwed, ESCROW - 10);
    assert.equal(story.matches, true);
    assert.equal(story.paid, ESCROW - 10);
  });

  it("explains a ghost that saw the other ghost's number", () => {
    const story = explained({ ...hidden, moves }, settleNight(hidden, moves).owed);
    const a = story.rooms[2]?.ghosts?.[1];
    assert.equal(a?.ghost, "B");
    assert.equal(a?.seen, 63);
    assert.equal(a?.seenFrom, "other ghost");
  });

  it("flags an opened amount the replay does not give", () => {
    const owed = settleNight(hidden, moves).owed;
    const story = explained({ ...hidden, moves }, owed + 1);
    assert.equal(story.matches, false);
    assert.equal(story.replayedOwed, owed);
    assert.equal(story.openedOwed, owed + 1);
  });

  it("pays nothing when the escrow never moved", () => {
    const owed = settleNight(hidden, moves).owed;
    const story = explained({ ...hidden, moves }, owed, false);
    assert.equal(story.matches, true);
    assert.equal(story.paid, 0);
  });

  it("explains an expired night with an undealt room", () => {
    const partial: RevealedNight = { number: 60, deals: hidden.deals.slice(0, 2), moves: moves.slice(0, 1) };
    const settled = settleNight(partial, partial.moves);
    const story = explained(partial, settled.owed);
    assert.equal(story.expired, true);
    assert.equal(story.rooms[1]?.expired, true);
    assert.equal(story.rooms[1]?.call, null);
    assert.equal(story.rooms[2]?.dealt, false);
    assert.equal(story.rooms[2]?.ghosts, null);
    assert.equal(story.call.result, "none");
    assert.equal(story.call.delta, -CALL_FEE);
  });

  it("reports a malformed reveal instead of throwing", () => {
    const result = explainNight({ number: 70, deals: [hidden.deals[0]!], moves: [] }, { owed: 0, funded: true });
    assert.equal(result.matches, false);
    assert.ok("error" in result && /number must be/.test(result.error));
  });
});

describe("signedChips", () => {
  it("signs gains and leaves losses and zero alone", () => {
    assert.deepEqual([8, 0, -2].map(signedChips), ["+8", "0", "-2"]);
  });
});
