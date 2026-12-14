"use client";

/**
 * The waiting line for a Duel step, on the Night's `.stage` styles. A chain step takes 10 to 30 seconds,
 * so each stage gets its own words and chain mode counts the seconds.
 */
import { useEffect, useState } from "react";
import type { DuelAction, DuelStage } from "../../lib/duel/types.ts";

const SENDING: Readonly<Record<DuelAction, string>> = {
  open: "Opening the table",
  sit: "Taking your seat",
  play: "Sliding your play across the table",
  glance: "Buying your glance",
  show: "Showing your number",
  closeLap: "Closing the lap",
  settle: "Settling the table",
  flip: "Opening every value",
  prove: "Proving the table on chain",
  cancel: "Cancelling the table",
};

export function duelStageWords(stage: DuelStage | null, action: DuelAction, mode: "practice" | "chain"): { title: string; detail: string } {
  const practice = mode === "practice";
  switch (stage?.kind) {
    case "funding":
      return { title: "Filling your purse", detail: "Topping up your guest key with test ETH, and with chips for a Duel." };
    case "sealing":
      return {
        title: "Sealing your play",
        detail: practice ? "On chain, your STAY or PASS and your call are encrypted in this browser." : "Encrypting your STAY or PASS and your call in this browser.",
      };
    case "sending":
      return {
        title: SENDING[stage.what],
        detail: practice ? "Practice: no transaction, same pause." : "Transaction sent. Waiting for a block.",
      };
    case "decrypting":
      return {
        title: "Reading what you may read",
        detail: practice ? "On chain, the key network decrypts only what is on your access list." : "Asking the key network for the values on your access list.",
      };
    case "opening":
      return {
        title: "Opening the table",
        detail: practice
          ? "The practice table turns every hidden value over. On chain each one is opened with the key network's proof."
          : "Every hidden value becomes public, with the key network's proof.",
      };
    case "proving":
      return { title: "Checking the signatures", detail: "The contract checks the opened values and replays the table." };
    case undefined:
      return { title: SENDING[action], detail: "" };
  }
}

export function DuelStageLine({ stage, action, mode }: { stage: DuelStage | null; action: DuelAction; mode: "practice" | "chain" }) {
  const line = duelStageWords(stage, action, mode);
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setSince(Date.now());
    setNow(Date.now());
  }, [stage?.kind, action]);

  useEffect(() => {
    if (mode !== "chain") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [mode]);

  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="stage" role="status" aria-live="polite" data-stage={stage?.kind ?? "starting"}>
      <svg className="stage__icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
        <g className="stage-anim stage-anim--seal">
          <rect x="8" y="14" width="32" height="22" rx="2" fill="#efe3c4" />
          <circle className="stage-anim__press" cx="24" cy="25" r="8" fill="#9e2b25" />
        </g>
      </svg>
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
      {mode === "chain" && (
        <span className="stage__clock" aria-hidden="true">
          {seconds}s
        </span>
      )}
    </div>
  );
}
