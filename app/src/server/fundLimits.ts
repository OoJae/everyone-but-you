/**
 * Rate limits for the gas sponsor. Pure: time is passed in, so the rules can be unit tested.
 *
 * Counters live in the memory of one server process and reset at midnight UTC. They are lost on a
 * restart and are not shared between instances, which is acceptable for a testnet sponsor that
 * runs as a single process and whose real ceiling is the sponsor account's own balance.
 */

export interface FundLimits {
  readonly perAddressPerDay: number;
  readonly perIpPerDay: number;
  readonly perDay: number;
}

export type LimitCode = "ADDRESS_LIMIT" | "IP_LIMIT" | "DAILY_LIMIT";

export type Reservation =
  | { readonly ok: true; /** Gives the slot back, for a grant that was never sent. */ release(): void }
  | { readonly ok: false; readonly code: LimitCode };

export interface FundLedger {
  /** Checks all three limits and, if they allow it, counts one grant against each of them. */
  reserve(address: string, ip: string): Reservation;
}

const DAY_MS = 86_400_000;

export function createFundLedger(limits: FundLimits, now: () => number = Date.now): FundLedger {
  let day = -1;
  let total = 0;
  const byAddress = new Map<string, number>();
  const byIp = new Map<string, number>();

  function rollOver(): void {
    const today = Math.floor(now() / DAY_MS);
    if (today === day) return;
    day = today;
    total = 0;
    byAddress.clear();
    byIp.clear();
  }

  function add(counts: Map<string, number>, key: string, delta: number): void {
    const next = (counts.get(key) ?? 0) + delta;
    if (next <= 0) counts.delete(key);
    else counts.set(key, next);
  }

  return {
    reserve(address, ip) {
      rollOver();
      const addressKey = address.toLowerCase();

      // Most specific first, so the caller learns which limit is theirs to wait out.
      if ((byAddress.get(addressKey) ?? 0) >= limits.perAddressPerDay) {
        return { ok: false, code: "ADDRESS_LIMIT" };
      }
      if ((byIp.get(ip) ?? 0) >= limits.perIpPerDay) return { ok: false, code: "IP_LIMIT" };
      if (total >= limits.perDay) return { ok: false, code: "DAILY_LIMIT" };

      const reservedOn = day;
      total += 1;
      add(byAddress, addressKey, 1);
      add(byIp, ip, 1);

      let released = false;
      return {
        ok: true,
        release() {
          // A slot from a day that has since rolled over no longer exists.
          if (released || reservedOn !== day) return;
          released = true;
          total -= 1;
          add(byAddress, addressKey, -1);
          add(byIp, ip, -1);
        },
      };
    },
  };
}

/**
 * The caller's address as seen by the hosting platform's proxy.
 *
 * `X-Forwarded-For` is a list that each proxy appends to, so only its right-hand end is written by
 * infrastructure we trust; everything to the left can be invented by the caller. With one proxy in
 * front of the app (the usual case), the last entry is the real client.
 *
 * @param trustedProxies How many proxies sit between the internet and this process.
 * @returns The address, or "unknown" when there is no usable header (a direct local request).
 */
export function clientIp(forwardedFor: string | null, trustedProxies: number): string {
  const hops = (forwardedFor ?? "")
    .split(",")
    .map((hop) => hop.trim())
    .filter((hop) => hop !== "");
  return hops[hops.length - Math.max(1, trustedProxies)] ?? "unknown";
}
