"use client";

import { useEffect, useRef, useState } from "react";
import { WaxSeal } from "../art/Props.tsx";
import { PaperNote } from "./Note.tsx";

/** The Note, to handle: turn it over, or try to read your own. */
export function NoteDemo() {
  const [open, setOpen] = useState(false);
  const [refused, setRefused] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const refuse = () => {
    setOpen(false);
    setRefused(false);
    // A frame apart, so a second refusal plays the shake again.
    requestAnimationFrame(() => setRefused(true));
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setRefused(false), 700);
  };

  return (
    <div className="brand-demo-note">
      <div className="brand-demo-note__stage">
        <PaperNote
          open={open}
          refused={refused}
          className="brand-demo-note__note"
          back={
            <>
              <WaxSeal className="player-note__seal" />
              <p className="player-note__blank">Everyone can read this side but you.</p>
              <p className="player-note__serial">
                <span>euint8</span>
                <span className="player-note__handle">0x8f3a…a70200</span>
                <span>access list: every seat but yours</span>
              </p>
            </>
          }
          front={
            <>
              <span className="player-note__numeral">43</span>
              <span className="player-note__caption">what everyone else reads</span>
            </>
          }
        />
      </div>
      <div className="brand-demo-note__actions">
        <button type="button" className="btn btn--gold" onClick={() => setOpen((value) => !value)} aria-pressed={open}>
          {open ? "Turn it back" : "Turn it over"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={refuse}>
          Read your own
        </button>
      </div>
      <p className="brand-demo-note__status" aria-live="polite">
        {refused ? "Refused: you are not on your own number's list." : open ? "The front: what everyone else reads." : "The back: all you ever see of your own."}
      </p>
    </div>
  );
}

/** The two curves, run side by side on demand. */
export function EaseDemo() {
  const [run, setRun] = useState(false);
  return (
    <div className="brand-ease">
      <div className="brand-ease__track" data-run={run}>
        <span className="brand-ease__dot brand-ease__dot--out" />
        <span className="brand-ease__label">--ease-out · reveals, arrivals</span>
      </div>
      <div className="brand-ease__track" data-run={run}>
        <span className="brand-ease__dot brand-ease__dot--io" />
        <span className="brand-ease__label">--ease-io · toggles, turns</span>
      </div>
      <button type="button" className="btn btn--ghost" onClick={() => setRun((value) => !value)}>
        Play the curves
      </button>
    </div>
  );
}
