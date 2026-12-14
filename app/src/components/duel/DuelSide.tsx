"use client";

/**
 * The side panel of one seat, phase by phase: take a seat, invite, play each lap (STAY or PASS, the call
 * on the last lap, Glance and Show), wait for the others with the lap clock, settle, and the flip.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { DUEL } from "@rules/duel";
import { inMask, lapExpired } from "../../lib/duel/facts.ts";
import { inviteUrl, verifyDuelPath, duelPath } from "../../lib/duel/invite.ts";
import { inviteHouse, isHouse, loadHouseStatus } from "../../lib/duel/house.ts";
import { houseRule, potSentence } from "../../lib/duel/lap.ts";
import type { DuelController } from "../../lib/duel/useDuel.ts";
import { escrowNote, pointsNote } from "../../lib/payback.ts";
import { CallStamp } from "../night/CallStamp.tsx";
import { Gauge } from "../night/Gauge.tsx";
import { ShareBar } from "../share/ShareBar.tsx";
import { clock, glanceWords, listWords, seatAccount, seatName, shown, unit } from "./cast.ts";
import styles from "./duel.module.css";
import { DuelStageLine } from "./DuelStageLine.tsx";
import { seatCheer } from "./seatCheer.ts";

export interface DuelSideProps {
  readonly duel: DuelController;
  /** The call on the last lap, raw. */
  readonly call: number;
  readonly setCall: (call: number) => void;
  /** True once the player has moved the call; until then it is the suggestion. */
  readonly callChosen?: boolean;
  /** For a visitor: the unfinished table this guest is already at, if another one. */
  readonly elsewhere?: bigint | null;
  /** Practice: the seats of the table the intro opens. */
  readonly practiceSeats?: number;
  /** Starts a fresh table (practice), or null to link to the lobby. */
  readonly onAgain?: (() => void) | null;
  /** Says what the stake is before a seat is taken on chain. */
  readonly stakedProblem?: string | null;
}

export function DuelSide(props: DuelSideProps) {
  const { duel } = props;
  return (
    <>
      {duel.error !== null && <ErrorBlock duel={duel} />}
      {duel.readError !== null && duel.error === null && (
        <p className={styles.notice} role="status">
          Could not read the table just now; trying again. ({duel.readError})
        </p>
      )}
      <Phase {...props} />
    </>
  );
}

function ErrorBlock({ duel }: { duel: DuelController }) {
  return (
    <div className="panel panel--error" role="alert">
      <p className="eyebrow">The candle went out</p>
      <p className="panel__error">{duel.error}</p>
      <div className="panel__row">
        <button type="button" className="btn btn--gold" onClick={duel.retry} disabled={duel.busy !== null}>
          Try again
        </button>
        <button type="button" className="btn btn--quiet" onClick={duel.dismiss}>
          Dismiss
        </button>
        {duel.mode === "chain" && (
          <Link className="btn btn--ghost" href="/duel/practice">
            Practice instead
          </Link>
        )}
      </div>
    </div>
  );
}

function Phase(props: DuelSideProps) {
  const { duel } = props;
  const { snapshot, busy } = duel;
  const facts = snapshot.facts;

  if (busy !== null && busy !== "flip" && busy !== "glance" && busy !== "show" && busy !== "prove") {
    return (
      <div className="panel panel--wait">
        <DuelStageLine stage={duel.stage} action={busy} mode={duel.mode} />
        <MineLine duel={duel} />
      </div>
    );
  }

  if (facts === null) {
    if (duel.mode === "practice") return <PracticeIntro {...props} />;
    return (
      <div className="panel panel--wait" role="status">
        <p className="eyebrow">The table</p>
        <p>{snapshot.loaded ? "There is no table here." : "Reading the table from the chain…"}</p>
        {!snapshot.loaded && <div className="chain-gate__spinner" aria-hidden="true" />}
      </div>
    );
  }

  if (facts.status === "cancelled") {
    return (
      <div className="panel">
        <p className="eyebrow">Cancelled</p>
        <h2 className="panel__title">This table closed before it filled</h2>
        <p>{facts.staked ? "Every escrow that moved was refunded." : "Nothing was staked at this party table."}</p>
        <div className="panel__row">
          <Link className="btn btn--gold" href="/duel">
            Back to the Duel
          </Link>
        </div>
      </div>
    );
  }

  if (snapshot.me === null) return <Visitor {...props} />;
  if (facts.status === "filling") return <Filling {...props} />;
  if (facts.status === "playing") return <Playing {...props} />;
  if (facts.status === "settling") return <Settling duel={duel} />;
  return <Done {...props} />;
}

// ---------------------------------------------------------------------------
// Before play
// ---------------------------------------------------------------------------

function PracticeIntro({ duel, practiceSeats = 2 }: DuelSideProps) {
  const party = practiceSeats > 2;
  return (
    <div className="panel panel--intro">
      <p className="eyebrow">Practice</p>
      <h2 className="panel__title">
        {party ? `You and ${practiceSeats - 1} house seats.` : "You against the house."} Everyone reads your number but you.
      </h2>
      <p>
        You will see {party ? "every house seat's" : "the house's"} number; they see yours. Three laps of STAY or PASS, a sealed
        call with the last one, then the flip.
      </p>
      <p className="panel__fine">
        {DUEL.escrow} {party ? "points" : "chips"} each go on the table; that is the most a table can cost. Practice is free and
        nothing is encrypted.
      </p>
      <button type="button" className={`btn btn--gold btn--wide ${styles.dockButton}`} onClick={() => void duel.open(practiceSeats)}>
        Sit down
      </button>
    </div>
  );
}

function Visitor({ duel, elsewhere, stakedProblem }: DuelSideProps) {
  const facts = duel.snapshot.facts!;
  const free = facts.players.findIndex((player) => player === null);
  if (facts.status === "filling" && free !== -1) {
    return (
      <div className="panel panel--intro">
        <p className="eyebrow">An invitation</p>
        <h2 className="panel__title">
          Seat {free + 1} of {facts.seats} is free
        </h2>
        <p>
          {facts.staked
            ? `A Duel for chips: ${DUEL.escrow} test chips go into escrow when you sit, the most the table can cost. The faucet tops you up if you are short.`
            : "A party table for points: no chips move."}{" "}
          Your seat is a guest key kept in this browser. No wallet, no popups.
        </p>
        {elsewhere != null ? (
          <p className={styles.notice}>
            This guest is already at <Link className="link" href={duelPath(elsewhere)}>table #{elsewhere.toString()}</Link>. A guest
            sits at one unfinished table at a time.
          </p>
        ) : facts.staked && stakedProblem != null ? (
          <p className={styles.notice}>{stakedProblem}</p>
        ) : (
          <button type="button" className={`btn btn--gold btn--wide ${styles.dockButton}`} onClick={duel.sit}>
            Take seat {free + 1}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="panel">
      <p className="eyebrow">Watching</p>
      <h2 className="panel__title">You have no seat at this table</h2>
      <p>
        {facts.status === "filling"
          ? "Every seat is taken."
          : `It is ${facts.status === "playing" ? `in lap ${facts.lap + 1}` : facts.status}. Only its seats may decrypt its numbers until it settles.`}
      </p>
      <div className="panel__row">
        <Link className="btn btn--ghost" href={verifyDuelPath(facts.id)}>
          Verify this table
        </Link>
        <Link className="btn btn--quiet" href="/duel">
          Open your own
        </Link>
      </div>
    </div>
  );
}

function Filling({ duel }: DuelSideProps) {
  const { snapshot } = duel;
  const facts = snapshot.facts!;
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const link = origin === "" ? duelPath(facts.id) : inviteUrl(origin, facts.id);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  const cancellable = snapshot.me === 0 || duel.now >= facts.deadline;
  return (
    <div className="panel">
      <p className="eyebrow">Waiting for seats</p>
      <h2 className="panel__title">
        {facts.filled} of {facts.seats} seated
      </h2>
      <div className={styles.invite}>
        <p className={styles.fine}>Send this link. The numbers are drawn when the last seat is taken, after every stake is locked.</p>
        <div className={styles.inviteRow}>
          <code className={styles.inviteLink}>{link}</code>
          <button type="button" className="btn btn--gold" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      {duel.mode === "chain" && facts.seats === 2 && facts.filled === 1 && snapshot.me !== null && <AskTheHouse id={facts.id} />}
      <ul className={styles.seatList} aria-label="Seats">
        {facts.players.map((player, seat) => (
          <li key={seat}>
            <span>
              Seat {seat + 1}
              {seat === snapshot.me ? " (you)" : ""}
            </span>
            {player === null ? <span className="dim">free</span> : <code>{seatAccount(snapshot, seat)}</code>}
          </li>
        ))}
      </ul>
      {cancellable && (
        <div className="panel__row">
          <button type="button" className="btn btn--quiet" onClick={duel.cancel}>
            Cancel the table
          </button>
          <p className="panel__fine">
            {facts.staked ? "Refunds every escrow that moved." : "Nothing was staked."}{" "}
            {snapshot.me === 0 ? "The opener may cancel at any time before it fills." : "Anyone may, now that an hour has passed."}
          </p>
        </div>
      )}
    </div>
  );
}

/** Lets the opener of a two-seat table ask the house to take the free seat, when the house plays here. */
function AskTheHouse({ id }: { id: bigint }) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "asking" } | { kind: "asked" } | { kind: "failed"; message: string }>({ kind: "idle" });
  useEffect(() => {
    let live = true;
    void loadHouseStatus().then((status) => {
      if (live) setEnabled(status.enabled && status.free > 0);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!enabled) return null;
  const ask = async () => {
    setState({ kind: "asking" });
    try {
      await inviteHouse(id);
      setState({ kind: "asked" });
    } catch (error) {
      setState({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <div className="panel__row">
      <button type="button" className="btn btn--ghost" disabled={state.kind === "asking" || state.kind === "asked"} onClick={() => void ask()}>
        {state.kind === "asking" ? "Asking…" : state.kind === "asked" ? "The house is sitting down" : "Ask the house to sit"}
      </button>
      <p className="panel__fine" role="status">
        {state.kind === "failed"
          ? state.message
          : state.kind === "asked"
            ? "It takes chips from the faucet and sits; the table deals in about a minute."
            : "No one to invite? The house takes the seat and plays its public rule."}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The laps
// ---------------------------------------------------------------------------

function Playing({ duel, call, setCall, callChosen = false }: DuelSideProps) {
  const { snapshot, openLap } = duel;
  const facts = snapshot.facts!;
  const me = snapshot.me!;
  const lap = facts.lap;
  const last = lap === DUEL.lapCount - 1;
  const played = inMask(facts.playedMask, me);
  const ante = DUEL.ante[lap] ?? 0;
  const stay = DUEL.stay[lap] ?? 0;
  const u = (amount: number) => unit(facts, amount);

  return (
    <div className={`panel panel--choose ${styles.choose}`}>
      <dl className={styles.facts}>
        <div>
          <dt>Ante</dt>
          <dd>{ante}</dd>
        </div>
        <div>
          <dt>Stay</dt>
          <dd>+{stay}</dd>
        </div>
        <div>
          <dt>Pot</dt>
          <dd>{openLap?.base ?? "?"}</dd>
        </div>
      </dl>
      {openLap !== null && (
        <p className={styles.fine}>
          Pot before stays: {potSentence(openLap, facts.seats)}. Every seat pays the ante; each STAY adds {stay}. The highest
          number among those who stay takes it; if nobody stays it rolls on.
        </p>
      )}

      <div className="call" data-last={last}>
        {last && !played && (
          <p className="call__step">
            <span className="call__step-mark" aria-hidden="true">
              ✦
            </span>{" "}
            Last lap: name your number. The closest call takes the call pot.
          </p>
        )}
        <Gauge
          probabilities={duel.odds}
          summary={duel.summary}
          call={last && !played ? call : null}
          onCall={last && !played ? setCall : undefined}
          label={last && !played ? "Your call" : "Your number, as far as you know"}
          compact={!last || played}
        />
        <p className="call__terms">{ownSentence(duel)}</p>
        {last && !played && (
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
                onClick={() => setCall(Math.min(DUEL.numberCount - 1, call + 1))}
              >
                +
              </button>
            </div>
            <p className="call__pick" data-chosen={callChosen}>
              {callChosen ? (
                <>Your call.</>
              ) : (
                <>
                  <span className="call__tag">Suggested</span> the middle of what you can still be. Tap the strip or use{" "}
                  {"−\u00a0and\u00a0+"} to change it.
                </>
              )}
            </p>
          </div>
        )}
        {last && !played && (
          <p className="call__terms">
            Sealed with your play. After this lap every seat adds {DUEL.callAnte} to the call pot, and the call closest to its own
            number takes it.
          </p>
        )}
      </div>

      {played ? (
        <Waiting duel={duel} />
      ) : (
        <>
          {duel.mode === "chain" && duel.snapshot.facts !== null && lapExpired(duel.snapshot.facts, duel.now) && (
            <p className={styles.clock} data-late>
              This lap&apos;s clock has run out. Anyone may close it now, and a play mined after that counts in the next lap.
            </p>
          )}
          {(duel.mode === "practice" || againstHouse(facts, duel.snapshot.me)) && houseRule(lap, facts.seats) !== null && (
            <p className={styles.houseRule}>{houseRule(lap, facts.seats)}</p>
          )}
          {/* The primary action: docked to the bottom of the panel (and of the screen on a phone) while it scrolls. */}
          <div className={`act__buttons ${styles.dock}`}>
            <button type="button" className="btn btn--stay" onClick={() => duel.play(true, call)}>
              <span className="btn__big">Stay</span>
              <span className="btn__small">
                pay {stay} more · take the pot if yours is highest
              </span>
              <kbd>S</kbd>
            </button>
            <button type="button" className="btn btn--pass" onClick={() => duel.play(false, call)}>
              <span className="btn__big">Pass</span>
              <span className="btn__small">nothing more this lap</span>
              <kbd>P</kbd>
            </button>
          </div>
          <p className={styles.fine}>
            {duel.mode === "chain"
              ? "Your choice is sealed in this browser: until the lap closes only the contract can read it. Then every seat sees it."
              : "Your choice is sealed: until the lap closes only the practice table knows it, not the house seats. Then every seat sees it."}
          </p>
        </>
      )}

      <Moves duel={duel} u={u} />
    </div>
  );
}

/** What this seat knows about its own number, in one sentence. */
function ownSentence(duel: DuelController): string {
  const { snapshot } = duel;
  const parts: string[] = [];
  if (snapshot.shownToMe !== null) parts.push(`A seat showed you your number: ${shown(snapshot.shownToMe)}.`);
  else if (snapshot.glance !== null) parts.push(`Your glance: ${glanceWords(snapshot.glance)}.`);
  if (duel.bounds.length > 0 && snapshot.shownToMe === null) parts.push("The house's choices narrow it further (see the laps below).");
  if (parts.length === 0) parts.push("You cannot see it. Read it in who stays and who passes while looking at it.");
  return parts.join(" ");
}

function MineLine({ duel }: { duel: DuelController }) {
  const facts = duel.snapshot.facts;
  if (facts === null || facts.status !== "playing") return null;
  const mine = duel.snapshot.mine[facts.lap];
  if (mine == null) return null;
  return (
    <p className="sealed">
      Sealed: <strong>{mine.stay ? "stay" : "pass"}</strong>
      {facts.lap === DUEL.lapCount - 1 && mine.call !== null && (
        <>
          {" "}
          · call <strong>{shown(mine.call)}</strong>
        </>
      )}
    </p>
  );
}

function Waiting({ duel }: { duel: DuelController }) {
  const { snapshot, waiting, now } = duel;
  const facts = snapshot.facts!;
  const names = waiting.map((seat) => seatName(snapshot, seat));
  const expired = lapExpired(facts, now);
  return (
    <div className="act">
      <MineLine duel={duel} />
      <p className={styles.fine}>
        {waiting.length === 0
          ? "Every seat has sealed. The lap is closing."
          : `Waiting for ${listWords(names)} to seal ${waiting.length === 1 ? "a play" : "their plays"}.`}
      </p>
      {duel.mode === "chain" && waiting.length > 0 && (
        <div className={styles.clock} data-late={expired}>
          {expired ? (
            <>
              <span>The lap&apos;s clock has run out. Anyone may close it; a seat that has not played passes.</span>
              <button type="button" className="btn btn--gold" onClick={duel.closeLap}>
                Close the lap
              </button>
            </>
          ) : (
            <span>
              Lap clock <strong>{clock(facts.deadline - now)}</strong>: after that anyone may close the lap.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** Glance and Show: each once per table, while a lap is open, and both public. */
function Moves({ duel, u }: { duel: DuelController; u: (amount: number) => string }) {
  const { snapshot } = duel;
  const facts = snapshot.facts!;
  const me = snapshot.me!;
  const others = Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => seat !== me);
  const [target, setTarget] = useState<number>(others[0] ?? 0);
  const glanced = facts.glanceLap[me];
  const showed = facts.showTarget[me];
  const working = duel.busy === "glance" || duel.busy === "show";

  return (
    <div className={styles.moves}>
      <div className={styles.move}>
        <p>
          <span className={styles.moveName}>Glance · {DUEL.glanceCost} {u(DUEL.glanceCost)}</span>
          {glanced != null
            ? snapshot.glance === null
              ? `Bought in lap ${glanced + 1}. ${duel.mode === "chain" ? "Decrypting" : "Reading"} your bit…`
              : `Bought in lap ${glanced + 1}: your number is ${glanceWords(snapshot.glance)}.`
            : `Into this lap's pot. Tells you, and only you, whether your number is ${glanceWords(true)}. Once per table; everyone sees that you glanced.`}
        </p>
        {glanced == null && (
          <button type="button" className="btn btn--ghost" onClick={duel.glance} disabled={duel.busy !== null}>
            {duel.busy === "glance" ? "Glancing…" : "Glance"}
          </button>
        )}
      </div>
      <div className={styles.move}>
        <p>
          <span className={styles.moveName}>Show · free</span>
          {showed != null
            ? `Used: ${seatName(snapshot, showed)} can now read its own number. Everyone saw that you did, not what it is.`
            : "Gives one seat its own number. Everyone sees that you did it, not the number. Once per table."}
        </p>
        {showed == null && (
          <div className={styles.moveActions}>
            {others.length > 1 && (
              <select aria-label="Show to" value={target} onChange={(event) => setTarget(Number(event.target.value))}>
                {others.map((seat) => (
                  <option key={seat} value={seat}>
                    {seatName(snapshot, seat)}
                  </option>
                ))}
              </select>
            )}
            <button type="button" className="btn btn--ghost" onClick={() => duel.show(target)} disabled={duel.busy !== null}>
              {duel.busy === "show" ? "Showing…" : others.length > 1 ? "Show" : `Show ${seatName(snapshot, target).toLowerCase()}`}
            </button>
          </div>
        )}
      </div>
      {working && <DuelStageLine stage={duel.stage} action={duel.busy!} mode={duel.mode} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// After the laps
// ---------------------------------------------------------------------------

function Settling({ duel }: { duel: DuelController }) {
  return (
    <div className="panel panel--wait">
      <p className="eyebrow">Every lap is closed</p>
      <h2 className="panel__title">Settling the table</h2>
      <p className={styles.fine}>
        {duel.mode === "chain"
          ? "Settling resolves the call pot, pays a Duel through the ledger and makes every hidden value publicly decryptable. Anyone may send it."
          : "Settling resolves the call pot, works out what each seat is paid back and turns every note over."}
      </p>
      <button type="button" className={`btn btn--gold ${styles.dockButton}`} onClick={duel.settle}>
        Settle now
      </button>
    </div>
  );
}

function Done({ duel, onAgain }: DuelSideProps) {
  const { snapshot, replay } = duel;
  const facts = snapshot.facts!;
  const flip = snapshot.flip;
  const me = snapshot.me!;
  if (flip === null) {
    return (
      <div className="panel panel--wait">
        <DuelStageLine stage={duel.stage} action="flip" mode={duel.mode} />
      </div>
    );
  }
  const owed = flip.owed[me] ?? 0;
  const paid = replay?.paid?.[me] ?? null;
  const cheer = seatCheer(snapshot, replay?.settlement ?? null);
  return (
    <div className="panel panel--done">
      <p className="eyebrow">The flip</p>
      <h2 className={`panel__title ${styles.doneTitle}`}>You wore {shown(flip.table.numbers[me] ?? 0)}.</h2>
      {cheer !== null && <CallStamp cheer={cheer} compact />}
      {!facts.staked ? (
        <p>
          Ended on <strong>{owed}</strong> {unit(facts)} ({pointsNote(owed, DUEL.escrow)}). A party table plays for points; no
          chips move.
        </p>
      ) : paid !== null && paid !== owed ? (
        <p>
          Paid back <strong>{paid}</strong>: an escrow never moved, so the game is void and each seat got back what it put in.
          By the rules you would have been paid back {owed} ({escrowNote(owed, DUEL.escrow)}).
        </p>
      ) : (
        <p>
          Paid back <strong>{owed}</strong> ({escrowNote(owed, DUEL.escrow)}).
        </p>
      )}
      {replay !== null && (
        <p className={styles.fine}>
          {duel.mode === "chain"
            ? replay.ok
              ? "✓ The rules engine's replay in this browser matches what the contract opened."
              : "✗ The replay does not match what the contract opened."
            : replay.ok
              ? "✓ The rules engine's replay in this browser matches what the practice table settled."
              : "✗ The replay does not match what the practice table settled."}
        </p>
      )}
      <div className={`panel__row ${styles.dock}`}>
        {onAgain != null ? (
          <button type="button" className="btn btn--gold" onClick={onAgain}>
            Another table
          </button>
        ) : (
          <Link className="btn btn--gold" href="/duel">
            Another table
          </Link>
        )}
        {flip.chain !== null && (
          <Link className="btn btn--ghost" href={verifyDuelPath(flip.chain.tableId)}>
            Verify on chain
          </Link>
        )}
      </div>
      <ShareBar
        game={{
          kind: "duel",
          tableId: flip.chain?.tableId ?? null,
          mine: flip.table.numbers[me] ?? 0,
          others: flip.table.numbers.filter((_, seat) => seat !== me),
        }}
      />
    </div>
  );
}

/** True at a two-seat table on chain whose other seat is held by the house (its rule is public). */
function againstHouse(facts: { seats: number; players: readonly (string | null)[] }, me: number | null): boolean {
  return facts.seats === 2 && me !== null && facts.players.some((player, seat) => seat !== me && isHouse(player));
}
