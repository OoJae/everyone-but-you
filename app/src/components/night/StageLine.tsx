"use client";

/**
 * The waiting line. A chain step takes 10 to 30 seconds, so each stage gets its own words and a small
 * animation, and chain mode counts the seconds. Practice mode goes through the same stages, faster.
 */

import { useEffect, useState } from "react";
import type { NightStage } from "../../lib/night/types.ts";

export type WaitingFor = "enter" | "act" | "flip";

interface StageLineProps {
  readonly stage: NightStage | null;
  readonly waitingFor: WaitingFor;
  readonly mode: "practice" | "chain";
}

interface Line {
  readonly title: string;
  readonly detail: string;
}

export function stageLine(stage: NightStage | null, waitingFor: WaitingFor, mode: "practice" | "chain"): Line {
  const practice = mode === "practice";
  switch (stage?.kind) {
    case "funding":
      return { title: "Filling your purse", detail: "Topping up your guest key with test ETH and chips." };
    case "sealing":
      return {
        title: "Sealing your choice in wax",
        detail: practice ? "On chain, your choice and call are encrypted in this browser." : "Encrypting your choice and call in this browser.",
      };
    case "sending":
      return {
        title: waitingFor === "enter" ? "Pulling up a chair" : "Sliding it across the table",
        detail: practice ? "Practice: no transaction, same pause." : "Transaction sent. Waiting for a block.",
      };
    case "dealing":
      return waitingFor === "enter"
        ? { title: "The ghosts take their seats", detail: "Your number and theirs are drawn, encrypted." }
        : { title: "The ghosts decide", detail: "Your room is settled under encryption and the next one dealt." };
    case "decrypting":
      return {
        title: "Reading what you may read",
        detail: practice ? "On chain, the key network decrypts only what is on your access list." : "Asking the key network for the values on your access list.",
      };
    case "opening":
      return { title: "Opening the night", detail: "Every hidden value becomes public, with the key network's proof." };
    case "proving":
      return { title: "Checking the signatures", detail: "The opened values are checked and the night recomputed." };
    case undefined:
      return waitingFor === "flip"
        ? { title: "Turning your note over", detail: "" }
        : waitingFor === "enter"
          ? { title: "Lighting the candles", detail: "" }
          : { title: "Sealing your choice", detail: "" };
  }
}

export function StageLine({ stage, waitingFor, mode }: StageLineProps) {
  const line = stageLine(stage, waitingFor, mode);
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setSince(Date.now());
    setNow(Date.now());
  }, [stage?.kind]);

  useEffect(() => {
    if (mode !== "chain") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [mode]);

  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="stage" role="status" aria-live="polite" data-stage={stage?.kind ?? "starting"}>
      <StageIcon kind={stage?.kind ?? "starting"} />
      <div className="stage__text">
        <p className="stage__title">
          {line.title}
          <span className="stage__dots" aria-hidden="true">
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        </p>
        {line.detail !== "" && <p className="stage__detail">{line.detail}</p>}
      </div>
      {mode === "chain" && <span className="stage__clock" aria-hidden="true">{seconds}s</span>}
    </div>
  );
}

function StageIcon({ kind }: { kind: NightStage["kind"] | "starting" }) {
  return (
    <svg className="stage__icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false" data-kind={kind}>
      {kind === "funding" && (
        <g className="stage-anim stage-anim--stack">
          <ellipse cx="24" cy="36" rx="12" ry="4" fill="#a97a26" />
          <ellipse cx="24" cy="30" rx="12" ry="4" fill="#e3b456" />
          <ellipse className="stage-anim__drop" cx="24" cy="22" rx="12" ry="4" fill="#f6d58a" />
        </g>
      )}
      {kind === "sealing" && (
        <g className="stage-anim stage-anim--seal">
          <rect x="8" y="14" width="32" height="22" rx="2" fill="#efe3c4" />
          <circle className="stage-anim__press" cx="24" cy="25" r="8" fill="#9e2b25" />
        </g>
      )}
      {kind === "sending" && (
        <g className="stage-anim stage-anim--slide">
          <path d="M4 38h40" stroke="#5b4a33" strokeWidth="2" />
          <rect className="stage-anim__card" x="6" y="22" width="18" height="12" rx="1.5" fill="#efe3c4" />
        </g>
      )}
      {kind === "dealing" && (
        <g className="stage-anim stage-anim--ghost">
          <path d="M24 8c-8 0 -12 6 -12 14v18l4 -3l4 3l4 -3l4 3l4 -3l4 3V22c0 -8 -4 -14 -12 -14Z" fill="#e7e8ef" />
          <circle cx="20" cy="22" r="2.2" fill="#141a2a" />
          <circle cx="28" cy="22" r="2.2" fill="#141a2a" />
        </g>
      )}
      {kind === "decrypting" && (
        <g className="stage-anim stage-anim--key">
          <circle cx="16" cy="24" r="7" fill="none" stroke="#e3b456" strokeWidth="3" />
          <path d="M23 24h18M35 24v6M40 24v4" stroke="#e3b456" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {kind === "opening" && (
        <g className="stage-anim stage-anim--flip">
          <rect className="stage-anim__note" x="12" y="12" width="24" height="24" rx="2" fill="#efe3c4" />
        </g>
      )}
      {kind === "proving" && (
        <g className="stage-anim stage-anim--check">
          <circle cx="24" cy="24" r="16" fill="none" stroke="#3a4a3e" strokeWidth="3" />
          <path className="stage-anim__tick" d="M16 24l6 6l11 -12" fill="none" stroke="#8fcf9f" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
      {kind === "starting" && (
        <g className="stage-anim stage-anim--flame">
          <path d="M24 8c-6 10 -6 16 0 22c6 -6 6 -12 0 -22Z" fill="#ffd36b" />
          <rect x="19" y="30" width="10" height="12" fill="#efe3c4" />
        </g>
      )}
    </svg>
  );
}
