/**
 * The house's cast: three rooms and the two ghosts who sit in each. Every number here comes from the rules
 * engine; the cast only adds names, moods and manners that fit each ghost's nerve (the low-nerve ghost of
 * a room is the jumpy one, the high-nerve ghost is the cool one).
 */

import { ANTE, NERVE, ROOM_COUNT, STAY } from "@rules";

export type GhostId = "pip" | "colonel" | "hollow" | "ashgrove" | "mortimer" | "widow";
export type Seat = "A" | "B";
export type RoomMood = "parlour" | "library" | "cellar";

export interface GhostProfile {
  readonly id: GhostId;
  readonly name: string;
  /** Two or three words for the badge. */
  readonly manner: string;
  /** One line of character, written around the nerve. */
  readonly line: (nerve: number) => string;
  /** What the ghost does when it bolts, for the screen reader and the caption. */
  readonly bolt: string;
  /** What it does when it holds. */
  readonly hold: string;
}

export interface RoomProfile {
  readonly room: number;
  readonly mood: RoomMood;
  readonly name: string;
  readonly blurb: string;
  readonly ante: number;
  readonly stay: number;
  readonly ghosts: Readonly<Record<Seat, GhostProfile & { readonly nerve: number }>>;
}

const GHOSTS: Readonly<Record<GhostId, GhostProfile>> = {
  pip: {
    id: "pip",
    name: "Pip",
    manner: "jumpy",
    line: (nerve) => `Startles at shadows. Anything above ${nerve} and Pip is usually through the wall.`,
    bolt: "Pip shrieks and is through the wall.",
    hold: "Pip stays, trembling, and stares at you.",
  },
  colonel: {
    id: "colonel",
    name: "The Colonel",
    manner: "unflappable",
    line: (nerve) => `Has seen worse. Keeps his seat unless he sees more than ${nerve}.`,
    bolt: "The Colonel harrumphs and withdraws.",
    hold: "The Colonel twirls his moustache and stares.",
  },
  hollow: {
    id: "hollow",
    name: "Miss Hollow",
    manner: "nervy",
    line: (nerve) => `Fidgets with her shawl. Above ${nerve}, she tends to drift off the page.`,
    bolt: "Miss Hollow gathers her shawl and drifts away.",
    hold: "Miss Hollow stays, wringing her shawl, eyes on you.",
  },
  ashgrove: {
    id: "ashgrove",
    name: "Mr Ashgrove",
    manner: "bookish, calm",
    line: (nerve) => `The librarian. Turns a page and stays put unless he sees more than ${nerve}.`,
    bolt: "Mr Ashgrove closes his book and is gone.",
    hold: "Mr Ashgrove peers at you over his spectacles.",
  },
  mortimer: {
    id: "mortimer",
    name: "Mortimer",
    manner: "sweaty gambler",
    line: (nerve) => `A gambler with a shaky hand. Above ${nerve}, he usually cashes out.`,
    bolt: "Mortimer tips his hat and cashes out.",
    hold: "Mortimer holds, sweating, and watches you.",
  },
  widow: {
    id: "widow",
    name: "The Widow",
    manner: "ice cold",
    line: (nerve) => `Nothing moves her, short of a number above ${nerve}.`,
    bolt: "The Widow rises without a word and fades.",
    hold: "The Widow does not move. She watches you.",
  },
};

const SEATING: readonly { mood: RoomMood; name: string; blurb: string; A: GhostId; B: GhostId }[] = [
  {
    mood: "parlour",
    name: "The Parlour",
    blurb: "A fire in the grate, low stakes, company that startles easily.",
    A: "pip",
    B: "colonel",
  },
  {
    mood: "library",
    name: "The Library",
    blurb: "Moonlight through tall windows. The stakes double, the ghosts steady.",
    A: "hollow",
    B: "ashgrove",
  },
  {
    mood: "cellar",
    name: "The Cellar",
    blurb: "One candle, cold stone, the highest stakes of the night.",
    A: "mortimer",
    B: "widow",
  },
];

/** The three rooms in order, with each ghost's nerve and the room's stakes from the rules engine. */
export const ROOMS: readonly RoomProfile[] = Array.from({ length: ROOM_COUNT }, (_, room) => {
  const seating = SEATING[room % SEATING.length] as (typeof SEATING)[number];
  const nerve = NERVE[room] ?? { A: 0, B: 0 };
  return {
    room,
    mood: seating.mood,
    name: seating.name,
    blurb: seating.blurb,
    ante: ANTE[room] ?? 0,
    stay: STAY[room] ?? 0,
    ghosts: {
      A: { ...GHOSTS[seating.A], nerve: nerve.A },
      B: { ...GHOSTS[seating.B], nerve: nerve.B },
    },
  };
});

export function roomProfile(room: number): RoomProfile {
  return ROOMS[Math.min(Math.max(room, 0), ROOMS.length - 1)] as RoomProfile;
}

/** Shown scale, 1 to 64, from a raw number. */
export function shown(raw: number): number {
  return raw + 1;
}

/** A handle cut down to fit on a note: 0x1f3a…9c02. */
export function shortHandle(handle: string | null | undefined, head = 6, tail = 4): string {
  if (handle === null || handle === undefined) return "0x…";
  if (handle.length <= head + tail + 2) return handle;
  return `${handle.slice(0, head)}…${handle.slice(-tail)}`;
}

/** Signed chips: +7, −3, ±0. */
export function signed(chips: number): string {
  if (chips > 0) return `+${chips}`;
  if (chips < 0) return `−${Math.abs(chips)}`;
  return "±0";
}

export function percent(chance: number): string {
  if (chance > 0 && chance < 0.005) return "<1%";
  if (chance < 1 && chance > 0.995) return ">99%";
  return `${Math.round(chance * 100)}%`;
}
