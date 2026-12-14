/**
 * A finished night told room by room, from its opened values and the rules engine: which ghost saw
 * what, why it bolted or held, what the player chose, what the room paid, how the call scored, and
 * whether the replay gives the amount the contract opened. Pure; the verify page renders it.
 */
import {
  ESCROW,
  replayNight,
  RULES,
  type CallOutcome,
  type Choice,
  type NightReplay,
  type RevealedNight,
  type RoomResult,
} from "@rules";

/** One ghost at the deal. Numbers are raw, 0 to 63; screens show raw + 1. */
export interface GhostLine {
  readonly ghost: "A" | "B";
  readonly number: number;
  readonly coin: number;
  /** Coin not 0: the ghost bolts if what it sees beats its nerve. */
  readonly skittish: boolean;
  /** The highest number it could see: the player's or the other ghost's, never its own. */
  readonly seen: number;
  /** Whose number that was. */
  readonly seenFrom: "player" | "other ghost" | "both";
  /** On the shown scale, as in RULES.md. */
  readonly nerve: number;
  /** shown(seen) > nerve, which is raw(seen) >= nerve. */
  readonly beatsNerve: boolean;
  readonly bolted: boolean;
  /** Why, in one sentence. */
  readonly reason: string;
}

export interface RoomLine {
  readonly room: number;
  /** False when the night expired before this room was dealt. */
  readonly dealt: boolean;
  readonly ghosts: readonly [GhostLine, GhostLine] | null;
  readonly choice: Choice;
  /** True when the choice was missing and counted as a PASS. */
  readonly expired: boolean;
  /** The call sent with this room's move, or null when no move was made. Only room 2's scores. */
  readonly call: number | null;
  readonly result: RoomResult;
  /** Ghosts that held, and the best number among them. */
  readonly holders: number;
  readonly best: number | null;
  readonly carryIn: number;
  readonly carryOut: number;
  /** Chips the room added to the player's result. */
  readonly delta: number;
}

export interface NightExplanation {
  readonly number: number;
  readonly rooms: readonly RoomLine[];
  readonly call: CallOutcome;
  /** Sum of every room's delta and the call's. */
  readonly net: number;
  readonly escrow: number;
  /** What the rules engine computes from the opened values. */
  readonly replayedOwed: number;
  /** What the contract opened. */
  readonly openedOwed: number;
  readonly funded: boolean;
  /** Chips credited to the player: the owed amount, or nothing when the escrow never moved. */
  readonly paid: number;
  readonly expired: boolean;
  readonly matches: boolean;
}

/** The replay could not run: an opened value is outside the rules' ranges. */
export interface ExplanationFailure {
  readonly matches: false;
  readonly error: string;
}

function ghostLine(
  ghost: "A" | "B",
  own: number,
  number: number,
  other: number,
  coin: number,
  nerve: number,
  bolted: boolean,
): GhostLine {
  const seen = Math.max(own, other);
  const seenFrom = own === other ? "both" : own > other ? "player" : "other ghost";
  const beatsNerve = seen >= nerve;
  const skittish = coin !== 0;
  const sawWhat = `saw ${seen + 1} (${seenFrom === "player" ? "the player's number" : seenFrom === "other ghost" ? "the other ghost's number" : "both numbers"})`;
  const reason = !beatsNerve
    ? `${sawWhat}, not above its nerve of ${nerve}: it held whatever its coin said.`
    : skittish
      ? `${sawWhat}, above its nerve of ${nerve}, and its coin came up ${coin} (skittish): it bolted.`
      : `${sawWhat}, above its nerve of ${nerve}, but its coin came up 0 (steady): it held.`;
  return { ghost, number, coin, skittish, seen, seenFrom, nerve, beatsNerve, bolted, reason };
}

/** Builds the room-by-room story of a night and checks the replay against the opened amount. */
export function explainNight(
  revealed: RevealedNight,
  opened: { readonly owed: number; readonly funded: boolean },
): NightExplanation | ExplanationFailure {
  let replay: NightReplay;
  try {
    replay = replayNight(revealed);
  } catch (error) {
    return { matches: false, error: error instanceof Error ? error.message : String(error) };
  }

  const own = revealed.number;
  const rooms: RoomLine[] = replay.rooms.map((line) => {
    const deal = revealed.deals[line.room];
    const nerve = RULES.nerve[line.room];
    const ghosts: readonly [GhostLine, GhostLine] | null =
      deal === undefined || nerve === undefined
        ? null
        : [
            ghostLine("A", own, deal.ghostA, deal.ghostB, deal.coinA, nerve.A, line.boltA),
            ghostLine("B", own, deal.ghostB, deal.ghostA, deal.coinB, nerve.B, line.boltB),
          ];
    return {
      room: line.room,
      dealt: line.dealt,
      ghosts,
      choice: line.choice,
      expired: line.expired,
      call: revealed.moves[line.room]?.call ?? null,
      result: line.result,
      holders: line.holders,
      best: line.best,
      carryIn: line.carryIn,
      carryOut: line.carry,
      delta: line.delta,
    };
  });

  return {
    number: own,
    rooms,
    call: replay.call,
    net: replay.net,
    escrow: ESCROW,
    replayedOwed: replay.owed,
    openedOwed: opened.owed,
    funded: opened.funded,
    paid: opened.funded ? opened.owed : 0,
    expired: replay.expired,
    matches: replay.owed === opened.owed,
  };
}

/** "+8", "0", "-6": a chip change as a player reads it. */
export function signedChips(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}
