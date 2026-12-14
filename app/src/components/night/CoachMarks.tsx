"use client";

/**
 * The first-night guide: four short coach marks, each pointing at one part of the table. Skippable, shown
 * once per browser, and reopened from the table's "?" button.
 */

import { useEffect, useRef } from "react";
import { CALL_EXACT, CALL_FEE, CALL_NEAR, CALL_NEAR_RANGE, COIN_COUNT } from "@rules";

export type CoachTarget = "note" | "nerve" | "choice" | "call";

export interface CoachStep {
  readonly target: CoachTarget;
  readonly title: string;
  readonly body: string;
}

export const COACH_STEPS: readonly CoachStep[] = [
  {
    target: "note",
    title: "This is your number",
    body: "A note on your forehead, 1 to 64. The ghosts can see it; you only see the back. Its ciphertext is on nobody's access list until the night ends, yours included.",
  },
  {
    target: "nerve",
    title: "Watch their nerve",
    body: `Each ghost looks at the highest number it can see: yours or the other ghost's, never its own. If that beats its nerve it usually bolts (${COIN_COUNT - 1} times in ${COIN_COUNT}). Who bolts tells you about your number.`,
  },
  {
    target: "choice",
    title: "Stay or pass",
    body: "Stay to put your number against the ghosts still seated: highest number takes the pot. Pass to give up your ante. You only learn won, tied or lost.",
  },
  {
    target: "call",
    title: "Name your number",
    body: `The gauge is your exact read on your own number. In the last room you call it: exact pays ${CALL_EXACT} and within ${CALL_NEAR_RANGE} pays ${CALL_NEAR}, for a ${CALL_FEE}-chip fee.`,
  },
];

const STORAGE_KEY = "eby:guide:v1";

/** True when this browser has not finished or skipped the guide. */
export function guideWanted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

export function markGuideSeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "seen");
  } catch {
    // Private mode: the guide will show again next time, which is harmless.
  }
}

interface CoachMarksProps {
  readonly step: number;
  readonly onStep: (step: number | null) => void;
}

export function CoachMarks({ step, onStep }: CoachMarksProps) {
  const card = useRef<HTMLDivElement>(null);
  const current = COACH_STEPS[step];
  const last = step === COACH_STEPS.length - 1;

  useEffect(() => {
    card.current?.querySelector<HTMLButtonElement>("[data-primary]")?.focus({ preventScroll: true });
    if (current === undefined) return;
    const target = document.querySelector(`[data-coach-target="${current.target}"]`);
    target?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [current]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  });

  if (current === undefined) return null;

  function finish() {
    markGuideSeen();
    onStep(null);
  }

  return (
    <div className="coach" role="dialog" aria-modal="false" aria-labelledby="coach-title" ref={card}>
      <p className="coach__count">
        {step + 1} / {COACH_STEPS.length}
      </p>
      <h2 className="coach__title" id="coach-title">
        {current.title}
      </h2>
      <p className="coach__body">{current.body}</p>
      <div className="coach__actions">
        <button type="button" className="btn btn--quiet" onClick={finish}>
          Skip guide
        </button>
        {step > 0 && (
          <button type="button" className="btn btn--ghost" onClick={() => onStep(step - 1)}>
            Back
          </button>
        )}
        <button
          type="button"
          className="btn btn--gold"
          data-primary
          onClick={(event) => {
            event.stopPropagation();
            if (last) finish();
            else onStep(step + 1);
          }}
        >
          {last ? "Play" : "Next"}
        </button>
      </div>
    </div>
  );
}
