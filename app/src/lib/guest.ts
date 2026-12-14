/**
 * Guest accounts. A guest is a key the browser makes for itself and keeps in localStorage, so a
 * player never installs a wallet and never sees a signature prompt. Two independent guests can
 * exist in one browser (seats "a" and "b") for split-screen play.
 *
 * The key is stored unencrypted: anything that can run script on this origin can read it. It is a
 * throwaway testnet key that only ever holds sponsored gas, and it must stay that way.
 */
import {
  createWalletClient,
  type Address,
  type Chain,
  type Hex,
  type Transport,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { chain, createTransport } from "./chain.ts";
import {
  createKey,
  createMemoryKeyStore,
  loadOrCreateKey,
  seatFromStorageKey,
  type KeyStore,
  type SeatId,
} from "./guestKey.ts";

export { SEATS, type SeatId } from "./guestKey.ts";

export type GuestWalletClient = WalletClient<Transport, Chain, PrivateKeyAccount>;

export interface Guest {
  readonly seat: SeatId;
  readonly address: Address;
  readonly account: PrivateKeyAccount;
  /** Signs locally with the guest key and broadcasts through the failover transport. */
  readonly walletClient: GuestWalletClient;
  /** False when the browser refused localStorage: the key then lasts only until the page closes. */
  readonly persistent: boolean;
}

const guests = new Map<SeatId, Guest>();
const listeners = new Set<() => void>();
let keyStore: { store: KeyStore; persistent: boolean } | undefined;
let watchingOtherTabs = false;

function requireBrowser(): void {
  if (typeof window === "undefined") {
    throw new Error("Guest keys exist only in the browser. Call this from a client component.");
  }
}

/** localStorage when the browser allows it (private modes and strict settings may not), else memory. */
function resolveKeyStore(): { store: KeyStore; persistent: boolean } {
  if (keyStore !== undefined) return keyStore;
  try {
    const probe = "ebu.probe";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    keyStore = { store: window.localStorage, persistent: true };
  } catch {
    keyStore = { store: createMemoryKeyStore(), persistent: false };
  }
  return keyStore;
}

/**
 * Builds a guest around an existing key. The browser path goes through `getGuest`; this is exported
 * for scripts and tests, which have no localStorage.
 */
export function guestFromKey(seat: SeatId, privateKey: Hex, persistent = false): Guest {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({ account, chain, transport: createTransport() });
  return { seat, address: account.address, account, walletClient, persistent };
}

/**
 * The guest for a seat, created on first use. Repeated calls return the same object, which makes
 * it safe to use as a React snapshot.
 */
export function getGuest(seat: SeatId = "a"): Guest {
  requireBrowser();
  const existing = guests.get(seat);
  if (existing !== undefined) return existing;

  const { store, persistent } = resolveKeyStore();
  const guest = guestFromKey(seat, loadOrCreateKey(store, seat, generatePrivateKey), persistent);
  guests.set(seat, guest);
  return guest;
}

/**
 * Throws the seat's key away and makes a new one. Whatever the old key held is lost: there is no
 * copy of it anywhere.
 */
export function replaceGuest(seat: SeatId): Guest {
  requireBrowser();
  const { store, persistent } = resolveKeyStore();
  const guest = guestFromKey(seat, createKey(store, seat, generatePrivateKey), persistent);
  guests.set(seat, guest);
  notify();
  return guest;
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Another tab of this browser replaced a key: drop the cached guest so the next read reloads it. */
function watchOtherTabs(): void {
  if (watchingOtherTabs) return;
  watchingOtherTabs = true;
  window.addEventListener("storage", (event) => {
    const seat = seatFromStorageKey(event.key);
    if (seat === undefined) return;
    guests.delete(seat);
    notify();
  });
}

/** Notifies when a seat's guest changes, here or in another tab of the same browser. */
export function subscribeGuests(listener: () => void): () => void {
  watchOtherTabs();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
