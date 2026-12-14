/**
 * Where a coach mark goes: beside the element it describes, on the first side where it fits whole
 * without covering it, and inside the viewport below the sticky header. Pure, so it is tested.
 */

export interface Box {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export type Side = "right" | "left" | "below" | "above";

export interface Placement {
  readonly top: number;
  readonly left: number;
  readonly side: Side;
  /** Where along the card's edge the arrow points at the target, in px from the card's top or left. */
  readonly arrow: number;
}

export interface Room {
  readonly width: number;
  readonly height: number;
  /** The first usable pixel from the top: under the sticky header. */
  readonly top: number;
}

const GAP = 14;
const MARGIN = 12;

/** Places a card of `card`'s size next to `target`, trying `order` in turn. */
export function placeCoach(target: Box, card: { width: number; height: number }, room: Room, order: readonly Side[]): Placement {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  const midX = target.left + target.width / 2;
  const midY = target.top + target.height / 2;
  const topFor = () => clamp(midY - card.height / 2, room.top + MARGIN, room.height - card.height - MARGIN);
  const leftFor = () => clamp(midX - card.width / 2, MARGIN, room.width - card.width - MARGIN);

  const at = (side: Side): Placement & { fits: boolean } => {
    switch (side) {
      case "right": {
        const left = target.left + target.width + GAP;
        const top = topFor();
        return { side, left, top, arrow: midY - top, fits: left + card.width <= room.width - MARGIN };
      }
      case "left": {
        const left = target.left - GAP - card.width;
        const top = topFor();
        return { side, left, top, arrow: midY - top, fits: left >= MARGIN };
      }
      case "below": {
        const top = target.top + target.height + GAP;
        const left = leftFor();
        return { side, left, top, arrow: midX - left, fits: top + card.height <= room.height - MARGIN };
      }
      case "above": {
        const top = target.top - GAP - card.height;
        const left = leftFor();
        return { side, left, top, arrow: midX - left, fits: top >= room.top + MARGIN };
      }
    }
  };

  const tried = order.map(at);
  const fit = tried.find((place) => place.fits);
  if (fit !== undefined) return finish(fit, card);

  // Nowhere whole: below or above, whichever leaves more of the card on screen, kept inside the viewport.
  const below = room.height - (target.top + target.height);
  const above = target.top - room.top;
  const side: Side = below >= above ? "below" : "above";
  const place = at(side);
  const top = clamp(place.top, room.top + MARGIN, room.height - card.height - MARGIN);
  return finish({ ...place, top }, card);
}

/**
 * How far to scroll (a change in scrollY, 0 for none) so the card fits whole beside the target on the
 * first side in `order` that can fit at all, with the target fully in view. On a phone that usually
 * means making room above or below the target; null when no side can fit whole at any scroll.
 */
export function coachScroll(target: Box, card: { width: number; height: number }, room: Room, order: readonly Side[]): number | null {
  // Each side allows the target's top (in the viewport) to sit within [low, high].
  const visible = { low: room.top + MARGIN, high: room.height - MARGIN - target.height };
  const range = (side: Side): { low: number; high: number } | null => {
    switch (side) {
      case "right":
        return target.left + target.width + GAP + card.width <= room.width - MARGIN ? visible : null;
      case "left":
        return target.left - GAP - card.width >= MARGIN ? visible : null;
      case "above":
        return { low: room.top + MARGIN + card.height + GAP, high: visible.high };
      case "below":
        return { low: visible.low, high: room.height - MARGIN - card.height - GAP - target.height };
    }
  };
  for (const side of order) {
    const allowed = range(side);
    if (allowed === null || allowed.low > allowed.high) continue;
    if (target.top < allowed.low) return Math.round(target.top - allowed.low);
    if (target.top > allowed.high) return Math.round(target.top - allowed.high);
    return 0;
  }
  return null;
}

function finish(place: Placement, card: { width: number; height: number }): Placement {
  const length = place.side === "left" || place.side === "right" ? card.height : card.width;
  return { side: place.side, top: Math.round(place.top), left: Math.round(place.left), arrow: Math.round(Math.max(18, Math.min(place.arrow, length - 18))) };
}
