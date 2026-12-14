/**
 * Figures for the stats page from the nights loaded so far: each opened night is replayed by the
 * rules engine, then counted. Pure, so it runs again on every update while nights load and is unit
 * tested on fixtures (compute.test.ts).
 */
import {
  COIN_COUNT,
  NUMBER_COUNT,
  replayNight,
  ROOM_COUNT,
  RULES,
  type CallOutcome,
  type Choice,
  type NightReplay,
  type NightRules,
  type RevealedNight,
  type RoomResult,
} from "@rules";
import type { Address, Hex } from "viem";
import type { NightFacts } from "../night/onchain.ts";
import { decodeOpened } from "../night/opened.ts";
import { rateOf, summarizeMean, uniformTest, type MeanSummary, type Rate, type UniformTest } from "./math.ts";
import type { NightRecord, OpenRecord, ValuesSource } from "./records.ts";
import { SOLVER_BOLT_RATE, SOLVER_BOLT_RATE_ALL, SOLVER_ROOMS } from "./solver.ts";

// ---------------------------------------------------------------------------
// One night
// ---------------------------------------------------------------------------

/** An opened night the rules engine replayed. */
export interface PlayedNight {
  readonly kind: "played";
  readonly id: bigint;
  readonly facts: NightFacts;
  readonly source: ValuesSource;
  readonly proofTx: Hex | null;
  readonly fallbackReason: string | null;
  readonly revealed: RevealedNight;
  readonly replay: NightReplay;
  /** The amount owed as the contract opened it. */
  readonly openedOwed: number;
  readonly funded: boolean;
  /** The replay gives the opened amount, and for a proven night the opened values agree with what the contract recorded. */
  readonly matches: boolean;
}

/** An opened night whose values the rules refuse (out of range, or the wrong number of rooms). */
export interface MalformedNight {
  readonly kind: "malformed";
  readonly id: bigint;
  readonly facts: NightFacts;
  readonly source: ValuesSource;
  readonly proofTx: Hex | null;
  readonly error: string;
}

/** Replays one opened night. Never throws: values the rules refuse give a `MalformedNight`. */
export function interpretNight(record: OpenRecord): PlayedNight | MalformedNight {
  const { id, facts, source, proofTx } = record;
  try {
    const decoded = decodeOpened(record.words, facts);
    const replay = replayNight(decoded.revealed);
    const chainAgrees = !facts.proven || (facts.owed === decoded.owed && facts.funded === decoded.funded);
    return {
      kind: "played",
      id,
      facts,
      source,
      proofTx,
      fallbackReason: record.fallbackReason,
      revealed: decoded.revealed,
      replay,
      openedOwed: decoded.owed,
      funded: decoded.funded,
      matches: replay.owed === decoded.owed && chainAgrees,
    };
  } catch (error) {
    return { kind: "malformed", id, facts, source, proofTx, error: error instanceof Error ? error.message : String(error) };
  }
}

// ---------------------------------------------------------------------------
// What the rules expect of the ghosts
// ---------------------------------------------------------------------------

/** Chances that ghost A bolts, ghost B bolts, and at least one bolts, in one room. */
export interface BoltOdds {
  readonly a: number;
  readonly b: number;
  readonly any: number;
}

/**
 * The exact bolt chances of each room under `rules`, over a uniform number and uniform ghosts. Given
 * the player's number, ghost A's bolt depends only on ghost B's number and A's coin, and B's on A's
 * number and B's coin, so the two are independent and the sum runs over the player's number alone.
 * These do not depend on how anyone plays.
 */
export function exactBoltOdds(rules: NightRules = RULES): BoltOdds[] {
  const skittish = (rules.coinCount - 1) / rules.coinCount;
  const above = (nerve: number) => Math.min(1, Math.max(0, (NUMBER_COUNT - nerve) / NUMBER_COUNT));
  return rules.nerve.map((nerve) => {
    let a = 0;
    let b = 0;
    let any = 0;
    for (let own = 0; own < NUMBER_COUNT; own += 1) {
      // A ghost sees max(own, other ghost): it beats its nerve surely when own does, else when the other ghost does.
      const pA = skittish * (own >= nerve.A ? 1 : above(nerve.A));
      const pB = skittish * (own >= nerve.B ? 1 : above(nerve.B));
      a += pA;
      b += pB;
      any += 1 - (1 - pA) * (1 - pB);
    }
    return { a: a / NUMBER_COUNT, b: b / NUMBER_COUNT, any: any / NUMBER_COUNT };
  });
}

const ODDS = exactBoltOdds();

// ---------------------------------------------------------------------------
// The figures
// ---------------------------------------------------------------------------

export interface Counts {
  /** `nightCount`: every night ever entered. */
  readonly played: number;
  /** Nights whose public facts have been read (or failed to be). */
  readonly factsRead: number;
  /** Nights with nothing left to load: in progress, opened, or unavailable. */
  readonly loaded: number;
  readonly inProgress: number;
  /** Among nights whose public facts were read. */
  readonly finished: number;
  readonly expired: number;
  readonly proven: number;
  /** Opened and replayed by the rules engine. */
  readonly replayed: number;
  readonly matching: number;
  readonly mismatched: number;
  /** Opened, but the rules refuse the values. */
  readonly malformed: number;
  readonly unavailable: number;
  readonly fromProof: number;
  readonly fromKeyNetwork: number;
}

export interface DrawStats {
  /** Counts by raw value 0 to 63. */
  readonly players: readonly number[];
  readonly ghosts: readonly number[];
  readonly all: readonly number[];
  /** Counts by coin value 0 to 3. */
  readonly coins: readonly number[];
  /** Each runs only once its cells are expected often enough; see `uniformTest`. */
  readonly tests: {
    readonly all: UniformTest;
    readonly players: UniformTest;
    readonly ghosts: UniformTest;
    readonly coins: UniformTest;
  };
}

export interface RoomStats {
  readonly room: number;
  /** Rooms dealt among the nights replayed. */
  readonly dealt: number;
  /** Over the rooms dealt. */
  readonly anyBolted: Rate;
  readonly aBolted: Rate;
  readonly bBolted: Rate;
  /** Exact chances from the rules. */
  readonly odds: BoltOdds;
  /** The solver's published figure for at least one bolt. */
  readonly solverBolted: number;
  /** Over the rooms the player acted in. */
  readonly stays: Rate;
  readonly solverStays: number;
  /** Over the rooms the player acted in. */
  readonly results: Readonly<Record<RoomResult, number>>;
  /** Chips the room added, over every night replayed (a room never dealt is a pass against nobody). */
  readonly chips: MeanSummary;
  readonly solverChips: number;
}

export interface BoltSummary {
  /** Rooms with at least one bolt, over every room dealt. */
  readonly all: Rate;
  /** The solver's figure over three rooms a night. */
  readonly solver: number;
  /** What the rules expect for the rooms actually dealt here (expired nights deal fewer late rooms); null with none. */
  readonly expected: number | null;
}

export interface CallStats {
  /** Nights replayed. */
  readonly nights: number;
  /** Nights where the last move, and so the call, was sent. */
  readonly sent: number;
  readonly exact: number;
  /** One to four away. */
  readonly near: number;
  readonly miss: number;
  /** Expired before the call was sent: scored as a miss. */
  readonly none: number;
  /** Over the nights with a call. */
  readonly exactRate: Rate;
  /** Exact or near, over the nights with a call. */
  readonly withinNearRate: Rate;
  readonly missRate: Rate;
  /** How far the call was from the number, over the nights with a call. */
  readonly distance: MeanSummary;
  /** Chips the call added (fee included), over every night replayed. */
  readonly chips: MeanSummary;
}

export interface ChipStats {
  /** Net chips a night (owed minus escrow, as the rules give it), over every night replayed. */
  readonly net: MeanSummary;
  /** The same over the nights played to the end. */
  readonly netPlayedOut: MeanSummary;
  /** Sum of every night's net: what the players won together, or lost when negative. */
  readonly total: number;
  /** Chips actually credited: the owed amount of each night whose escrow moved. */
  readonly paid: number;
  /** Nights whose escrow never moved, so they paid nothing. */
  readonly unfunded: number;
}

export type RowStatus = "loading" | "opening" | "in progress" | "finished" | "expired" | "unavailable" | "malformed";

/** One line of the table of every night. */
export interface NightRow {
  readonly id: bigint;
  readonly status: RowStatus;
  readonly proven: boolean | null;
  readonly player: Address | null;
  /** Raw, 0 to 63. */
  readonly number: number | null;
  /** Per room: ghosts that bolted (0 to 2), or null for a room never dealt. */
  readonly bolts: readonly (number | null)[] | null;
  /** Per room: the choice sent, or null when none was (an expired night). */
  readonly choices: readonly (Choice | null)[] | null;
  readonly call: CallOutcome | null;
  readonly net: number | null;
  readonly paid: number | null;
  readonly matches: boolean | null;
  readonly source: ValuesSource | null;
  readonly proofTx: Hex | null;
  readonly note: string | null;
}

export interface NightStats {
  readonly counts: Counts;
  readonly draws: DrawStats;
  readonly rooms: readonly RoomStats[];
  readonly bolts: BoltSummary;
  readonly calls: CallStats;
  readonly chips: ChipStats;
  /** Newest night first. */
  readonly rows: readonly NightRow[];
}

/** Every figure of the stats page from the records loaded so far, in id order. */
export function computeStats(records: readonly NightRecord[]): NightStats {
  const interpreted = records.map((record) => (record.kind === "open" ? interpretNight(record) : record));
  const played = interpreted.filter((entry): entry is PlayedNight => entry.kind === "played");
  return {
    counts: countNights(interpreted),
    draws: drawStats(played),
    rooms: roomStats(played),
    bolts: boltSummary(played),
    calls: callStats(played),
    chips: chipStats(played),
    rows: interpreted.map(rowOf).reverse(),
  };
}

type Interpreted = Exclude<NightRecord, OpenRecord> | PlayedNight | MalformedNight;

function factsOf(entry: Interpreted): NightFacts | null {
  return entry.kind === "pending" ? null : entry.facts;
}

export function countNights(interpreted: readonly Interpreted[]): Counts {
  const facts = interpreted.map(factsOf).filter((known): known is NightFacts => known !== null);
  const played = interpreted.filter((entry): entry is PlayedNight => entry.kind === "played");
  const opened = interpreted.filter((entry) => entry.kind === "played" || entry.kind === "malformed");
  return {
    played: interpreted.length,
    factsRead: interpreted.filter((entry) => entry.kind !== "pending").length,
    loaded: interpreted.filter((entry) => entry.kind !== "pending" && entry.kind !== "opening").length,
    inProgress: interpreted.filter((entry) => entry.kind === "live").length,
    finished: facts.filter((known) => known.finished).length,
    expired: facts.filter((known) => known.expired).length,
    proven: facts.filter((known) => known.proven).length,
    replayed: played.length,
    matching: played.filter((night) => night.matches).length,
    mismatched: played.filter((night) => !night.matches).length,
    malformed: interpreted.filter((entry) => entry.kind === "malformed").length,
    unavailable: interpreted.filter((entry) => entry.kind === "unavailable").length,
    fromProof: opened.filter((entry) => "source" in entry && entry.source === "proof").length,
    fromKeyNetwork: opened.filter((entry) => "source" in entry && entry.source === "keyNetwork").length,
  };
}

/**
 * With too few draws to test the 64 numbers one by one, they are tested as 8 groups of 8 (1 to 8, 9 to
 * 16, and so on), which needs 40 draws instead of 320.
 */
export const NUMBER_GROUPS = 8;

/** Every number drawn (the players' and every dealt ghost's) and every coin, with chi-square tests. */
export function drawStats(played: readonly PlayedNight[]): DrawStats {
  const players = new Array<number>(NUMBER_COUNT).fill(0);
  const ghosts = new Array<number>(NUMBER_COUNT).fill(0);
  const coins = new Array<number>(COIN_COUNT).fill(0);
  const bump = (counts: number[], value: number) => {
    counts[value] = (counts[value] ?? 0) + 1;
  };
  for (const night of played) {
    bump(players, night.revealed.number);
    for (const deal of night.revealed.deals) {
      bump(ghosts, deal.ghostA);
      bump(ghosts, deal.ghostB);
      bump(coins, deal.coinA);
      bump(coins, deal.coinB);
    }
  }
  const all = players.map((count, value) => count + (ghosts[value] ?? 0));
  return {
    players,
    ghosts,
    all,
    coins,
    tests: {
      all: uniformTest(all, NUMBER_GROUPS),
      players: uniformTest(players, NUMBER_GROUPS),
      ghosts: uniformTest(ghosts, NUMBER_GROUPS),
      // Four coin values are too few to pool.
      coins: uniformTest(coins),
    },
  };
}

export function roomStats(played: readonly PlayedNight[]): RoomStats[] {
  const rooms: RoomStats[] = [];
  for (let room = 0; room < ROOM_COUNT; room += 1) {
    const lines = played.map((night) => night.replay.rooms[room]).filter((line) => line !== undefined);
    const dealt = lines.filter((line) => line.dealt);
    const acted = lines.filter((line) => line.dealt && !line.expired);
    const results: Record<RoomResult, number> = { won: 0, tied: 0, lost: 0, passed: 0 };
    for (const line of acted) results[line.result] += 1;
    const solver = SOLVER_ROOMS[room as 0 | 1 | 2];
    rooms.push({
      room,
      dealt: dealt.length,
      anyBolted: rateOf(dealt.filter((line) => line.boltA || line.boltB).length, dealt.length),
      aBolted: rateOf(dealt.filter((line) => line.boltA).length, dealt.length),
      bBolted: rateOf(dealt.filter((line) => line.boltB).length, dealt.length),
      odds: ODDS[room] ?? { a: 0, b: 0, any: 0 },
      solverBolted: SOLVER_BOLT_RATE[room as 0 | 1 | 2],
      stays: rateOf(acted.filter((line) => line.choice === "stay").length, acted.length),
      solverStays: solver.stays,
      results,
      chips: summarizeMean(lines.map((line) => line.delta)),
      solverChips: solver.chips,
    });
  }
  return rooms;
}

export function boltSummary(played: readonly PlayedNight[]): BoltSummary {
  let dealt = 0;
  let bolted = 0;
  let expected = 0;
  for (const night of played) {
    for (const line of night.replay.rooms) {
      if (!line.dealt) continue;
      dealt += 1;
      if (line.boltA || line.boltB) bolted += 1;
      expected += ODDS[line.room]?.any ?? 0;
    }
  }
  return { all: rateOf(bolted, dealt), solver: SOLVER_BOLT_RATE_ALL, expected: dealt === 0 ? null : expected / dealt };
}

export function callStats(played: readonly PlayedNight[]): CallStats {
  const counts = { exact: 0, near: 0, miss: 0, none: 0 };
  const distances: number[] = [];
  for (const night of played) {
    const { call } = night.replay;
    counts[call.result] += 1;
    if (call.call !== null) distances.push(Math.abs(call.call - night.revealed.number));
  }
  const sent = counts.exact + counts.near + counts.miss;
  return {
    nights: played.length,
    sent,
    ...counts,
    exactRate: rateOf(counts.exact, sent),
    withinNearRate: rateOf(counts.exact + counts.near, sent),
    missRate: rateOf(counts.miss, sent),
    distance: summarizeMean(distances),
    chips: summarizeMean(played.map((night) => night.replay.call.delta)),
  };
}

export function chipStats(played: readonly PlayedNight[]): ChipStats {
  const nets = played.map((night) => night.replay.net);
  return {
    net: summarizeMean(nets),
    netPlayedOut: summarizeMean(played.filter((night) => !night.replay.expired).map((night) => night.replay.net)),
    total: nets.reduce((total, net) => total + net, 0),
    paid: played.reduce((total, night) => total + (night.funded ? night.openedOwed : 0), 0),
    unfunded: played.filter((night) => !night.funded).length,
  };
}

const EMPTY_ROW = {
  proven: null,
  player: null,
  number: null,
  bolts: null,
  choices: null,
  call: null,
  net: null,
  paid: null,
  matches: null,
  source: null,
  proofTx: null,
  note: null,
} as const;

export function rowOf(entry: Interpreted): NightRow {
  switch (entry.kind) {
    case "pending":
      return { ...EMPTY_ROW, id: entry.id, status: "loading" };
    case "live":
      return { ...EMPTY_ROW, id: entry.id, status: "in progress", proven: false, player: entry.facts.player };
    case "opening":
      return { ...EMPTY_ROW, id: entry.id, status: "opening", proven: entry.facts.proven, player: entry.facts.player };
    case "unavailable":
      return {
        ...EMPTY_ROW,
        id: entry.id,
        status: "unavailable",
        proven: entry.facts?.proven ?? null,
        player: entry.facts?.player ?? null,
        note: entry.reason,
      };
    case "malformed":
      return {
        ...EMPTY_ROW,
        id: entry.id,
        status: "malformed",
        proven: entry.facts.proven,
        player: entry.facts.player,
        source: entry.source,
        proofTx: entry.proofTx,
        note: `The rules refuse the opened values: ${entry.error}`,
      };
    case "played":
      return playedRow(entry);
  }
}

function playedRow(night: PlayedNight): NightRow {
  const { facts, replay } = night;
  const mismatch = night.matches
    ? null
    : `Mismatch: the replay gives ${replay.owed} chips owed; the contract opened ${night.openedOwed}` +
      (facts.proven ? ` and recorded ${facts.owed}.` : ".");
  return {
    id: night.id,
    status: facts.expired ? "expired" : "finished",
    proven: facts.proven,
    player: facts.player,
    number: night.revealed.number,
    bolts: replay.rooms.map((line) => (line.dealt ? Number(line.boltA) + Number(line.boltB) : null)),
    choices: replay.rooms.map((line) => (line.expired ? null : line.choice)),
    call: replay.call,
    net: replay.net,
    paid: night.funded ? night.openedOwed : 0,
    matches: night.matches,
    source: night.source,
    proofTx: night.proofTx,
    note: mismatch ?? night.fallbackReason,
  };
}
