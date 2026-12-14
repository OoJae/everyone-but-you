"use client";

/**
 * The live Duel for one guest seat ("a", or "b" for the second pane of the split screen):
 *
 *   const { driver, ready, problem, stakedProblem, address } = useDuelDriver("a");
 *
 * - `driver` is null during server rendering and hydration, and whenever the chain cannot be used.
 * - `ready` turns true once a read-only check has passed (the network answers, the Duel has code).
 * - `problem` is a sentence for the player when no table can be played on chain; offer practice.
 * - `stakedProblem` says why two-seat tables are closed while party tables are open, or is null.
 *
 * Mounting the hook starts the slow one-time FHE setup in the background once the check passes.
 */
import { useEffect, useState } from "react";
import { missingContracts } from "../contracts.ts";
import type { SeatId } from "../guest.ts";
import { useGuest } from "../useGuest.ts";
import { DUEL_NOT_DEPLOYED, duelDriverFor, type ChainDuelDriver, type DuelCheck } from "./chain.ts";

export interface DuelDriverState {
  readonly driver: ChainDuelDriver | null;
  readonly ready: boolean;
  readonly problem: string | null;
  readonly stakedProblem: string | null;
  readonly address: `0x${string}` | null;
}

/** True when this build knows a Duel address for the current chain. */
export function duelConfigured(): boolean {
  return missingContracts(["duel"]).length === 0;
}

const checks = new WeakMap<ChainDuelDriver, Promise<DuelCheck>>();

function checkOnce(driver: ChainDuelDriver): Promise<DuelCheck> {
  let check = checks.get(driver);
  if (check === undefined) {
    check = driver.check();
    checks.set(driver, check);
    check.then((result) => {
      // A failed check (Sepolia briefly unreachable) is not remembered: the next mount asks again.
      if (result.problem !== null) checks.delete(driver);
      else driver.warmUp().catch((error: unknown) => console.warn("[duel] warm-up failed", error));
    });
  }
  return check;
}

export function useDuelDriver(seat: SeatId = "a"): DuelDriverState {
  const guest = useGuest(seat);
  const configured = duelConfigured();
  const driver = guest !== null && configured ? duelDriverFor(guest) : null;
  const [checked, setChecked] = useState<{ driver: ChainDuelDriver; result: DuelCheck } | null>(null);

  useEffect(() => {
    if (driver === null) return;
    let live = true;
    checkOnce(driver).then((result) => {
      if (live) setChecked({ driver, result });
    });
    return () => {
      live = false;
    };
  }, [driver]);

  const address = guest?.address ?? null;
  if (!configured) return { driver: null, ready: false, problem: DUEL_NOT_DEPLOYED, stakedProblem: null, address };
  if (driver === null) return { driver: null, ready: false, problem: null, stakedProblem: null, address };
  const result = checked !== null && checked.driver === driver ? checked.result : null;
  if (result !== null && result.problem !== null) {
    return { driver: null, ready: false, problem: result.problem, stakedProblem: null, address };
  }
  return { driver, ready: result !== null, problem: null, stakedProblem: result?.stakedProblem ?? null, address };
}
