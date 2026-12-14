"use client";

/**
 * The felt: every other seat with the number this seat decrypted for it, the pot in the middle, and this
 * seat's own note with its back turned, plus the button that asks the key network for it and shows the
 * refusal. In the chain's lens every number becomes its ciphertext handle.
 */
import type { CSSProperties, ReactNode } from "react";
import { inMask } from "../../lib/duel/facts.ts";
import type { LapView } from "../../lib/duel/lap.ts";
import type { DuelSnapshot, OwnAnswer } from "../../lib/duel/types.ts";
import { GhostNote, type Lens } from "../night/Notes.tsx";
import { ownAccessLine, seatAccount, seatName, unit } from "./cast.ts";
import styles from "./duel.module.css";
import { OwnNote } from "./OwnNote.tsx";

export interface OwnAsk {
  readonly asking: boolean;
  readonly answer: OwnAnswer | null;
  readonly error: string | null;
  readonly shaking: boolean;
}

interface DuelFeltProps {
  readonly snapshot: DuelSnapshot;
  readonly openLap: LapView | null;
  readonly lastLap: LapView | null;
  readonly lens: Lens;
  readonly own: OwnAsk | null;
  /** The lap whose choices were just read, to reveal on the felt in one stagger; null for none. */
  readonly reveal?: number | null;
  readonly onAsk: () => void;
  readonly onCloseAsk: () => void;
}

/** The rule, first word apart so it can take the wax: "Refused. Your number is on every other seat's…" */
const OWN_RULE_HEAD = "Refused.";
const OWN_RULE = "Your number is on every other seat's access list and not on yours. Read it in what they do.";

export function DuelFelt({ snapshot, openLap, lastLap, lens, own, reveal = null, onAsk, onCloseAsk }: DuelFeltProps) {
  const facts = snapshot.facts;
  const me = snapshot.me;
  const seats = facts?.seats ?? 2;
  const others = Array.from({ length: seats }, (_, seat) => seat).filter((seat) => seat !== me);
  const dealt = facts !== null && facts.status !== "filling" && facts.status !== "cancelled";
  const flipNumber = me === null ? null : (snapshot.flip?.table.numbers[me] ?? null);
  const revealed = flipNumber ?? snapshot.shownToMe;
  const simulated = snapshot.mode === "practice";
  const revealing = reveal !== null && lastLap?.lap === reveal;

  return (
    <div className={styles.felt} data-lens={lens}>
      {lens === "chain" && (
        <p className={styles.lensNote} role="note">
          {simulated
            ? "What the chain would see: every value is a ciphertext handle. In practice these are stand-ins; nothing is encrypted."
            : "What the chain sees: every number is a ciphertext handle. Your key turns the other seats' handles into numbers in this browser. Yours is on their access lists, not on yours."}
        </p>
      )}

      <div className={styles.others} data-count={others.length}>
        {others.map((seat, order) => (
          <OtherSeat
            key={seat}
            snapshot={snapshot}
            seat={seat}
            lens={lens}
            dealt={dealt}
            lastLap={lastLap}
            reveal={revealing ? order : null}
          />
        ))}
      </div>

      <Pot openLap={openLap} snapshot={snapshot} />

      {me !== null && (
        <div className={styles.me}>
          <div className={styles.ownNote}>
            <OwnNote
              handle={snapshot.numberHandles[me] ?? null}
              revealed={revealed}
              access={ownAccessLine({ simulated, seats, shownToMe: facts?.showTarget.some((target) => target === me) === true })}
              refused={own?.shaking ?? false}
              pendingLabel={dealt ? "handle on chain" : "not drawn yet"}
            />
          </div>
          <div className={styles.meSide}>
            <Tags snapshot={snapshot} seat={me} lastLap={lastLap} reveal={revealing ? others.length : null} />
            {dealt && snapshot.flip === null && (
              <button type="button" className={`btn ${styles.ownButton}`} onClick={onAsk} disabled={own?.asking === true}>
                {revealed !== null ? "Shown to you: ask again" : "Ask for it"}
              </button>
            )}
          </div>
          {own !== null && snapshot.flip === null && (
            <div className={styles.refusal} role="alert">
              {own.answer?.refused === false ? (
                <p>{own.answer.detail}</p>
              ) : (
                <p>
                  <strong className={styles.refusedWord}>{OWN_RULE_HEAD}</strong> {OWN_RULE}
                </p>
              )}
              {own.asking && snapshot.mode === "chain" && <p className={styles.refusalDetail}>Asking the key network for it, for real…</p>}
              {own.answer?.refused === true && (
                <p className={styles.refusalDetail}>
                  {snapshot.mode === "chain" ? "Asked for real, the key network refused: " : ""}
                  {own.answer.detail}
                  {own.answer.refusedBy !== null && ` (refused by ${own.answer.refusedBy}).`}
                </p>
              )}
              {own.error !== null && <p className={styles.refusalDetail}>Asked for real; the request failed: {own.error}</p>}
              <button type="button" className="btn btn--quiet" onClick={onCloseAsk}>
                Close
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OtherSeat({
  snapshot,
  seat,
  lens,
  dealt,
  lastLap,
  reveal,
}: {
  snapshot: DuelSnapshot;
  seat: number;
  lens: Lens;
  dealt: boolean;
  lastLap: LapView | null;
  reveal: number | null;
}) {
  const facts = snapshot.facts;
  const taken = facts?.players[seat] != null;
  const name = taken ? seatName(snapshot, seat) : `Seat ${seat + 1}`;
  const account = seatAccount(snapshot, seat);
  const number = snapshot.numbers[seat] ?? null;
  const handle = snapshot.numberHandles[seat] ?? null;
  const flipped = snapshot.flip?.table.numbers[seat] ?? null;
  const shownValue = number ?? flipped;

  let note: ReactNode;
  if (!dealt) {
    note = (
      <div className={styles.seatNote} data-empty="true" aria-label={taken ? `${name} is seated; numbers are dealt when the table fills` : "Free seat"}>
        {taken ? "·" : "?"}
      </div>
    );
  } else if (shownValue === null && lens === "player") {
    note = (
      <div className={styles.seatNote} data-empty="true" aria-label={`${name}'s number is being decrypted`}>
        …
      </div>
    );
  } else {
    note = (
      <div className={styles.seatNote}>
        <GhostNote value={shownValue ?? 0} handle={handle} lens={lens} label={name} tilt={seat % 2 === 0 ? -3 : 3} />
      </div>
    );
  }

  return (
    <div className={styles.seat}>
      {note}
      <div className={styles.plate}>
        <p className={styles.plateName}>{taken ? name : `${name} · free`}</p>
        {account !== null && <p className={styles.plateAccount}>{account}</p>}
        <Tags snapshot={snapshot} seat={seat} lastLap={lastLap} reveal={reveal} />
      </div>
    </div>
  );
}

/**
 * Small public facts under a seat: sealed this lap, its last choice, its glance and its Show. `reveal` is
 * this seat's place in the stagger when the last choice has just been read, null otherwise.
 */
function Tags({ snapshot, seat, lastLap, reveal = null }: { snapshot: DuelSnapshot; seat: number; lastLap: LapView | null; reveal?: number | null }) {
  const facts = snapshot.facts;
  if (facts === null) return null;
  const tags: { text: string; tone: string }[] = [];
  if (facts.status === "playing" && inMask(facts.playedMask, seat)) tags.push({ text: "sealed", tone: "sealed" });
  const last = lastLap?.stayed?.[seat];
  if (lastLap !== null && last !== undefined) {
    tags.push({ text: `lap ${lastLap.lap + 1}: ${last ? "stayed" : "passed"}`, tone: last ? "stay" : "pass" });
  }
  const glanced = facts.glanceLap[seat];
  if (glanced !== null && glanced !== undefined) tags.push({ text: `glanced, lap ${glanced + 1}`, tone: "move" });
  const target = facts.showTarget[seat];
  if (target !== null && target !== undefined) {
    tags.push({ text: `showed ${target === snapshot.me ? "you" : seatName(snapshot, target).toLowerCase()}`, tone: "move" });
  }
  if (tags.length === 0) return null;
  return (
    <ul className={styles.tags}>
      {tags.map((tag) => {
        const revealed = reveal !== null && (tag.tone === "stay" || tag.tone === "pass");
        return (
          <li
            key={tag.text}
            className={revealed ? `${styles.tag} ${styles.reveal}` : styles.tag}
            data-tone={tag.tone}
            style={revealed ? ({ "--i": reveal } as CSSProperties) : undefined}
          >
            {tag.text}
          </li>
        );
      })}
    </ul>
  );
}

function Pot({ openLap, snapshot }: { openLap: LapView | null; snapshot: DuelSnapshot }) {
  const facts = snapshot.facts;
  if (facts === null || openLap === null) {
    const label =
      facts === null
        ? snapshot.mode === "practice"
          ? "The cards are dealt when you sit down"
          : "Reading the table"
        : facts.status === "filling"
          ? `${facts.filled} of ${facts.seats} seats taken`
          : facts.status === "settling"
            ? "Every lap is closed"
            : facts.status === "settled"
              ? "Settled"
              : "Cancelled";
    return (
      <div className={styles.pot}>
        <p className={styles.potText}>
          <span className={styles.potLabel}>{label}</span>
        </p>
      </div>
    );
  }
  const sealed = Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => inMask(facts.playedMask, seat)).length;
  return (
    <div className={styles.pot}>
      <svg className={styles.potCoins} viewBox="0 0 46 40" aria-hidden="true" focusable="false">
        <ellipse cx="23" cy="33" rx="16" ry="5" fill="#a97a26" />
        <ellipse cx="23" cy="27" rx="16" ry="5" fill="#e3b456" />
        <ellipse cx="23" cy="21" rx="16" ry="5" fill="#f6d58a" />
      </svg>
      <p className={styles.potText}>
        <span className={styles.potNumber}>{openLap.base ?? "?"}</span>{" "}
        <span className={styles.potLabel}>
          in the pot before stays · each STAY adds {openLap.stayCost} {unit(facts, openLap.stayCost)}
        </span>
        <span className={`${styles.potLabel} ${styles.potSealed}`}>
          {sealed} of {facts.seats} sealed
        </span>
      </p>
    </div>
  );
}
