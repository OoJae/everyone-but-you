/**
 * A seat's own card at a Duel table, seen from behind: the shared Note (same object as the Night's), with
 * the Duel's access line. Here the number is on every other seat's list, never on its own seat's unless
 * another seat showed it. It does not morph between pages: the split screen shows two of them at once.
 */
import { WaxSeal } from "../art/Props.tsx";
import { PaperNote } from "../brand/Note.tsx";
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
    <PaperNote
      open={open}
      refused={refused}
      back={
        <>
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
        </>
      }
      front={
        <>
          <span className="player-note__numeral">{open ? shown(revealed) : ""}</span>
          <span className="player-note__caption">{caption}</span>
        </>
      }
    />
  );
}
