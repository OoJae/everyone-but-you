"use client";

/**
 * One seat of a Duel or party table, as its player sees it: the bar with the lap and the stakes, the
 * felt with every other seat's number and this seat's closed card, the side panel with the moves, the
 * laps as this seat saw them, and the receipt after the flip. Runs on any `DuelDriver` through the
 * controller `useDuel` returns, so practice, a single chain seat and each pane of the split screen are
 * the same screen.
 *
 * Keyboard (when `keyboard`): S stay, P pass, C to switch between what you see and what the chain sees.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DUEL } from "@rules/duel";
import { inMask } from "../../lib/duel/facts.ts";
import type { DuelController } from "../../lib/duel/useDuel.ts";
import { messageOf } from "../../lib/duel/useDuel.ts";
import type { Lens } from "../night/Notes.tsx";
import { tableKind } from "./cast.ts";
import { DuelFelt, type OwnAsk } from "./DuelFelt.tsx";
import { DuelReceipt } from "./DuelReceipt.tsx";
import { DuelSide } from "./DuelSide.tsx";
import styles from "./duel.module.css";
import { LapLog } from "./LapLog.tsx";
import { NETWORK } from "./network.ts";

interface DuelSeatProps {
  readonly duel: DuelController;
  /** Laid out for half a screen: the felt above the panel. */
  readonly compact?: boolean;
  readonly keyboard?: boolean;
  /** A line above the bar, such as which guest key this pane plays with. */
  readonly caption?: ReactNode;
  readonly elsewhere?: bigint | null;
  readonly practiceSeats?: number;
  readonly onAgain?: (() => void) | null;
  readonly stakedProblem?: string | null;
}

export function DuelSeat({ duel, compact = false, keyboard = false, caption, elsewhere, practiceSeats, onAgain, stakedProblem }: DuelSeatProps) {
  const { snapshot } = duel;
  const facts = snapshot.facts;
  const [lens, setLens] = useState<Lens>("player");
  const [own, setOwn] = useState<OwnAsk | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const receipt = useRef<HTMLDivElement>(null);

  // The default call: the middle of what this seat still thinks possible.
  const middle = useMemo(() => {
    const possible = duel.mask.flatMap((ok, raw) => (ok ? [raw] : []));
    return possible[Math.floor((possible.length - 1) / 2)] ?? Math.floor((DUEL.numberCount - 1) / 2);
  }, [duel.mask]);
  const call = picked !== null && duel.mask[picked] !== undefined ? picked : middle;

  const ask = useRef(0);
  const askOwn = useCallback(async () => {
    const id = ++ask.current;
    setOwn({ asking: true, answer: null, error: null, shaking: true });
    setTimeout(() => setOwn((current) => (current === null ? current : { ...current, shaking: false })), 650);
    try {
      const answer = await duel.askOwn();
      if (ask.current === id) setOwn((current) => (current === null ? current : { ...current, asking: false, answer }));
    } catch (error) {
      if (ask.current === id) setOwn((current) => (current === null ? current : { ...current, asking: false, error: messageOf(error) }));
    }
  }, [duel]);

  // Bring the receipt into view once the table opens.
  const hasFlip = snapshot.flip !== null;
  const scrolled = useRef(false);
  useEffect(() => {
    if (!hasFlip || scrolled.current || compact) return;
    scrolled.current = true;
    const timer = setTimeout(() => receipt.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 900);
    return () => clearTimeout(timer);
  }, [hasFlip, compact]);

  const choosing =
    facts?.status === "playing" && snapshot.me !== null && !inMask(facts.playedMask, snapshot.me) && duel.busy === null;
  useEffect(() => {
    if (!keyboard) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      const key = event.key.toLowerCase();
      if (key === "s" && choosing) duel.play(true, call);
      else if (key === "p" && choosing) duel.play(false, call);
      else if (key === "c") setLens((current) => (current === "player" ? "chain" : "player"));
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard, choosing, duel, call]);

  const lastClosed = [...duel.laps].reverse().find((view) => view.closed) ?? null;
  const lap = facts?.lap ?? 0;
  const title =
    facts === null
      ? duel.mode === "practice"
        ? "Practice table"
        : "Reading the table"
      : facts.status === "filling"
        ? "Waiting for seats"
        : facts.status === "playing"
          ? `Lap ${lap + 1} of ${DUEL.lapCount}`
          : facts.status === "settling"
            ? "Settling"
            : facts.status === "settled"
              ? "The flip"
              : "Cancelled";

  return (
    <div className={`night${compact ? ` ${styles.compact}` : ""}`} data-lens={lens}>
      {caption !== undefined && <p className={styles.caption}>{caption}</p>}
      <header className="night__bar">
        <div className="night__where">
          <p className="eyebrow">
            {duel.mode === "chain" ? <span className="badge badge--chain">{NETWORK}</span> : <span className="badge">Practice</span>}{" "}
            {facts !== null && duel.mode === "chain" && <>Table #{facts.id.toString()} · </>}
            {facts !== null ? tableKind(facts) : "The Duel"}
          </p>
          <h1 className="night__room">{title}</h1>
          <ol className="night__rooms" aria-label="Laps">
            {Array.from({ length: DUEL.lapCount }, (_, index) => (
              <li
                key={index}
                data-state={
                  facts === null || facts.status === "filling"
                    ? "ahead"
                    : index < lap || facts.status === "settling" || facts.status === "settled"
                      ? "done"
                      : index === lap && facts.status === "playing"
                        ? "current"
                        : "ahead"
                }
              >
                <span className="sr-only">Lap {index + 1}</span>
              </li>
            ))}
          </ol>
        </div>
        <dl className="night__chips">
          <div>
            <dt>{facts?.staked === false ? "Points" : "Escrow"}</dt>
            <dd>{DUEL.escrow}</dd>
          </div>
          {facts?.status === "playing" && (
            <div>
              <dt>Ante · stay</dt>
              <dd>
                {DUEL.ante[lap]} · {DUEL.stay[lap]}
              </dd>
            </div>
          )}
        </dl>
        <div className="night__tools">
          <div className="lens" role="group" aria-label="Whose view">
            <button type="button" aria-pressed={lens === "player"} onClick={() => setLens("player")}>
              You see
            </button>
            <button type="button" aria-pressed={lens === "chain"} onClick={() => setLens("chain")}>
              Chain sees {keyboard && <kbd>C</kbd>}
            </button>
          </div>
        </div>
      </header>

      <div className="night__main">
        <DuelFelt
          snapshot={snapshot}
          openLap={duel.openLap}
          lastLap={lastClosed}
          lens={lens}
          own={own}
          onAsk={() => void askOwn()}
          onCloseAsk={() => setOwn(null)}
        />
        <aside className="night__side" aria-label="Your move">
          <DuelSide
            duel={duel}
            call={call}
            setCall={setPicked}
            callChosen={picked !== null && duel.mask[picked] !== undefined}
            elsewhere={elsewhere}
            practiceSeats={practiceSeats}
            onAgain={onAgain}
            stakedProblem={stakedProblem}
          />
        </aside>
      </div>

      <LapLog snapshot={snapshot} laps={duel.laps} bounds={duel.bounds} />

      {snapshot.flip !== null && duel.replay !== null && (
        <div ref={receipt} className="night__receipt">
          <DuelReceipt snapshot={snapshot} replay={duel.replay} proving={duel.busy === "prove"} onProve={duel.prove} />
        </div>
      )}
    </div>
  );
}
