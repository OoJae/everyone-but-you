"use client";

/**
 * /duel/[id]: one seat's view of a table on chain, with this browser's guest key (seat "a"). A visitor
 * with a free seat may take it; a visitor without one watches and is pointed to the verify page.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ChainDuelDriver } from "../../lib/duel/chain.ts";
import { toDuelChainError } from "../../lib/duel/errors.ts";
import { loadHouseStatus } from "../../lib/duel/house.ts";
import { parseTableId } from "../../lib/duel/invite.ts";
import { useDuel } from "../../lib/duel/useDuel.ts";
import { useDuelDriver } from "../../lib/duel/useDuelDriver.ts";
import { revertOf } from "../../lib/revert.ts";
import { shortHandle } from "./cast.ts";
import { DuelClosed, DuelLoading } from "./DuelGate.tsx";
import { DuelSeat } from "./DuelSeat.tsx";
import { useElsewhere } from "./useElsewhere.ts";

export function DuelTablePage({ rawId }: { rawId: string }) {
  const id = parseTableId(rawId);
  const { driver, ready, problem, stakedProblem, address } = useDuelDriver("a");

  if (id === null) {
    return (
      <DuelClosed problem={`"${rawId}" is not a table number. Table numbers are whole numbers from 1.`} title="Not a table">
        <p>
          Open a table or paste an invite on <Link className="link" href="/duel">the Duel&apos;s page</Link>.
        </p>
      </DuelClosed>
    );
  }
  if (problem !== null) return <DuelClosed problem={problem} />;
  if (driver === null || !ready) return <DuelLoading />;
  return <ChainSeat driver={driver} id={id} stakedProblem={stakedProblem} address={address} />;
}

function ChainSeat({
  driver,
  id,
  stakedProblem,
  address,
}: {
  driver: ChainDuelDriver;
  id: bigint;
  stakedProblem: string | null;
  address: `0x${string}` | null;
}) {
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setLoadError(null);
    // Learn the house's addresses, so its seat is named "The house" rather than by its address.
    void loadHouseStatus();
    driver.watch(id);
    driver.refresh().catch((error: unknown) => {
      if (!live) return;
      setLoadError(
        revertOf(error)?.name === "UnknownTable" ? `There is no table #${id} on this contract.` : toDuelChainError(error, "load").message,
      );
    });
    return () => {
      live = false;
    };
  }, [driver, id, attempt]);

  const duel = useDuel(driver);
  const { snapshot } = duel;
  const elsewhere = useElsewhere(driver, snapshot);

  if (loadError !== null && snapshot.facts === null) {
    return (
      <DuelClosed problem={loadError} title={`Table #${id}`}>
        <div className="panel__row" style={{ justifyContent: "center" }}>
          <button type="button" className="btn btn--ghost" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      </DuelClosed>
    );
  }

  return (
    <DuelSeat
      duel={duel}
      keyboard
      elsewhere={elsewhere}
      stakedProblem={stakedProblem}
      caption={
        address === null ? undefined : (
          <>
            Playing as guest <code>{shortHandle(address, 6, 4)}</code>, a key kept in this browser. No wallet needed.
          </>
        )
      }
    />
  );
}
