"use client";

/**
 * The Night, as the player plays it: the table, the side panel with the reads, the gauge and the choice,
 * the player's own note, the flip and the receipt. Runs on any `NightDriver` through `useNight`.
 *
 * Keyboard: S stay, P pass, Enter to go on, C to switch between what you see and what the chain sees,
 * M for the mirror, ? for the guide. Arrow keys move the call when the gauge has focus.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CALL_EXACT,
  CALL_FEE,
  CALL_NEAR,
  CALL_NEAR_RANGE,
  ESCROW,
  NUMBER_COUNT,
  ROOM_COUNT,
  type CallOutcome,
  type Choice,
} from "@rules";
import type { NightDriver } from "../../lib/night/types.ts";
import { escrowNote } from "../../lib/payback.ts";
import {
  beliefOf,
  callValues,
  hasMirror,
  observationsOf,
  useNight,
  type BeliefView,
  type NightController,
} from "../../lib/night/useNight.ts";
import { nightCheer } from "../../lib/cheer.ts";
import { CallStamp } from "./CallStamp.tsx";
import { ShareBar } from "../share/ShareBar.tsx";
import { CoachMarks, COACH_STEPS, guideWanted } from "./CoachMarks.tsx";
import { roomProfile, ROOMS, shown, signed, percent } from "./cast.ts";
import { Gauge } from "./Gauge.tsx";
import { PlayerNote, type Lens } from "./Notes.tsx";
import { readGhost, readResult } from "./reads.ts";
import { Receipt } from "./Receipt.tsx";
import { Scene } from "./Scene.tsx";
import { StageLine } from "./StageLine.tsx";

interface NightTableProps {
  readonly driver: NightDriver;
  /** Starts a fresh night: the parent remounts the table. */
  readonly onAgain: () => void;
}

/** The beat between the deal and the ghosts' reactions. */
const REACTION_MS = 1100;

const MIRROR_RULE =
  "Refused. Your number's access list is empty until the night ends: no account may decrypt it, yours included. Read it in the ghosts instead.";

/** The mirror's card: the rule, and what the key network said when it was really asked. */
interface MirrorView {
  readonly detail: string | null;
  /** True while a real decryption request is out. */
  readonly asking: boolean;
  /** Shakes the note for a moment after the refusal. */
  readonly shaking: boolean;
}

export function NightTable({ driver, onAgain }: NightTableProps) {
  const night = useNight(driver);
  const reducedMotion = useReducedMotion();
  const [lens, setLens] = useState<Lens>("player");
  const [picked, setPicked] = useState<{ room: number; call: number } | null>(null);
  /** The room whose ghosts have visibly reacted. Tracked by room so a new deal never inherits the last one's. */
  const [reactedRoom, setReactedRoom] = useState<number | null>(null);
  const [coach, setCoach] = useState<number | null>(null);
  const [mirror, setMirror] = useState<MirrorView | null>(null);
  const receipt = useRef<HTMLDivElement>(null);

  const { phase, current, outcome } = night;
  const roomIndex = current?.view.room ?? 0;
  const profile = roomProfile(roomIndex);
  const choosing = phase === "room" && outcome === null && current !== null;

  // The beat after a deal: ghosts sit down, then the bolters flee.
  const dealtRoom = current === null ? null : current.view.room;
  const reacted = dealtRoom !== null && reactedRoom === dealtRoom;
  useEffect(() => {
    if (dealtRoom === null) return;
    const timer = setTimeout(() => setReactedRoom(dealtRoom), reducedMotion ? 0 : REACTION_MS);
    return () => clearTimeout(timer);
  }, [dealtRoom, reducedMotion]);

  // Until the ghosts have visibly reacted, the read leaves this room's bolts out, so the gauge moves when
  // they flee or hold rather than before.
  const shownRooms = night.rooms;
  const prior = useMemo(
    () => beliefOf(observationsOf(shownRooms.slice(0, -1)), shownRooms[0]?.view.room ?? 0),
    [shownRooms],
  );
  const waitingForReaction = choosing && !reacted;
  const priorBest = useMemo(() => callValues(prior.probabilities).best, [prior]);
  const read: BeliefView = waitingForReaction ? prior : night.belief;
  const bestCall = waitingForReaction ? priorBest : night.calls.best;
  // Every move seals a call, because the contract takes one each room. Only the last room's counts, and
  // only there may the player move it; elsewhere it is the read's best guess, kept for the record.
  const chosen = picked !== null && picked.room === roomIndex;
  const call = chosen ? picked.call : bestCall;

  // The guide opens once, on the first room of a first night, after the ghosts have reacted.
  const guideChecked = useRef(false);
  useEffect(() => {
    if (guideChecked.current || !reacted || dealtRoom !== 0 || phase !== "room") return;
    guideChecked.current = true;
    if (guideWanted()) setCoach(0);
  }, [reacted, dealtRoom, phase]);

  // After the flip: keep a practice record and bring the receipt into view.
  const recorded = useRef(false);
  useEffect(() => {
    if (phase !== "done" || night.flip === null || recorded.current) return;
    recorded.current = true;
    if (night.mode === "practice" && night.replay !== null) recordPractice(night.replay.net, night.replay.call.result === "exact");
    const timer = setTimeout(
      () => receipt.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" }),
      reducedMotion ? 0 : 1600,
    );
    return () => clearTimeout(timer);
  }, [phase, night.flip, night.mode, night.replay, reducedMotion]);

  const choose = useCallback(
    (choice: Choice) => {
      if (!choosing || !reacted) return;
      night.act(choice, call);
    },
    [choosing, reacted, night, call],
  );

  const setCall = useCallback((value: number) => setPicked({ room: roomIndex, call: value }), [roomIndex]);

  // The mirror: the rule at once, then, when the driver can really ask the key network, its actual answer.
  const mirrorAsk = useRef(0);
  const lookInMirror = useCallback(async () => {
    if (phase === "done") return;
    const ask = ++mirrorAsk.current;
    setTimeout(() => setMirror((m) => (m === null ? m : { ...m, shaking: false })), 650);
    if (!hasMirror(driver) || phase === "idle" || phase === "entering") {
      const detail = driver.mode === "practice" ? "On Sepolia this button really asks the key network, and it refuses." : null;
      setMirror({ detail, asking: false, shaking: true });
      return;
    }
    setMirror({ detail: null, asking: true, shaking: true });
    let detail: string;
    try {
      const answer = await driver.mirror();
      detail = answer.refused
        ? `Asked for real, the key network refused: ${answer.reason}`
        : `Asked for real, and answered: ${answer.reason}`;
    } catch (error) {
      detail = `Asked for real; the request failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    // A mirror closed or asked again meanwhile keeps its own state.
    if (mirrorAsk.current === ask) setMirror((m) => (m === null ? m : { ...m, detail, asking: false }));
  }, [driver, phase]);

  // Keyboard play.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || coach !== null) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      const onControl = tag === "BUTTON" || tag === "A";
      switch (event.key.toLowerCase()) {
        case "s":
          choose("stay");
          break;
        case "p":
          choose("pass");
          break;
        case "enter":
        case "n":
          if (onControl && event.key === "Enter") return;
          if (phase === "idle") night.start();
          else if (phase === "room" && outcome !== null) night.advance();
          else return;
          break;
        case "c":
          setLens((l) => (l === "player" ? "chain" : "player"));
          break;
        case "m":
          void lookInMirror();
          break;
        case "?":
          if (phase === "room" || phase === "acting") setCoach(0);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [coach, choose, phase, outcome, night, lookInMirror]);

  const handles = night.handles;
  const roomHandles = handles?.rooms[roomIndex] ?? null;
  // After the flip the header shows what the night settled to, call included.
  const settledNet = phase === "done" && night.flip !== null ? night.flip.owed - ESCROW : null;
  const revealed = phase === "done" && night.flip !== null ? night.flip.revealed.number : null;
  const stamp =
    outcome !== null && current?.result !== undefined
      ? { result: current.result, delta: night.tally.deltas[roomIndex] ?? 0, handle: roomHandles?.result ?? null }
      : null;

  // The stage is the whole viewport under the nav: the room full-bleed, the heads-up line over its top
  // edge, and the ledger (the side panel) docked over its right side, or below it as a sheet on a phone.
  return (
    <div
      className="night night--solo"
      data-phase={phase}
      data-coach={coach === null ? undefined : COACH_STEPS[coach]?.target}
      data-lens={lens}
    >
      <div className="night__stage">
        <header className="night__bar">
          <div className="night__where">
            <p className="eyebrow">
              {night.mode === "chain" ? <span className="badge badge--chain">Sepolia</span> : <span className="badge">Practice</span>}{" "}
              <span className="night__count">
                Room {roomIndex + 1} of {ROOM_COUNT} · ante {profile.ante} · stay {profile.stay}
              </span>
            </p>
            <h1 className="night__room">{profile.name}</h1>
            <ol className="night__rooms" aria-label="Rooms">
              {ROOMS.map((room) => (
                <li
                  key={room.room}
                  data-state={
                    phase === "done" || room.room < roomIndex || (room.room === roomIndex && outcome !== null)
                      ? "done"
                      : room.room === roomIndex && phase !== "idle"
                        ? "current"
                        : "ahead"
                  }
                >
                  <span className="sr-only">{room.name}</span>
                </li>
              ))}
            </ol>
          </div>
          <dl className="night__chips">
            <div>
              <dt>Escrow</dt>
              <dd>{ESCROW}</dd>
            </div>
            <div>
              <dt>{settledNet === null ? "So far" : "Night"}</dt>
              <dd data-sign={Math.sign(settledNet ?? night.tally.net)}>{signed(settledNet ?? night.tally.net)}</dd>
            </div>
            {night.tally.carry > 0 && (
              <div>
                <dt>Carry</dt>
                <dd>{night.tally.carry}</dd>
              </div>
            )}
          </dl>
          <div className="night__tools">
            <div className="lens" role="group" aria-label="Whose view">
              <button type="button" aria-pressed={lens === "player"} onClick={() => setLens("player")}>
                You see
              </button>
              <button type="button" aria-pressed={lens === "chain"} onClick={() => setLens("chain")}>
                Chain sees <kbd>C</kbd>
              </button>
            </div>
            <button
              type="button"
              className="btn btn--icon"
              aria-label="Open the guide"
              title="Guide (?)"
              disabled={!(phase === "room" || phase === "acting")}
              onClick={() => setCoach(0)}
            >
              ?
            </button>
          </div>
        </header>

        <Scene
          room={roomIndex}
          view={current?.view ?? null}
          reacted={reacted}
          lens={lens}
          handles={roomHandles}
          carry={choosing || phase === "acting" ? night.tally.carry : 0}
          stamp={stamp}
          sealed={phase === "acting"}
          overlay={
            lens === "chain" && (
              <p className="lens-note" role="note">
                {handles?.simulated === false
                  ? "What the chain sees: every value at this table is a ciphertext handle. Your key turns the ghosts' handles into numbers in this browser. Your own handle is on nobody's access list."
                  : "What the chain would see: every value is a ciphertext handle. In practice these are stand-ins shaped like Sepolia handles; nothing here is encrypted."}
              </p>
            )
          }
        >
          <div className="you" data-coach-target="note">
            <PlayerNote
              handle={handles?.number ?? null}
              revealed={revealed}
              simulated={handles?.simulated ?? night.mode === "practice"}
              refused={mirror?.shaking ?? false}
              pendingLabel={phase === "idle" || phase === "entering" ? "not drawn yet" : "handle on chain"}
            />
            <button type="button" className="btn btn--mirror" onClick={() => void lookInMirror()} disabled={phase === "done"}>
              {phase === "done" ? "Your note is open" : "Look in the mirror"} {phase !== "done" && <kbd>M</kbd>}
            </button>
            {mirror !== null && phase !== "done" && (
              <div className="mirror" role="alert">
                <div className="mirror__glass" aria-hidden="true">
                  <span>?</span>
                </div>
                <p>{MIRROR_RULE}</p>
                {mirror.asking && <p className="mirror__detail">Asking the key network for it, for real…</p>}
                {mirror.detail !== null && <p className="mirror__detail">{mirror.detail}</p>}
                <button type="button" className="btn btn--quiet" onClick={() => setMirror(null)}>
                  Close
                </button>
              </div>
            )}
          </div>
        </Scene>

        <aside className="night__side" aria-label="Your move">
          <Side
            night={night}
            read={read}
            reacted={reacted}
            lens={lens}
            call={call}
            chosen={chosen}
            setCall={setCall}
            choose={choose}
            onAgain={onAgain}
          />
        </aside>
      </div>

      {phase === "done" && night.flip !== null && (
        <div ref={receipt} className="night__receipt">
          <Receipt flip={night.flip} replay={night.replay} matches={night.matches} rooms={night.rooms} belief={night.belief} />
        </div>
      )}

      {coach !== null && <CoachMarks step={coach} onStep={setCoach} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The side panel, phase by phase
// ---------------------------------------------------------------------------

interface SideProps {
  readonly night: NightController;
  /** The belief on screen: the night's, or the one before this room's bolts while the ghosts are still deciding. */
  readonly read: BeliefView;
  readonly reacted: boolean;
  readonly lens: Lens;
  readonly call: number;
  /** True once the player has moved the call in this room; until then it is the suggestion. */
  readonly chosen: boolean;
  readonly setCall: (call: number) => void;
  readonly choose: (choice: Choice) => void;
  readonly onAgain: () => void;
}

function Side({ night, read, reacted, lens, call, chosen, setCall, choose, onAgain }: SideProps) {
  const { phase, current, outcome, mode } = night;
  const driverMode = mode ?? "practice";

  if (phase === "idle") {
    return (
      <div className="panel panel--intro">
        <p className="eyebrow">Tonight</p>
        <h2 className="panel__title">Three rooms. Two ghosts in each. One number you cannot see.</h2>
        <p>
          A note on your forehead carries a number from 1 to {NUMBER_COUNT}. The ghosts can read it. You can read
          theirs. Watch who loses their nerve, stay or pass, and in the last room name your number.
        </p>
        <p className="panel__fine">
          {ESCROW} chips go on the table when you sit down; that is the most a night can cost.{" "}
          {driverMode === "practice" ? "Practice chips are free." : "On Sepolia they are test cUSDT."}
        </p>
        <div className="panel__dock">
          <button type="button" className="btn btn--gold btn--wide" onClick={night.start} ref={focusQuietly}>
            Take your seat <kbd>Enter</kbd>
          </button>
        </div>
      </div>
    );
  }

  if (phase === "entering" || phase === "acting" || phase === "flipping") {
    const waitingFor = phase === "entering" ? "enter" : phase === "acting" ? "act" : "flip";
    return (
      <div className="panel panel--wait">
        <PrivateNote lens={lens} />
        <StageLine stage={night.stage} waitingFor={waitingFor} mode={driverMode} />
        {night.pending !== null && (
          <p className="sealed">
            {lens === "player" ? (
              <>
                Sealed: <strong>{night.pending.choice}</strong>
                {night.isLastRoom && (
                  <>
                    {" "}
                    · call <strong>{shown(night.pending.call)}</strong>
                  </>
                )}
              </>
            ) : (
              <>Sealed: one ebool and one euint8, encrypted in this browser with a proof</>
            )}
          </p>
        )}
        {phase === "flipping" && <LastResult night={night} />}
        {phase !== "entering" && <Gauge probabilities={night.belief.probabilities} summary={night.belief.summary} compact />}
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="panel panel--error" role="alert">
        <p className="eyebrow">The candle went out</p>
        <h2 className="panel__title">Something went wrong</h2>
        <p className="panel__error">{night.error}</p>
        <div className="panel__row panel__dock">
          <button type="button" className="btn btn--gold" onClick={night.retry}>
            Try again
          </button>
          {driverMode === "chain" && (
            <Link className="btn btn--ghost" href="/night">
              Play practice instead
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (phase === "done") {
    const flip = night.flip;
    const replay = night.replay;
    const record = driverMode === "practice" ? readPractice() : null;
    const cheer = replay !== null && flip !== null ? nightCheer(replay.call, flip.revealed.number) : null;
    return (
      <div className="panel panel--done">
        <p className="eyebrow">The flip</p>
        <h2 className="panel__title">
          You wore {flip === null ? "?" : shown(flip.revealed.number)}.
        </h2>
        {cheer !== null && <CallStamp cheer={cheer} compact />}
        {replay !== null && flip !== null && (
          <p>
            {callLine(replay.call, flip.revealed.number)} {flip.funded ? "Paid back" : "Would have paid back"}{" "}
            <strong>{flip.owed}</strong> ({escrowNote(flip.owed, ESCROW)}){flip.funded ? "." : ", but the escrow never moved, so nothing was paid."}
          </p>
        )}
        {record !== null && record.nights > 0 && (
          <p className="panel__fine">
            Practice record: {record.nights} night{record.nights === 1 ? "" : "s"}, {signed(record.net)} chips,{" "}
            {record.exact} exact call{record.exact === 1 ? "" : "s"}.
          </p>
        )}
        <div className="panel__row panel__dock">
          <button type="button" className="btn btn--gold" onClick={onAgain} ref={focusQuietly}>
            Another night
          </button>
          {flip?.chain != null ? (
            <Link className="btn btn--ghost" href={`/verify/${flip.chain.nightId.toString()}`}>
              Verify on chain
            </Link>
          ) : (
            <Link className="btn btn--ghost" href="/night?mode=chain">
              Play on Sepolia
            </Link>
          )}
        </div>
        {replay !== null && flip !== null && (
          <ShareBar
            game={{ kind: "night", nightId: flip.chain?.nightId ?? null, wore: flip.revealed.number, called: replay.call.call }}
          />
        )}
      </div>
    );
  }

  // phase === "room"
  if (current === null) return null;
  const view = current.view;
  const profile = roomProfile(view.room);

  if (outcome !== null && current.result !== undefined) {
    const delta = night.tally.deltas[view.room] ?? 0;
    const next = outcome.next === null ? null : roomProfile(outcome.next.room);
    return (
      <div className="panel panel--outcome" data-result={current.result}>
        <PrivateNote lens={lens} />
        <p className="eyebrow">{profile.name}</p>
        <h2 className="outcome__word">
          {current.result === "passed" ? "You passed" : `You ${current.result}`}{" "}
          <span className="outcome__delta" data-sign={Math.sign(delta)}>
            {signed(delta)}
          </span>
        </h2>
        <p className="outcome__read">{readResult(view, current.result)}</p>
        <Gauge probabilities={night.belief.probabilities} summary={night.belief.summary} compact />
        <div className="panel__dock">
          <button type="button" className="btn btn--gold btn--wide" onClick={night.advance} ref={focusQuietly}>
            {next === null ? "Flip your note" : `On to ${next.name}`} <kbd>Enter</kbd>
          </button>
        </div>
      </div>
    );
  }

  const odds = reacted ? night.odds : null;
  const last = night.isLastRoom;
  const value = night.calls.values[call] ?? 0;
  return (
    <div className="panel panel--choose">
      <PrivateNote lens={lens} />
      {night.partial && (
        <p className="panel__fine">
          This night was resumed after a reload. The rooms before this one are not on screen, so your read starts here.
        </p>
      )}
      <div className="reads" aria-live="polite">
        {reacted ? (
          (["A", "B"] as const).map((seat) => {
            const read = readGhost(view, seat);
            return (
              <p key={seat} className="read" data-telling={read.telling}>
                {read.text}
              </p>
            );
          })
        ) : (
          <p className="read read--wait">The ghosts look at the table…</p>
        )}
      </div>

      <div className="call" data-coach-target="call" data-last={last}>
        {last && (
          <p className="call__step">
            <span className="call__step-mark" aria-hidden="true">
              ✦
            </span>{" "}
            Last room: name your number. This call counts.
          </p>
        )}
        <Gauge
          probabilities={read.probabilities}
          summary={read.summary}
          call={last ? call : null}
          onCall={last ? setCall : undefined}
          label={last ? "Your call" : "Your number"}
        />
        {last ? (
          <>
            <div className="call__row">
              <div className="stepper" role="group" aria-label="Your call">
                <button type="button" className="btn btn--icon" aria-label="Call one lower" onClick={() => setCall(Math.max(0, call - 1))}>
                  −
                </button>
                <output className="stepper__value" aria-live="polite">
                  {shown(call)}
                </output>
                <button
                  type="button"
                  className="btn btn--icon"
                  aria-label="Call one higher"
                  onClick={() => setCall(Math.min(NUMBER_COUNT - 1, call + 1))}
                >
                  +
                </button>
              </div>
              <p className="call__pick" data-chosen={chosen}>
                {chosen ? (
                  <>Your call. The suggestion was {shown(night.calls.best)}.</>
                ) : (
                  <>
                    <span className="call__tag">Suggested</span> the best call on your read. Tap the strip or use{" "}
                    {"−\u00a0and\u00a0+"} to change it.
                  </>
                )}
              </p>
            </div>
            <p className="call__terms">
              Exact {signed(CALL_EXACT - CALL_FEE)} · within {CALL_NEAR_RANGE} {signed(CALL_NEAR - CALL_FEE)} · else {signed(-CALL_FEE)}
              {reacted && (
                <>
                  <br />
                  This call is worth <strong>{signed(Math.round(value * 10) / 10)}</strong> on your read
                  {call === night.calls.best ? " (your best call)" : ""}.
                </>
              )}
            </p>
          </>
        ) : (
          view.room === night.rooms[0]?.view.room && (
            <p className="call__terms">You name your number in the last room. Only that call counts.</p>
          )
        )}
      </div>

      <div className="act panel__dock" data-coach-target="choice">
        {odds !== null && (
          <p className="act__odds">
            If you stay: <strong>win {percent(odds.won)}</strong> · tie {percent(odds.tied)} · lose {percent(odds.lost)}
            {odds.holders === 0 && " (both fled: the pot is yours)"}
          </p>
        )}
        {last && (
          <p className="act__seal">
            Stay or pass seals your call, <strong>{shown(call)}</strong>, with it.
          </p>
        )}
        <div className="act__buttons">
          <button type="button" className="btn btn--stay" disabled={!reacted} onClick={() => choose("stay")}>
            <span className="btn__big">Stay</span>
            <span className="btn__small">
              {odds === null ? "" : `win ${signed(odds.winGain)} · lose ${signed(-odds.loseCost)}`}
            </span>
            <kbd>S</kbd>
          </button>
          <button type="button" className="btn btn--pass" disabled={!reacted} onClick={() => choose("pass")}>
            <span className="btn__big">Pass</span>
            <span className="btn__small">
              {odds === null ? "" : `${signed(-odds.passCost)}${odds.holders === 0 ? " · antes roll on" : ""}`}
            </span>
            <kbd>P</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** How the call scored, in one sentence. Numbers are raw. */
function callLine(call: CallOutcome, number: number): string {
  if (call.call === null) return "No call was sealed.";
  const off = Math.abs(call.call - number);
  switch (call.result) {
    case "exact":
      return `You named it exactly: ${signed(call.delta)}.`;
    case "near":
      return `You called ${shown(call.call)}, ${off} off: close enough for ${signed(call.delta)}.`;
    case "miss":
      return `You called ${shown(call.call)}, ${off} off: ${signed(call.delta)}.`;
    case "none":
      return "No call was sealed.";
  }
}

/**
 * The last room's result, repeated in the panel while the night opens: on a phone the stamp on the table
 * is above the screen by then.
 */
function LastResult({ night }: { night: NightController }) {
  const room = night.current;
  if (room === null || room.result === undefined) return null;
  const delta = night.tally.deltas[room.view.room] ?? 0;
  return (
    <p className="last-result" data-result={room.result}>
      {roomProfile(room.view.room).name}: <strong>{room.result === "passed" ? "you passed" : `you ${room.result}`}</strong>{" "}
      <span data-sign={Math.sign(delta)}>{signed(delta)}</span>
    </p>
  );
}

/** In the chain's lens: this panel is the player's own, computed from what only their key may decrypt. */
function PrivateNote({ lens }: { lens: Lens }) {
  if (lens !== "chain") return null;
  return (
    <p className="private-note" role="note">
      Only you see this panel. Your browser works it out from values your key alone may decrypt; on chain they
      stay ciphertext.
    </p>
  );
}

/**
 * Focuses the panel's main button as it appears, for keyboard play, without scrolling it into view:
 * `autoFocus` would scroll, and on a phone that pushes the table off the screen.
 */
function focusQuietly(element: HTMLElement | null): void {
  element?.focus({ preventScroll: true });
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

interface PracticeRecord {
  readonly nights: number;
  readonly net: number;
  readonly exact: number;
}

const RECORD_KEY = "eby:practice:v1";

function readPractice(): PracticeRecord {
  try {
    const raw = window.localStorage.getItem(RECORD_KEY);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object") {
      const { nights, net, exact } = parsed as Record<string, unknown>;
      if (typeof nights === "number" && typeof net === "number" && typeof exact === "number") return { nights, net, exact };
    }
  } catch {
    // Unreadable storage counts as no record.
  }
  return { nights: 0, net: 0, exact: 0 };
}

function recordPractice(net: number, exact: boolean): void {
  const record = readPractice();
  try {
    window.localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({ nights: record.nights + 1, net: record.net + net, exact: record.exact + (exact ? 1 : 0) }),
    );
  } catch {
    // Private mode: no record kept.
  }
}
