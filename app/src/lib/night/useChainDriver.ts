"use client";

/**
 * The live Night for a screen: a `NightDriver` that plays on chain with this browser's guest key.
 *
 *   const { driver, ready, problem, address } = useChainDriver();
 *
 * - `driver` is null during server rendering and hydration, and whenever the chain cannot be used.
 *   The same driver is shared by every screen of the page, so a night survives moving between
 *   routes, and a reload picks an unfinished night up again on the next `enter()`.
 * - `ready` turns true once a read-only check has passed: the network answers, the Night contract
 *   exists, and the chip ledger lets it take a stake. A driver may be used before that; `ready` is
 *   for screens that want to wait.
 * - `problem` is a sentence for the player when the chain cannot be used (the contracts are not
 *   configured, the network is unreachable). Offer practice mode instead. Null otherwise.
 * - `address` is the guest account, for display and for the verify link.
 *
 * Mounting the hook also starts the slow one-time FHE setup in the background (the WASM runtime, the
 * network's encryption key, the decryption permit), so the first move does not wait for it.
 */
import { useEffect, useState } from "react";
import { missingContracts } from "../contracts.ts";
import { useGuest } from "../useGuest.ts";
import { chainDriverFor, type ChainDriver } from "./chain.ts";
import type { NightDriver } from "./types.ts";

export interface ChainDriverState {
  readonly driver: NightDriver | null;
  readonly ready: boolean;
  readonly problem: string | null;
  readonly address: `0x${string}` | null;
}

/** Shown when the app was built without the contracts' addresses. */
export const NOT_DEPLOYED_PROBLEM = "The Night is not deployed on this network yet, so only practice is open.";

/** The check runs once per driver per page, however many screens use the hook. */
const checks = new WeakMap<ChainDriver, Promise<string | null>>();

function checkOnce(driver: ChainDriver): Promise<string | null> {
  let check = checks.get(driver);
  if (check === undefined) {
    check = driver.check();
    checks.set(driver, check);
    // A failed check (Sepolia briefly unreachable) is not remembered: the next mount asks again.
    check.then((problem) => {
      if (problem !== null) checks.delete(driver);
    });
    check.then((problem) => {
      if (problem === null) driver.warmUp().catch((error: unknown) => console.warn("[night] warm-up failed", error));
    });
  }
  return check;
}

export function useChainDriver(): ChainDriverState {
  const guest = useGuest("a");
  const configured = missingContracts(["night", "chipLedger", "faucet"]).length === 0;
  const driver = guest !== null && configured ? chainDriverFor(guest) : null;
  const [checked, setChecked] = useState<{ driver: ChainDriver; problem: string | null } | null>(null);

  useEffect(() => {
    if (driver === null) return;
    let live = true;
    checkOnce(driver).then((problem) => {
      if (live) setChecked({ driver, problem });
    });
    return () => {
      live = false;
    };
  }, [driver]);

  const address = guest?.address ?? null;
  if (!configured) return { driver: null, ready: false, problem: NOT_DEPLOYED_PROBLEM, address };
  if (driver === null) return { driver: null, ready: false, problem: null, address };

  const result = checked !== null && checked.driver === driver ? checked : null;
  if (result !== null && result.problem !== null) {
    return { driver: null, ready: false, problem: result.problem, address };
  }
  return { driver, ready: result !== null, problem: null, address };
}
