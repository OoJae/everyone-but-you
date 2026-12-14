/**
 * Where a guest key lives and how it is read back. Pure: the storage and the key generator are
 * passed in, so this runs unchanged in the browser and in tests.
 */
import type { Hex } from "viem";

/** A seat is one player in this browser. Seat "b" exists for split-screen play on one device. */
export type SeatId = "a" | "b";

export const SEATS: readonly SeatId[] = ["a", "b"];

/** The slice of the Web Storage API the guest key needs. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Versioned, so a later change of format can migrate instead of guessing. */
export function storageKeyFor(seat: SeatId): string {
  return `ebu.guest.v1.${seat}`;
}

export function seatFromStorageKey(key: string | null): SeatId | undefined {
  return SEATS.find((seat) => storageKeyFor(seat) === key);
}

export function isPrivateKey(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/.test(value);
}

/**
 * Returns the seat's stored key, creating and storing one when there is none. A stored value that is
 * not a key is replaced: it could never have signed anything, so nothing is lost.
 */
export function loadOrCreateKey(store: KeyStore, seat: SeatId, generate: () => Hex): Hex {
  const stored = store.getItem(storageKeyFor(seat));
  if (isPrivateKey(stored)) return stored;
  return createKey(store, seat, generate);
}

/** Stores a fresh key for the seat, discarding any earlier one. */
export function createKey(store: KeyStore, seat: SeatId, generate: () => Hex): Hex {
  const key = generate();
  if (!isPrivateKey(key)) throw new Error("The key generator did not return a private key.");
  store.setItem(storageKeyFor(seat), key);
  return key;
}

/** Keeps keys for the lifetime of the page. Used when the browser refuses access to localStorage. */
export function createMemoryKeyStore(): KeyStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}
