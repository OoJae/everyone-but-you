/**
 * The Night as the solver sees it.
 *
 * The solver never restates a rule. It asks the rules engine how every
 * possible room plays out and builds its tables from the answers (see
 * tabulate.ts). This file is the thin adapter between the two.
 */

import {
  GHOST_COUNT,
  NUMBER_COUNT,
  ROOM_COUNT,
  RULES,
  resolveRoom,
  scoreCall,
  settleNight,
  type Choice,
  type Deal,
  type NightRules,
  type RoomResult,
} from "../../rules/src/index.ts";

/** One room played with every hidden value fixed. */
export interface Play {
  /** What the player sees at the deal, beyond the ghost numbers: a code below `views`. */
  readonly view: number;
  /** Ghosts holding at the deal. */
  readonly holders: number;
  /** The highest number among them, or -1 when none holds. */
  readonly best: number;
  /** What the player sees after choosing: an index into `signals`. */
  readonly signal: number;
  /** Chips the room adds to the player's result. */
  readonly delta: number;
  /** Chips rolled over to the next room. */
  readonly carry: number;
}

/** One way to complete a deal, standing for `weight` equally likely draws. */
export interface Completion<D> {
  readonly deal: D;
  readonly weight: number;
}

/** A game the solver can tabulate. `D` is whatever stays hidden in a deal besides the ghost numbers. */
export interface Game<D = unknown> {
  readonly rules: NightRules;
  readonly rooms: number;
  readonly numbers: number;
  readonly choices: readonly string[];
  readonly signals: readonly string[];
  readonly views: number;
  /**
   * Every way to complete a deal once the ghost numbers are drawn. The weights
   * count equally likely draws, so draws that play alike may share one entry.
   */
  completions(ghostA: number, ghostB: number): readonly Completion<D>[];
  play(room: number, own: number, deal: D, choice: number, carry: number): Play;
  readonly expiry?: ExpiryRule;
  /** Chips the call adds to the player's result. */
  callDelta(own: number, call: number): number;
  /**
   * Chips the rest of the night adds when the player stops acting before
   * choosing in `room` and lets the night expire. Any carry is forfeited.
   */
  expire(room: number): number;
}

export const STAY = 0;
export const PASS = 1;

/**
 * How an expired night scores its missing call. "miss" is docs/RULES.md and
 * what the rules engine and the contract play: a missed call (`-CALL_FEE`).
 * "no call" is the earlier draft rule (nothing, no fee), kept so the solver can
 * show why it was dropped: under it walking away dodges the fee.
 */
export type ExpiryRule = "no call" | "miss";

const CHOICES: readonly Choice[] = ["stay", "pass"];
const SIGNALS: readonly RoomResult[] = ["won", "tied", "lost", "passed"];

/**
 * The Night under a rule set, played by the rules engine.
 *
 * `numbers` and `rooms` shrink the game for the solver's own tests: the rules
 * engine resolves rooms and calls for any number range, so a Night with 4
 * numbers and 2 rooms is small enough to check against brute force. Real
 * nights use the defaults.
 */
export function nightGame(
  rules: NightRules = RULES,
  numbers = NUMBER_COUNT,
  rooms = ROOM_COUNT,
  expiry: ExpiryRule = "miss",
): Game<Deal> {
  return {
    rules,
    rooms,
    numbers,
    expiry,
    choices: CHOICES,
    signals: SIGNALS,
    views: 2 ** GHOST_COUNT,

    completions(ghostA, ghostB) {
      const deals: Completion<Deal>[] = [];
      for (const a of coinClasses(rules.coinCount)) {
        for (const b of coinClasses(rules.coinCount)) {
          deals.push({ deal: { ghostA, ghostB, coinA: a.coin, coinB: b.coin }, weight: a.weight * b.weight });
        }
      }
      return deals;
    },

    play(room, own, deal, choice, carry) {
      const outcome = resolveRoom(room, own, deal, CHOICES[choice], carry, rules);
      return {
        view: viewOf(outcome.boltA, outcome.boltB),
        holders: outcome.holders,
        best: outcome.best === null ? -1 : outcome.best,
        signal: SIGNALS.indexOf(outcome.result),
        delta: outcome.delta,
        carry: outcome.carry,
      };
    },

    callDelta(own, call) {
      return scoreCall(own, call, rules).delta;
    },

    expire(room) {
      // Settle a night that expired with `room` dealt and not acted in. Every
      // room from `room` on is a PASS whatever was dealt, so any deal will do.
      const deals: Deal[] = Array.from({ length: room + 1 }, () => ({ ghostA: 0, ghostB: 0, coinA: 0, coinB: 0 }));
      const moves = Array.from({ length: room }, () => ({ choice: "pass" as const, call: 0 }));
      const replay = settleNight({ number: 0, deals }, moves, rules);
      // The engine scores the missing call as a miss; the earlier rule gave the fee back.
      let chips = replay.call.delta + (expiry === "no call" ? rules.callFee : 0);
      for (let later = room; later < rooms; later++) chips += replay.rooms[later].delta;
      return chips;
    },
  };
}

/**
 * A ghost's coin, drawn from `coinCount` values, as the classes the rules tell
 * apart: coin 0 (steady) and every other coin (skittish), which the rules treat
 * alike. Coin 1 stands for its class. The solver's tests check this against
 * brute force that draws every coin value.
 */
export function coinClasses(coinCount: number): readonly { coin: number; weight: number }[] {
  return coinCount > 1 ? [{ coin: 0, weight: 1 }, { coin: 1, weight: coinCount - 1 }] : [{ coin: 0, weight: 1 }];
}

/** The view code of a pair of bolt flags. */
export function viewOf(boltA: boolean, boltB: boolean): number {
  return (boltA ? 1 : 0) + (boltB ? 2 : 0);
}
