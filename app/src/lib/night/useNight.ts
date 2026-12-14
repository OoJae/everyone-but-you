"use client";

/**
 * `useNight` runs one night on any `NightDriver` as a small state machine and derives everything the
 * screens show: the rooms seen so far, the running chip tally, and the player's exact belief about their
 * own number from the rules engine.
 *
 *   idle ─start─▶ entering ─▶ room ─act─▶ acting ─▶ room (with an outcome) ─advance─▶ room … ─▶ flipping ─▶ done
 *                     └──────────────────────────┴── any failure ─▶ error ─retry─▶ the step that failed
 *
 * A room in the `room` phase either waits for the player's choice (`outcome` is null) or shows the result
 * the player just received (`outcome` is set) until `advance()` deals the next room on screen or, after the
 * last room, flips the note.
 *
 * The pure helpers below the hook (`summarizeBelief`, `stayOdds`, `callValues`, `tallyOf`) carry the
 * arithmetic, so the screens only lay things out.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import {
  ANTE,
  ESCROW,
  GHOST_COUNT,
  NUMBER_COUNT,
  ROOM_COUNT,
  RULES,
  STAY,
  belief,
  normalize,
  replayNight,
  scoreCall,
  type Choice,
  type NightReplay,
  type RoomObservation,
  type RoomResult,
} from "@rules";
import type { ActView, FlipView, NightDriver, NightStage, RoomView } from "./types.ts";

// ---------------------------------------------------------------------------
// Optional driver capabilities
// ---------------------------------------------------------------------------

/** A ciphertext handle, as a 0x-prefixed 32-byte hex string. */
export type Handle = `0x${string}`;

/** The handles behind one room's values. `result` is null until the player has acted. */
export interface RoomHandles {
  readonly ghostA: Handle;
  readonly ghostB: Handle;
  readonly boltA: Handle;
  readonly boltB: Handle;
  readonly result: Handle | null;
}

/** The handles of a night so far, for the "what the chain sees" view. */
export interface HandleBook {
  /** True for practice mode's stand-in handles, which encrypt nothing. */
  readonly simulated: boolean;
  /** The player's number. Nobody is on its access list until the flip. */
  readonly number: Handle | null;
  /** One entry per room dealt so far. */
  readonly rooms: readonly RoomHandles[];
}

/** A driver that can show the handles behind what the player sees. Optional. */
export interface HandleSource {
  handles(): HandleBook | null;
}

/** What happened when the player asked to read their own number. */
export interface MirrorAnswer {
  /** Always true while a night is in progress: the rule is that the wearer cannot read it. */
  readonly refused: boolean;
  /** The refusal as the key network or the contract worded it. */
  readonly reason: string;
}

/**
 * A driver that can actually try to decrypt the player's own number, to show the refusal for real.
 * Optional: without it the screens show the rule instead.
 */
export interface MirrorSource {
  mirror(): Promise<MirrorAnswer>;
}

/**
 * A driver that can continue a night begun before this page loaded (a reload) says what was already
 * played, so the read can include those rooms. Optional: without it a resumed night is read from the
 * room it resumes at.
 */
export interface ResumeSource {
  /** Every room of the current night dealt so far, oldest first, with the choice and result once acted. */
  played(): readonly PlayedRoom[];
}

export function hasHandles(driver: NightDriver | null): driver is NightDriver & HandleSource {
  return driver !== null && typeof (driver as Partial<HandleSource>).handles === "function";
}

export function hasMirror(driver: NightDriver | null): driver is NightDriver & MirrorSource {
  return driver !== null && typeof (driver as Partial<MirrorSource>).mirror === "function";
}

export function hasPlayed(driver: NightDriver | null): driver is NightDriver & ResumeSource {
  return driver !== null && typeof (driver as Partial<ResumeSource>).played === "function";
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export type NightPhase = "idle" | "entering" | "room" | "acting" | "flipping" | "done" | "error";

/** A room as the player knows it: the deal, then their choice, call and result once acted. */
export interface PlayedRoom {
  readonly view: RoomView;
  readonly choice?: Choice;
  /** Raw 0 to 63. */
  readonly call?: number;
  readonly result?: RoomResult;
}

type Step = "enter" | "act" | "flip";

interface State {
  readonly phase: NightPhase;
  readonly stage: NightStage | null;
  /** Rooms by number, including one dealt but not yet on screen. A resumed night may lack early rooms. */
  readonly rooms: readonly (PlayedRoom | undefined)[];
  /** The first room the player has on screen: 0, or the room a night without `played()` resumed at. */
  readonly first: number;
  /** The room on the table, or null before the night. */
  readonly current: number | null;
  /** The result the player just received, shown until `advance()`. */
  readonly outcome: ActView | null;
  /** The sealed choice on its way, while acting. */
  readonly pending: { readonly choice: Choice; readonly call: number } | null;
  readonly flip: FlipView | null;
  readonly handles: HandleBook | null;
  readonly error: string | null;
  /** The step that failed, so `retry()` can run it again. */
  readonly failed: { readonly step: Step; readonly choice?: Choice; readonly call?: number } | null;
}

const INITIAL: State = {
  phase: "idle",
  stage: null,
  rooms: [],
  first: 0,
  current: null,
  outcome: null,
  pending: null,
  flip: null,
  handles: null,
  error: null,
  failed: null,
};

export interface NightController {
  readonly mode: NightDriver["mode"] | null;
  readonly phase: NightPhase;
  /** What the driver is waiting on, while entering, acting or flipping. */
  readonly stage: NightStage | null;
  /** The rooms on screen so far, oldest first. */
  readonly rooms: readonly PlayedRoom[];
  /** True when the night resumed after a reload and the rooms before `rooms[0]` are not known here. */
  readonly partial: boolean;
  /** The room on the table. */
  readonly current: PlayedRoom | null;
  /** The result just received, until `advance()`. */
  readonly outcome: ActView | null;
  readonly pending: { readonly choice: Choice; readonly call: number } | null;
  readonly flip: FlipView | null;
  /** The night recomputed in this browser from the opened values. */
  readonly replay: NightReplay | null;
  /** True when the recomputed `owed` equals the opened one. Null before the flip. */
  readonly matches: boolean | null;
  readonly handles: HandleBook | null;
  readonly error: string | null;
  /** The player's belief about their own number, from what is on screen. */
  readonly belief: BeliefView;
  /** The odds of staying in the room on the table, while the choice is open. */
  readonly odds: StayOdds | null;
  /** The expected value of every possible call. */
  readonly calls: CallValues;
  readonly tally: Tally;
  readonly isLastRoom: boolean;
  start(): void;
  act(choice: Choice, call: number): void;
  advance(): void;
  retry(): void;
}

/**
 * Runs a night on `driver`. Pass null while a driver is not ready: every action is then a no-op. To play
 * another night, remount the component that calls the hook.
 */
export function useNight(driver: NightDriver | null): NightController {
  const [state, setState] = useState<State>(INITIAL);
  const busy = useRef(false);

  const onStage = useCallback((stage: NightStage) => {
    setState((s) => ({ ...s, stage }));
  }, []);

  const handlesOf = useCallback((): HandleBook | null => (hasHandles(driver) ? driver.handles() : null), [driver]);

  const fail = useCallback((step: State["failed"], error: unknown) => {
    setState((s) => ({
      ...s,
      phase: "error",
      stage: null,
      pending: null,
      error: messageOf(error),
      failed: step,
    }));
  }, []);

  const runEnter = useCallback(async () => {
    if (driver === null || busy.current) return;
    busy.current = true;
    setState((s) => ({ ...s, phase: "entering", stage: null, error: null, failed: null }));
    try {
      const view = await driver.enter(onStage);
      const { rooms, first } = roomsAtEntry(driver, view);
      setState((s) => ({
        ...s,
        phase: "room",
        stage: null,
        rooms,
        first,
        current: view.room,
        outcome: null,
        handles: handlesOf(),
      }));
    } catch (error) {
      fail({ step: "enter" }, error);
    } finally {
      busy.current = false;
    }
  }, [driver, onStage, handlesOf, fail]);

  const runFlip = useCallback(async () => {
    if (driver === null || busy.current) return;
    busy.current = true;
    setState((s) => ({ ...s, phase: "flipping", stage: null, error: null, failed: null }));
    try {
      const flip = await driver.flip(onStage);
      setState((s) => ({ ...s, phase: "done", stage: null, outcome: null, flip, handles: handlesOf() }));
    } catch (error) {
      fail({ step: "flip" }, error);
    } finally {
      busy.current = false;
    }
  }, [driver, onStage, handlesOf, fail]);

  const runAct = useCallback(
    async (choice: Choice, call: number) => {
      if (driver === null || busy.current) return;
      busy.current = true;
      setState((s) => ({ ...s, phase: "acting", stage: null, pending: { choice, call }, error: null, failed: null }));
      try {
        const done = await driver.act(choice, call, onStage);
        setState((s) => {
          const rooms = [...s.rooms];
          const played = rooms[done.room];
          if (played !== undefined) rooms[done.room] = { ...played, choice: done.choice, call, result: done.result };
          if (done.next !== null) rooms[done.next.room] = { view: done.next };
          return { ...s, phase: "room", stage: null, rooms, pending: null, outcome: done, handles: handlesOf() };
        });
      } catch (error) {
        fail({ step: "act", choice, call }, error);
      } finally {
        busy.current = false;
      }
    },
    [driver, onStage, handlesOf, fail],
  );

  const start = useCallback(() => {
    if (state.phase === "idle") void runEnter();
  }, [state.phase, runEnter]);

  const act = useCallback(
    (choice: Choice, call: number) => {
      if (state.phase === "room" && state.outcome === null) void runAct(choice, clampCall(call));
    },
    [state.phase, state.outcome, runAct],
  );

  const advance = useCallback(() => {
    if (state.phase !== "room" || state.outcome === null) return;
    const next = state.outcome.next;
    if (next === null) {
      void runFlip();
      return;
    }
    setState((s) => ({ ...s, current: next.room, outcome: null }));
  }, [state.phase, state.outcome, runFlip]);

  const retry = useCallback(() => {
    const failed = state.failed;
    if (state.phase !== "error" || failed === null) return;
    if (failed.step === "enter") void runEnter();
    else if (failed.step === "flip") void runFlip();
    else if (failed.choice !== undefined && failed.call !== undefined) {
      // Back to the room so `runAct` sees the choice as open, then send it again.
      setState((s) => ({ ...s, phase: "room", outcome: null }));
      void runAct(failed.choice, failed.call);
    }
  }, [state.phase, state.failed, runEnter, runFlip, runAct]);

  // What is on screen: every room from the first known one up to the one on the table.
  const shown = useMemo(
    () => (state.current === null ? [] : contiguous(state.rooms.slice(state.first, state.current + 1))),
    [state.rooms, state.first, state.current],
  );
  const current = state.current === null ? null : (state.rooms[state.current] ?? null);

  const beliefView = useMemo(() => beliefOf(observationsOf(shown), state.first), [shown, state.first]);
  const tally = useMemo(() => tallyOf(shown), [shown]);
  const odds = useMemo(
    () =>
      current !== null && current.result === undefined
        ? stayOdds(beliefView.probabilities, current.view, tally.carry)
        : null,
    [current, beliefView, tally.carry],
  );
  const calls = useMemo(() => callValues(beliefView.probabilities), [beliefView]);
  const replay = useMemo(() => (state.flip === null ? null : safeReplay(state.flip)), [state.flip]);
  const matches = state.flip === null || replay === null ? null : replay.owed === state.flip.owed;

  return {
    mode: driver?.mode ?? null,
    phase: state.phase,
    stage: state.stage,
    rooms: shown,
    partial: state.first > 0,
    current,
    outcome: state.outcome,
    pending: state.pending,
    flip: state.flip,
    replay,
    matches,
    handles: state.handles,
    error: state.error,
    belief: beliefView,
    odds,
    calls,
    tally,
    isLastRoom: state.current === ROOM_COUNT - 1,
    start,
    act,
    advance,
    retry,
  };
}

/**
 * The rooms known when a night is entered. A fresh night starts at room 0. A night resumed at a later room
 * takes its earlier rooms from the driver's `played()` when it has one, and otherwise starts the read at
 * the room it resumed at.
 */
function roomsAtEntry(driver: NightDriver, view: RoomView): { rooms: (PlayedRoom | undefined)[]; first: number } {
  if (view.room === 0) return { rooms: [{ view }], first: 0 };
  if (hasPlayed(driver)) {
    const played = driver.played();
    const complete = played.length > view.room && played.every((room, index) => room.view.room === index);
    if (complete) return { rooms: [...played.slice(0, view.room), { view }], first: 0 };
  }
  const rooms: (PlayedRoom | undefined)[] = [];
  rooms[view.room] = { view };
  return { rooms, first: view.room };
}

/** The leading run of known rooms. */
function contiguous(rooms: readonly (PlayedRoom | undefined)[]): PlayedRoom[] {
  const run: PlayedRoom[] = [];
  for (const room of rooms) {
    if (room === undefined) break;
    run.push(room);
  }
  return run;
}

function safeReplay(flip: FlipView): NightReplay | null {
  try {
    return replayNight(flip.revealed);
  } catch {
    return null;
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return typeof error === "string" && error !== "" ? error : "Something went wrong.";
}

function clampCall(call: number): number {
  if (!Number.isFinite(call)) return 0;
  return Math.min(NUMBER_COUNT - 1, Math.max(0, Math.round(call)));
}

// ---------------------------------------------------------------------------
// What the player has seen, and what it says
// ---------------------------------------------------------------------------

/** The rules engine's observations for the rooms on screen, oldest first. */
export function observationsOf(rooms: readonly PlayedRoom[]): RoomObservation[] {
  return rooms.map(({ view, choice, result }) => ({
    ghostA: view.ghostA,
    ghostB: view.ghostB,
    boltA: view.boltA,
    boltB: view.boltB,
    ...(choice === undefined ? {} : { choice }),
    ...(result === undefined ? {} : { result }),
  }));
}

export interface BeliefView {
  /** The engine's whole-number weights, one per raw number. */
  readonly weights: readonly number[];
  /** The same as probabilities that sum to 1. */
  readonly probabilities: readonly number[];
  readonly summary: BeliefSummary;
}

/**
 * The belief from observations of consecutive rooms starting at `firstRoom` (0 unless a night resumed
 * without its earlier rooms): the rules engine weighs each observation with its own room's nerves.
 */
export function beliefOf(observations: readonly RoomObservation[], firstRoom = 0): BeliefView {
  const rules = firstRoom === 0 ? RULES : { ...RULES, nerve: RULES.nerve.slice(firstRoom) };
  const weights = belief(observations, rules);
  const probabilities = normalize(weights);
  return { weights, probabilities, summary: summarizeBelief(probabilities) };
}

/** The share of belief the "likely range" covers. */
export const LIKELY_MASS = 0.8;

/** A likely range this wide or wider is no read at all, and the words say so. */
const WIDE_RANGE = 40;

export interface BeliefSummary {
  /** The narrowest run of numbers holding at least `LIKELY_MASS` of the belief, raw. */
  readonly low: number;
  readonly high: number;
  /** The belief inside that run. */
  readonly mass: number;
  /** The single most likely number, raw (the lowest, when several tie), and its probability. */
  readonly mode: number;
  readonly modeChance: number;
  /** How many numbers share that top probability, and the lowest and highest of them, raw. */
  readonly modeCount: number;
  readonly modeLow: number;
  readonly modeHigh: number;
  /** How many numbers are still possible at all. */
  readonly possible: number;
  /** The range in a few words, on the shown scale: "probably 38 to 52". */
  readonly words: string;
}

/** Describes a belief in the words the gauge uses. Works on any probabilities over 0 to 63. */
export function summarizeBelief(probabilities: readonly number[]): BeliefSummary {
  const p = (n: number) => probabilities[n] ?? 0;
  let mode = 0;
  let possible = 0;
  let lowest = NUMBER_COUNT - 1;
  let highest = 0;
  for (let n = 0; n < NUMBER_COUNT; n++) {
    if (p(n) > p(mode)) mode = n;
    if (p(n) > 0) {
      possible++;
      lowest = Math.min(lowest, n);
      highest = Math.max(highest, n);
    }
  }

  if (possible === 0) {
    return {
      low: 0,
      high: NUMBER_COUNT - 1,
      mass: 0,
      mode: 0,
      modeChance: 0,
      modeCount: 0,
      modeLow: 0,
      modeHigh: 0,
      possible,
      words: "no number fits what you saw",
    };
  }

  // Every number that ties the mode, within rounding: a flat stretch of belief has no single peak.
  const top = p(mode);
  let modeCount = 0;
  let modeLow = mode;
  let modeHigh = mode;
  for (let n = 0; n < NUMBER_COUNT; n++) {
    if (Math.abs(p(n) - top) <= top * 1e-9) {
      modeCount++;
      modeLow = Math.min(modeLow, n);
      modeHigh = Math.max(modeHigh, n);
    }
  }

  // Narrowest window with enough mass; ties go to the window with more mass.
  let best = { low: 0, high: NUMBER_COUNT - 1, mass: 1 };
  for (let low = 0; low < NUMBER_COUNT; low++) {
    let mass = 0;
    for (let high = low; high < NUMBER_COUNT; high++) {
      mass += p(high);
      if (mass >= LIKELY_MASS - 1e-9) {
        const width = high - low;
        const bestWidth = best.high - best.low;
        if (width < bestWidth || (width === bestWidth && mass > best.mass)) best = { low, high, mass };
        break;
      }
    }
  }

  const shown = (n: number) => n + 1;
  let words: string;
  if (possible === 1) words = `certainly ${shown(mode)}`;
  else if (best.low === best.high) words = `almost surely ${shown(best.low)}`;
  else if (best.high - best.low >= WIDE_RANGE) words = `anything from ${shown(lowest)} to ${shown(highest)}`;
  else words = `probably ${shown(best.low)} to ${shown(best.high)}`;

  return { ...best, mode, modeChance: top, modeCount, modeLow, modeHigh, possible, words };
}

/** The top of a belief, as the gauge words it. */
export type BeliefPeak =
  /** Nothing stands out: the top is no likelier than half again an even share of what is possible. */
  | { readonly kind: "flat" }
  /** One number is the likeliest. Raw. */
  | { readonly kind: "one"; readonly number: number }
  /** A run of consecutive numbers ties for the top. Raw. */
  | { readonly kind: "run"; readonly low: number; readonly high: number }
  /** Numbers that are not consecutive tie for the top. */
  | { readonly kind: "spread"; readonly count: number };

/**
 * What the gauge may honestly name as most likely. When several numbers share the top probability,
 * naming one of them (the lowest, by the tie-break) would only mislead, so the tie is named instead.
 */
export function peakOf(summary: BeliefSummary): BeliefPeak {
  if (summary.possible === 0 || summary.modeChance < 1.5 / summary.possible) return { kind: "flat" };
  if (summary.modeCount <= 1) return { kind: "one", number: summary.mode };
  if (summary.modeHigh - summary.modeLow + 1 === summary.modeCount) {
    return { kind: "run", low: summary.modeLow, high: summary.modeHigh };
  }
  return { kind: "spread", count: summary.modeCount };
}

export interface StayOdds {
  readonly won: number;
  readonly tied: number;
  readonly lost: number;
  /** Ghosts still at the table. */
  readonly holders: number;
  /** The highest number among them, raw, or null when both bolted. */
  readonly best: number | null;
  /** Chips a win adds: both ghosts' antes, every holder's stay and the carry. */
  readonly winGain: number;
  /** Chips a loss costs: the ante and the stay. */
  readonly loseCost: number;
  /** Chips a pass costs: the ante. */
  readonly passCost: number;
  /** Expected chips from staying in this room alone, on the current belief. */
  readonly stayValue: number;
}

/**
 * The odds of staying in a room against the ghosts that held, on a belief. The room's own bolts must
 * already be in the belief. The payouts are the room table in docs/RULES.md.
 */
export function stayOdds(probabilities: readonly number[], view: RoomView, carry: number): StayOdds {
  const holdA = !view.boltA;
  const holdB = !view.boltB;
  const holders = (holdA ? 1 : 0) + (holdB ? 1 : 0);
  const best = holders === 0 ? null : Math.max(holdA ? view.ghostA : -1, holdB ? view.ghostB : -1);
  let won = 0;
  let tied = 0;
  let lost = 0;
  for (let n = 0; n < NUMBER_COUNT; n++) {
    const chance = probabilities[n] ?? 0;
    if (best === null || n > best) won += chance;
    else if (n === best) tied += chance;
    else lost += chance;
  }
  const ante = ANTE[view.room] ?? 0;
  const stay = STAY[view.room] ?? 0;
  const winGain = GHOST_COUNT * ante + holders * stay + carry;
  const loseCost = ante + stay;
  return {
    won,
    tied,
    lost,
    holders,
    best,
    winGain,
    loseCost,
    passCost: ante,
    stayValue: won * winGain - lost * loseCost,
  };
}

export interface CallValues {
  /** Expected chips of calling each raw number, fee included. */
  readonly values: readonly number[];
  /** The call with the best expected value, raw. */
  readonly best: number;
}

/** The expected chips of every call on a belief, scored by the rules engine's `scoreCall`. */
export function callValues(probabilities: readonly number[]): CallValues {
  const values: number[] = [];
  let best = 0;
  for (let call = 0; call < NUMBER_COUNT; call++) {
    let value = 0;
    for (let own = 0; own < NUMBER_COUNT; own++) {
      const chance = probabilities[own] ?? 0;
      if (chance > 0) value += chance * scoreCall(own, call).delta;
    }
    values.push(value);
    if (value > (values[best] ?? -Infinity)) best = call;
  }
  return { values, best };
}

export interface Tally {
  /** Chips moved to the table on entry. */
  readonly escrow: number;
  /** Chips won or lost in the rooms with a result so far. The call is scored at the flip. */
  readonly net: number;
  /** Chips rolled over into the room on the table. */
  readonly carry: number;
  /** Each room's change, in order, for rooms with a result. */
  readonly deltas: readonly number[];
}

/**
 * The running chip count from what the player knows: their choices, the room results and who bolted.
 * It follows the room table in docs/RULES.md; the flip replaces it with the rules engine's own replay.
 */
export function tallyOf(rooms: readonly PlayedRoom[]): Tally {
  let carry = 0;
  const deltas: number[] = [];
  for (const { view, choice, result } of rooms) {
    if (choice === undefined || result === undefined) break;
    const ante = ANTE[view.room] ?? 0;
    const stay = STAY[view.room] ?? 0;
    const holders = (view.boltA ? 0 : 1) + (view.boltB ? 0 : 1);
    switch (result) {
      case "passed":
        deltas.push(-ante);
        carry = holders === 0 ? carry + (GHOST_COUNT + 1) * ante : 0;
        break;
      case "won":
        deltas.push(GHOST_COUNT * ante + holders * stay + carry);
        carry = 0;
        break;
      case "tied":
        deltas.push(0);
        break;
      case "lost":
        deltas.push(-(ante + stay));
        carry = 0;
        break;
    }
  }
  return { escrow: ESCROW, net: deltas.reduce((a, b) => a + b, 0), carry, deltas };
}
