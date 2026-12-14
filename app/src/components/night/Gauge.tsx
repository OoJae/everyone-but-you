"use client";

/**
 * The gauge: 64 cells, one per number the player might be wearing, shaded by the rules engine's exact
 * belief. It doubles as the call picker: click a cell, or focus the strip and use the arrow keys.
 */

import { useCallback, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { NUMBER_COUNT } from "@rules";
import { peakOf, type BeliefSummary } from "../../lib/night/useNight.ts";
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
          <PeakWords summary={summary} />
          {" · "}
          {summary.possible} of {NUMBER_COUNT} still possible
        </p>
      )}
    </figure>
  );
}

/**
 * The top of the read in words. A number is named only when it stands out (`peakOf`); a tie for the top
 * is named as a tie, since the lowest of equals is no likelier than the rest.
 */
function PeakWords({ summary }: { summary: BeliefSummary }) {
  const peak = peakOf(summary);
  const chance = percent(summary.modeChance);
  switch (peak.kind) {
    case "flat":
      return <>No single number stands out</>;
    case "one":
      return (
        <>
          Most likely <strong>{shown(peak.number)}</strong> ({chance})
        </>
      );
    case "run":
      return (
        <>
          <strong>
            {shown(peak.low)} {peak.high - peak.low === 1 ? "and" : "to"} {shown(peak.high)}
          </strong>{" "}
          equally likely ({chance} each)
        </>
      );
    case "spread":
      return (
        <>
          <strong>{peak.count} values</strong> equally likely ({chance} each)
        </>
      );
  }
}
