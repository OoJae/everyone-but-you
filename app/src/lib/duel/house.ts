/**
 * The browser's side of the house seat (src/server/house.ts): whether the house is playing on this
 * site, asking it to sit at a table, and knowing its addresses so the screens can name its seat.
 */
import type { Address } from "viem";

export interface HouseStatus {
  readonly enabled: boolean;
  readonly free: number;
  readonly addresses: readonly Address[];
}

export type HouseTableState =
  | { readonly stage: "sitting" | "playing" | "settling" | "proving" }
  | { readonly stage: "done"; readonly proven: boolean }
  | { readonly stage: "failed"; readonly message: string };

export class HouseRequestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "HouseRequestError";
    this.code = code;
  }
}

const known = new Set<string>();
let statusLoad: Promise<HouseStatus> | undefined;

/** The house's status, read once per page load. A site without the route answers "not playing". */
export function loadHouseStatus(): Promise<HouseStatus> {
  statusLoad ??= fetch("/api/house", { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<HouseStatus>) : { enabled: false, free: 0, addresses: [] }))
    .catch(() => ({ enabled: false, free: 0, addresses: [] }))
    .then((status) => {
      rememberHouse(status.addresses);
      return status;
    });
  return statusLoad;
}

/** Records addresses as the house's seats. `loadHouseStatus` calls it; tests call it directly. */
export function rememberHouse(addresses: readonly string[]): void {
  for (const address of addresses) known.add(address.toLowerCase());
}

/** True when `address` is one of the house's seats (once `loadHouseStatus` has answered). */
export function isHouse(address: string | null | undefined): boolean {
  return address != null && known.has(address.toLowerCase());
}

/** Asks the house to take the empty seat of two-seat table `id`. */
export async function inviteHouse(id: bigint): Promise<Address> {
  const response = await fetch("/api/house", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ table: id.toString() }),
  });
  const body = (await response.json().catch(() => null)) as
    | { address: Address }
    | { error: { code: string; message: string } }
    | null;
  if (body === null || "error" in body || !response.ok) {
    const error = body !== null && "error" in body ? body.error : undefined;
    throw new HouseRequestError(error?.code ?? "BAD_RESPONSE", error?.message ?? `The house answered with HTTP ${response.status}.`);
  }
  known.add(body.address.toLowerCase());
  return body.address;
}

/** What the house is doing at table `id`, as far as this server knows. */
export async function houseTableState(id: bigint): Promise<HouseTableState | null> {
  const response = await fetch(`/api/house?table=${id.toString()}`, { cache: "no-store" });
  if (!response.ok) return null;
  const body = (await response.json()) as { state: HouseTableState | null };
  return body.state;
}
