/**
 * The laps as this seat saw them: who stayed and who passed while looking at its number, where each pot
 * went (or that it is sealed until the flip because this seat was in it), and in practice what the
 * house's choice says about the seat's own number.
 */
import type { CSSProperties } from "react";
import { DUEL } from "@rules/duel";
import type { Bound, LapView } from "../../lib/duel/lap.ts";
import type { DuelSnapshot } from "../../lib/duel/types.ts";
import { listWords, seatName, shown, unit } from "./cast.ts";
import styles from "./duel.module.css";

interface LapLogProps {
  readonly snapshot: DuelSnapshot;
  readonly laps: readonly LapView[];
  readonly bounds: readonly Bound[];
  /** The lap whose choices were just read: its lines are revealed in one stagger. Null for none. */
  readonly reveal?: number | null;
  /** How many steps of the stagger go before the log's (the seats' choices on the felt). */
  readonly revealAfter?: number;
}

export function LapLog({ snapshot, laps, bounds, reveal = null, revealAfter = 0 }: LapLogProps) {
  if (laps.length === 0) return null;
  return (
    <section className={styles.log} aria-labelledby="lap-log-title">
      <h2 id="lap-log-title">What every seat did</h2>
      <ol className={styles.logList}>
        {laps.map((view) => {
          const revealing = reveal === view.lap;
          return (
            <li key={view.lap} className={styles.logLap} data-open={!view.closed}>
              <p className={styles.logHead}>
                <span className={styles.logLapName}>Lap {view.lap + 1}</span>{" "}
                <span className={styles.logFigures}>
                  ante {view.ante} · stay {view.stayCost}
                  {view.pot !== null ? ` · pot ${view.pot}` : view.base !== null && !view.closed ? ` · ${view.base} before stays` : ""}
                </span>
              </p>
              <div className={styles.logLines}>
                {lapLines(snapshot, view, bounds).map((line, index) => (
                  <p
                    key={index}
                    className={revealing ? `${styles.logLine} ${styles.reveal}` : styles.logLine}
                    style={revealing ? ({ "--i": revealAfter + index } as CSSProperties) : undefined}
                  >
                    {line}
                  </p>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The sentences for one lap, from this seat's point of view. */
export function lapLines(snapshot: DuelSnapshot, view: LapView, bounds: readonly Bound[]): string[] {
  const facts = snapshot.facts;
  if (facts === null) return [];
  const name = (seat: number) => seatName(snapshot, seat);
  const lines: string[] = [];
  if (view.glancers.length > 0) {
    lines.push(`${listWords(view.glancers.map(name))} bought a glance (${DUEL.glanceCost} into this pot).`);
  }
  if (!view.closed) {
    const sealed = Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => ((facts.playedMask >> seat) & 1) === 1);
    lines.push(
      sealed.length === 0
        ? "Open. Nobody has sealed a play yet."
        : `Open. Sealed so far: ${listWords(sealed.map(name))}. Each choice stays sealed until the lap closes.`,
    );
    return lines;
  }
  if (view.stayed === null) {
    lines.push(snapshot.me === null ? "Closed. Only the seats may read what each one chose." : "Closed. Reading what every seat chose…");
    return lines;
  }

  const me = snapshot.me;
  const others = Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => seat !== me);
  for (const seat of others) {
    const acted = ((facts.actedMasks[view.lap] ?? 0) >> seat) & 1;
    const did = view.stayed[seat] ? "stayed" : acted === 1 ? "passed" : "sent nothing (a pass)";
    lines.push(me === null ? `${name(seat)} ${did}.` : `${name(seat)} ${did} while looking at your number.`);
  }
  if (me !== null) {
    const acted = ((facts.actedMasks[view.lap] ?? 0) >> me) & 1;
    lines.push(`You ${view.stayed[me] ? "stayed" : acted === 1 ? "passed" : "sent nothing, which counts as a pass"}.`);
  }

  const pot = view.pot === null ? "the pot" : `the pot of ${view.pot}`;
  const outcome = view.outcome;
  if (outcome?.kind === "rolled") {
    lines.push(`Nobody stayed: ${pot} rolls into ${view.lap === DUEL.lapCount - 1 ? "the call pot" : "the next lap"}.`);
  } else if (outcome?.kind === "won") {
    const winners = outcome.winners.map(name);
    lines.push(
      outcome.winners.length === 1
        ? `${winners[0]} ${outcome.winners[0] === me ? "take" : "takes"} ${pot}.`
        : `${listWords(winners)} split ${pot}: ${outcome.winners.map((seat) => `${name(seat)} ${outcome.shares[seat] ?? 0}`).join(", ")}.`,
    );
  } else if (outcome?.kind === "sealed") {
    const rivals = outcome.stayers.filter((seat) => !outcome.unknown.includes(seat));
    if (outcome.best !== null && me !== null && outcome.unknown.length === 1 && outcome.unknown[0] === me) {
      lines.push(
        `You stayed with ${listWords(rivals.map((seat) => midSentence(name(seat))))}, the best of them holding ${shown(outcome.best)}: above ${shown(outcome.best)} you take ${pot}, ` +
          `on ${shown(outcome.best)} you share it, below you lose it. Sealed until the flip.`,
      );
    } else {
      lines.push(`${listWords(outcome.stayers.map(name))} stayed: the highest number takes ${pot}. Sealed until the flip.`);
    }
  }

  for (const bound of bounds.filter((item) => item.lap === view.lap)) {
    const line = houseLine(bound);
    if (line !== null) lines.push(line);
  }
  return lines;
}

/** The house's tell, in the shown scale. */
function houseLine(bound: Bound): string | null {
  if (bound.atMost !== undefined) {
    return `The house stays only when the highest number it sees is ${shown(bound.atMost)} or lower. It stayed: yours is ${shown(bound.atMost)} or lower.`;
  }
  if (bound.above !== undefined) {
    return `The house stays only when the highest number it sees is ${shown(bound.above)} or lower. It passed, and nothing else it sees is that high: yours is above ${shown(bound.above)}.`;
  }
  return null;
}

/** Words for an amount at this table. */
export function amount(snapshot: DuelSnapshot, value: number): string {
  return `${value} ${unit(snapshot.facts, value)}`;
}

/** "The house" reads "the house" inside a sentence; seat names and "You" are unchanged. */
function midSentence(name: string): string {
  return name.startsWith("The ") ? `the ${name.slice(4)}` : name;
}
