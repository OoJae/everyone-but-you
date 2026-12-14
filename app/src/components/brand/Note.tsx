import { ViewTransition, type ReactNode } from "react";

/**
 * The Note: the one object this game is remembered by. A sheet of paper with two faces and a little
 * thickness, turned in 3D. Its back is what the wearer sees (blank, sealed); its front is what everyone
 * else reads (the number). The Night table, every Duel seat and the landing page all draw this one object.
 *
 * At rest the back faces the viewer; `open` turns the front to the viewer with a real 3D turn. The landing
 * page drives the turn itself (it animates `.player-note__card` directly) and lights the paper through the
 * `--sheen` and `--note-shadow` custom properties.
 *
 * `morph` gives the note the view-transition name "your-note", so it travels between pages: the landing
 * page's finale note becomes the Night table's note. A page may carry only one note with the name.
 */
interface PaperNoteProps {
  /** True when the front, the number, faces the viewer. */
  readonly open: boolean;
  /** Shakes the note, after a refusal. */
  readonly refused?: boolean;
  /** What the wearer sees. */
  readonly back: ReactNode;
  /** What everyone else reads. */
  readonly front: ReactNode;
  readonly className?: string;
  readonly morph?: boolean;
}

export function PaperNote({ open, refused = false, back, front, className, morph = false }: PaperNoteProps) {
  const note = (
    <div className={className === undefined ? "player-note" : `player-note ${className}`} data-open={open} data-refused={refused}>
      <div className="player-note__card">
        <div className="player-note__face player-note__back" aria-hidden={open}>
          {back}
          <span className="player-note__sheen" aria-hidden="true" />
        </div>
        <span className="player-note__edge" aria-hidden="true" />
        <div className="player-note__face player-note__front" aria-hidden={!open}>
          {front}
          <span className="player-note__sheen" aria-hidden="true" />
        </div>
      </div>
      <span className="player-note__shadow" aria-hidden="true" />
    </div>
  );
  if (!morph) return note;
  return (
    <ViewTransition name="your-note" share="note-morph" default="none">
      {note}
    </ViewTransition>
  );
}
