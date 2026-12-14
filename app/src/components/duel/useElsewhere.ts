"use client";

/**
 * The other table this guest is still at, read while it is visiting a filling table without a seat:
 * the contract allows one unfinished table per address, so the page says so instead of a failed sit.
 */
import { useEffect, useState } from "react";
import type { ChainDuelDriver } from "../../lib/duel/chain.ts";
import { readTableOf } from "../../lib/duel/onchain.ts";
import type { DuelSnapshot } from "../../lib/duel/types.ts";

export function useElsewhere(driver: ChainDuelDriver, snapshot: DuelSnapshot): bigint | null {
  const [elsewhere, setElsewhere] = useState<bigint | null>(null);
  const id = snapshot.facts?.id ?? null;
  const visiting = snapshot.loaded && snapshot.me === null && snapshot.facts?.status === "filling";
  useEffect(() => {
    if (!visiting || id === null) {
      setElsewhere(null);
      return;
    }
    let live = true;
    readTableOf(driver.guest.address).then(
      (current) => live && setElsewhere(current !== 0n && current !== id ? current : null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [visiting, driver, id]);
  return elsewhere;
}
