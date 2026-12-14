/**
 * What each thing the player sees says about their own number, in words. The gauge is the exact answer
 * (the rules engine's `belief`); these lines explain why it moved.
 */

import { COIN_COUNT, type RoomResult } from "@rules";
import type { RoomView } from "../../lib/night/types.ts";
import { roomProfile, shown, type Seat } from "./cast.ts";

/** The chance a ghost whose nerve is beaten stays anyway: one coin value in `COIN_COUNT`. */
const STEADY = `1 in ${COIN_COUNT}`;

export interface GhostRead {
  readonly seat: Seat;
  readonly bolted: boolean;
  /** True when this ghost's reaction says something about the player's number. */
  readonly telling: boolean;
  readonly text: string;
}

/**
 * Why a ghost bolted or held. A ghost sees the higher of the player's number and the other ghost's; when
 * the other ghost's number already beats its nerve, its reaction says nothing about the player.
 */
export function readGhost(view: RoomView, seat: Seat): GhostRead {
  const profile = roomProfile(view.room);
  const ghost = profile.ghosts[seat];
  const other = profile.ghosts[seat === "A" ? "B" : "A"];
  const otherNumber = seat === "A" ? view.ghostB : view.ghostA;
  const bolted = seat === "A" ? view.boltA : view.boltB;
  const otherBeats = shown(otherNumber) > ghost.nerve;

  if (bolted && otherBeats) {
    return {
      seat,
      bolted,
      telling: false,
      text: `${ghost.name} bolted, but ${other.name}'s ${shown(otherNumber)} already beats ${ghost.nerve}. That says nothing about you.`,
    };
  }
  if (bolted) {
    return {
      seat,
      bolted,
      telling: true,
      text: `${ghost.name} bolted. ${other.name}'s ${shown(otherNumber)} is too low to scare it, so it was your number: you are above ${ghost.nerve}.`,
    };
  }
  if (otherBeats) {
    return {
      seat,
      bolted,
      telling: false,
      text: `${ghost.name} held, though ${other.name}'s ${shown(otherNumber)} beats ${ghost.nerve}: a steady one (${STEADY}). Nothing about you.`,
    };
  }
  return {
    seat,
    bolted,
    telling: true,
    text: `${ghost.name} held. Either you are ${ghost.nerve} or below, or it was steady tonight (${STEADY}).`,
  };
}

/** What a room's result says about the player's number. */
export function readResult(view: RoomView, result: RoomResult): string {
  const profile = roomProfile(view.room);
  const holders: { name: string; number: number }[] = [];
  if (!view.boltA) holders.push({ name: profile.ghosts.A.name, number: view.ghostA });
  if (!view.boltB) holders.push({ name: profile.ghosts.B.name, number: view.ghostB });
  const top = holders.reduce<{ name: string; number: number } | null>(
    (best, ghost) => (best === null || ghost.number > best.number ? ghost : best),
    null,
  );

  switch (result) {
    case "passed":
      return "You passed. Your ante stays on the table and you learn nothing new about your number.";
    case "won":
      return top === null
        ? "Both ghosts had fled, so the pot was yours. That says nothing new about your number."
        : `You beat ${top.name}'s ${shown(top.number)}: your number is above ${shown(top.number)}.`;
    case "tied":
      return top === null
        ? "A tie."
        : `A tie with ${top.name}'s ${shown(top.number)}: your number is exactly ${shown(top.number)}. Your stake comes back.`;
    case "lost":
      return top === null
        ? "You lost."
        : `${top.name}'s ${shown(top.number)} beat you: your number is below ${shown(top.number)}.`;
  }
}
