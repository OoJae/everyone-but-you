"use client";

/**
 * The gauge: 64 cells, one per number the player might be wearing, shaded by the rules engine's exact
 * belief. It doubles as the call picker: click a cell, or focus the strip and use the arrow keys.
 */

import { useCallback, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { NUMBER_COUNT } from "@rules";
import type { BeliefSummary } from "../../lib/night/useNight.ts";
import { percent, shown } from "./cast.ts";

interface GaugeProps {
  readonly probabilities: readonly number[];
  readonly summary: BeliefSummary;
  /** The call marked on the strip, raw, or null for none. */
  readonly call?: number | null;
  /** Makes the strip a slider that sets the call. */
  readonly onCall?: (call: number) => void;
  /** The true number after the flip, raw. */
  readonly truth?: number | null;
  readonly label?: string;
  readonly compact?: boolean;
}

const TICKS = [1, 16, 32, 48, 64];

/**
 * True when the most likely number is worth naming: at least half again as likely as an even share of the
 * numbers still possible. On a flat read ("1 (2%)") naming one would only mislead.
 */
function standsOut(summary: BeliefSummary): boolean {
  return summary.possible > 0 && summary.modeChance >= 1.5 / summary.possible;
}

export function Gauge({ probabilities, summary, call = null, onCall, truth = null, label = "Your number", compact = false }: GaugeProps) {
  const strip = useRef<HTMLDivElement>(null);
  const peak = Math.max(...probabilities, 1e-9);
  const interactive = onCall !== undefined;

  const pick = useCallback(
    (clientX: number) => {
      const element = strip.current;
      if (element === null || onCall === undefined) return;
      const box = element.getBoundingClientRect();
      const index = Math.floor(((clientX - box.left) / box.width) * NUMBER_COUNT);
      onCall(Math.min(NUMBER_COUNT - 1, Math.max(0, index)));
    },
    [onCall],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pick(event.clientX);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (interactive && event.currentTarget.hasPointerCapture(event.pointerId)) pick(event.clientX);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (onCall === undefined) return;
    const now = call ?? summary.mode;
    const moves: Record<string, number> = {
      ArrowLeft: now - 1,
      ArrowDown: now - 1,
      ArrowRight: now + 1,
      ArrowUp: now + 1,
      PageDown: now - 8,
      PageUp: now + 8,
      Home: 0,
      End: NUMBER_COUNT - 1,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    onCall(Math.min(NUMBER_COUNT - 1, Math.max(0, next)));
  };

  const lowPct = (summary.low / NUMBER_COUNT) * 100;
  const widthPct = ((summary.high - summary.low + 1) / NUMBER_COUNT) * 100;

  return (
    <figure className="gauge" data-compact={compact} data-interactive={interactive}>
      <figcaption className="gauge__caption">
        <span className="gauge__label">{label}</span>
        <span className="gauge__words" aria-live="polite">
          {summary.words}
        </span>
      </figcaption>
      <div
        ref={strip}
        className="gauge__strip"
        role={interactive ? "slider" : "img"}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? "Your call: the number you think you wear" : `Belief about your number: ${summary.words}`}
        aria-valuemin={interactive ? 1 : undefined}
        aria-valuemax={interactive ? NUMBER_COUNT : undefined}
        aria-valuenow={interactive && call !== null ? shown(call) : undefined}
        aria-valuetext={
          interactive && call !== null ? `${shown(call)}, ${percent(probabilities[call] ?? 0)} likely` : undefined
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      >
        <div className="gauge__likely" style={{ left: `${lowPct}%`, width: `${widthPct}%` }} aria-hidden="true" />
        {probabilities.map((chance, n) => {
          const level = chance / peak;
          const style = { "--level": level.toFixed(3) } as CSSProperties;
          return (
            <span
              key={n}
              className="gauge__cell"
              style={style}
              data-zero={chance === 0}
              data-call={call === n}
              data-truth={truth === n}
              title={`${shown(n)}: ${percent(chance)}`}
            />
          );
        })}
        {call !== null && (
          <span className="gauge__pin" style={{ left: `${((call + 0.5) / NUMBER_COUNT) * 100}%` }} aria-hidden="true">
            <span className="gauge__pin-label">{shown(call)}</span>
          </span>
        )}
      </div>
      <div className="gauge__scale" aria-hidden="true">
        {TICKS.map((tick) => (
          <span key={tick} style={{ left: `${((tick - 0.5) / NUMBER_COUNT) * 100}%` }}>
            {tick}
          </span>
        ))}
      </div>
      {!compact && (
        <p className="gauge__foot">
          {standsOut(summary) ? (
            <>
              Most likely <strong>{shown(summary.mode)}</strong> ({percent(summary.modeChance)}) ·{" "}
            </>
          ) : (
            <>No single number stands out · </>
          )}
          {summary.possible} of {NUMBER_COUNT} still possible
        </p>
      )}
    </figure>
  );
}
