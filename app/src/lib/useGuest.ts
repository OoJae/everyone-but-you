"use client";

import { useCallback, useSyncExternalStore } from "react";
import { getGuest, subscribeGuests, type Guest, type SeatId } from "./guest.ts";

/**
 * The guest for a seat. `null` while the page is rendered on the server and during hydration, the
 * guest from the first client render onward.
 */
export function useGuest(seat: SeatId = "a"): Guest | null {
  const getSnapshot = useCallback(() => getGuest(seat), [seat]);
  return useSyncExternalStore(subscribeGuests, getSnapshot, getServerSnapshot);
}

function getServerSnapshot(): null {
  return null;
}
