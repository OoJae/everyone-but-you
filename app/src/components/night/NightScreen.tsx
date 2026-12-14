"use client";

/**
 * The /night screen: practice by default, the live chain with `?mode=chain`. Both feed the same table.
 */

import Link from "next/link";
import { useCallback, useState } from "react";
import { PracticeDriver } from "../../lib/night/practice.ts";
import { useChainDriver } from "../../lib/night/useChainDriver.ts";
import { shortHandle } from "./cast.ts";
import { NightTable } from "./NightTable.tsx";

export type NightMode = "practice" | "chain";

export function NightScreen({ mode }: { mode: NightMode }) {
  return mode === "chain" ? <ChainNight /> : <PracticeNight />;
}

function PracticeNight() {
  const [night, setNight] = useState(() => ({ key: 0, driver: new PracticeDriver() }));
  const again = useCallback(() => {
    setNight((n) => ({ key: n.key + 1, driver: new PracticeDriver() }));
    window.scrollTo({ top: 0 });
  }, []);
  return <NightTable key={night.key} driver={night.driver} onAgain={again} />;
}

function ChainNight() {
  const { driver, ready, problem, address } = useChainDriver();
  const [key, setKey] = useState(0);
  const again = useCallback(() => {
    setKey((k) => k + 1);
    window.scrollTo({ top: 0 });
  }, []);

  if (driver !== null && ready) {
    return (
      <>
        {address !== null && (
          <p className="guest-line">
            Playing as guest <code>{shortHandle(address, 6, 4)}</code>, a key kept in this browser. No wallet needed.
          </p>
        )}
        <NightTable key={key} driver={driver} onAgain={again} />
      </>
    );
  }

  return (
    <section className="chain-gate" aria-live="polite">
      <p className="eyebrow">Sepolia</p>
      {problem !== null ? (
        <>
          <h1 className="chain-gate__title">The live table is closed</h1>
          <p className="chain-gate__problem">{problem}</p>
          <p>Practice is the same game on the same rules engine, without the chain.</p>
          <div className="panel__row">
            <Link className="btn btn--gold" href="/night">
              Play practice
            </Link>
            <Link className="btn btn--ghost" href="/judges">
              For judges
            </Link>
          </div>
        </>
      ) : (
        <>
          <h1 className="chain-gate__title">Setting the table</h1>
          <p>Preparing your guest key and the encryption keys. This takes a few seconds the first time.</p>
          <div className="chain-gate__spinner" aria-hidden="true" />
          <p className="panel__fine">
            Taking too long? <Link className="link" href="/night">Play practice</Link> while it loads.
          </p>
        </>
      )}
    </section>
  );
}
