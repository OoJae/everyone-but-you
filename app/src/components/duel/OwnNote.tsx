/**
 * A seat's own card at a Duel table, seen from behind: the Night's note (same classes, same flip), but
 * with the Duel's access line. Here the number is on every other seat's list, never on its own seat's
 * unless another seat showed it.
 */
import { WaxSeal } from "../art/Props.tsx";
import { shortHandle, shown } from "./cast.ts";

interface OwnNoteProps {
  readonly handle: string | null;
  /** Raw number once it is known to this seat (the flip, or a Show), null while it is sealed. */
  readonly revealed: number | null;
  /** The access line printed under the handle. */
  readonly access: string;
  /** Shakes the note, after a refusal. */
  readonly refused?: boolean;
  /** Printed where the handle goes while there is none to show. */
  readonly pendingLabel: string;
  readonly caption?: string;
}

export function OwnNote({ handle, revealed, access, refused = false, pendingLabel, caption = "your number" }: OwnNoteProps) {
  const open = revealed !== null;
  return (
    <div className="player-note" data-open={open} data-refused={refused}>
      <div className="player-note__card">
        <div className="player-note__face player-note__back" aria-hidden={open}>
          <WaxSeal className="player-note__seal" />
          <p className="player-note__blank">
            <span className="sr-only">Your card faces away from you. </span>
            Everyone can read this side but you.
          </p>
          <p className="player-note__serial">
            <span>euint8</span>
            <span className="player-note__handle">{handle === null ? pendingLabel : shortHandle(handle, 10, 6)}</span>
            <span>{access}</span>
          </p>
        </div>
        <div className="player-note__face player-note__front" aria-hidden={!open}>
          <span className="player-note__numeral">{open ? shown(revealed) : ""}</span>
          <span className="player-note__caption">{caption}</span>
        </div>
      </div>
    </div>
  );
}

