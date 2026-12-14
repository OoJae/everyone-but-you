/**
 * The paper notes: the ones stuck to the ghosts' foreheads, which the player can read, and the player's
 * own, which faces away until the flip.
 */

import type { CSSProperties } from "react";
import { WaxSeal } from "../art/Props.tsx";
import { shortHandle, shown } from "./cast.ts";

export type Lens = "player" | "chain";

interface GhostNoteProps {
  /** Raw 0 to 63. */
  readonly value: number;
  readonly handle: string | null;
  readonly lens: Lens;
  /** Degrees of tilt, so no two notes sit the same way. */
  readonly tilt?: number;
  readonly label: string;
}

/** A note on a ghost's forehead. The player may decrypt it, so the player lens shows the number. */
export function GhostNote({ value, handle, lens, tilt = 0, label }: GhostNoteProps) {
  const style = { "--tilt": `${tilt}deg` } as CSSProperties;
  return (
    <div className="note note--ghost" style={style} data-lens={lens}>
      {lens === "player" ? (
        <span className="note__numeral" aria-label={`${label} wears ${shown(value)}`}>
          {shown(value)}
        </span>
      ) : (
        <span className="note__cipher" aria-label={`${label}'s number as the chain holds it: a ciphertext handle`}>
          <span className="note__type">euint8</span>
          <span className="note__handle">{shortHandle(handle, 6, 4)}</span>
        </span>
      )}
    </div>
  );
}

interface PlayerNoteProps {
  readonly handle: string | null;
  /** Raw number once the night is open, null while it is sealed. */
  readonly revealed: number | null;
  /** Practice mode's handles are stand-ins; the note says so. */
  readonly simulated: boolean;
  /** Shakes the note, after the mirror refuses. */
  readonly refused?: boolean;
  /** Printed where the handle goes while there is none to show. */
  readonly pendingLabel?: string;
}

/**
 * The hero object: the player's own note, seen from behind. Blank paper, a wax seal and the handle printed
 * small like a serial number. At the flip it turns over and shows the number.
 */
export function PlayerNote({ handle, revealed, simulated, refused = false, pendingLabel = "sealing…" }: PlayerNoteProps) {
  const open = revealed !== null;
  return (
    <div className="player-note" data-open={open} data-refused={refused}>
      <div className="player-note__card">
        <div className="player-note__face player-note__back" aria-hidden={open}>
          <WaxSeal className="player-note__seal" />
          <p className="player-note__blank">
            <span className="sr-only">Your note faces away from you. </span>
            Everyone can read this side but you.
          </p>
          <p className="player-note__serial">
            <span>euint8</span>
            <span className="player-note__handle">{handle === null ? pendingLabel : shortHandle(handle, 10, 6)}</span>
            <span>{simulated ? "practice stand-in" : "access list: nobody"}</span>
          </p>
        </div>
        <div className="player-note__face player-note__front" aria-hidden={!open}>
          <span className="player-note__numeral">{open ? shown(revealed) : ""}</span>
          <span className="player-note__caption">your number</span>
        </div>
      </div>
    </div>
  );
}
