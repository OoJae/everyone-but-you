/**
 * The stamp for a good call at the end of a game: exact or near in the Night, the closest call at a
 * Duel. The words come from lib/cheer.ts; the motion stays off under prefers-reduced-motion.
 */
import type { Cheer } from "../../lib/cheer.ts";

export function CallStamp({ cheer, compact = false }: { cheer: Cheer; compact?: boolean }) {
  return (
    <div className="call-stamp" data-kind={cheer.kind} data-compact={compact} role="status">
      <span className="call-stamp__burst" aria-hidden="true" />
      <span className="call-stamp__word">{cheer.title}</span>
      <span className="call-stamp__pays">{cheer.pays}</span>
      {!compact && <span className="call-stamp__detail">{cheer.detail}</span>}
    </div>
  );
}
