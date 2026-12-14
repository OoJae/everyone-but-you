/**
 * What a Duel page shows instead of a table: the chain is closed (the Duel is not deployed here, or the
 * network is not answering) with practice offered, or the guest key and encryption are being prepared.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { NETWORK } from "./network.ts";

export function DuelClosed({ problem, title = "The live tables are closed", children }: { problem: string; title?: string; children?: ReactNode }) {
  return (
    <section className="chain-gate" aria-live="polite">
      <p className="eyebrow">{NETWORK}</p>
      <h1 className="chain-gate__title">{title}</h1>
      <p className="chain-gate__problem">{problem}</p>
      {children ?? <p>Practice is the same table on the same rules engine, against the house bot, without the chain.</p>}
      <div className="panel__row">
        <Link className="btn btn--gold" href="/duel/practice">
          Practice against the house
        </Link>
        <Link className="btn btn--ghost" href="/duel">
          The Duel
        </Link>
      </div>
    </section>
  );
}

export function DuelLoading({ what = "Preparing your guest key and the encryption keys." }: { what?: string }) {
  return (
    <section className="chain-gate" aria-live="polite">
      <p className="eyebrow">{NETWORK}</p>
      <h1 className="chain-gate__title">Setting the table</h1>
      <p>{what} This takes a few seconds the first time.</p>
      <div className="chain-gate__spinner" aria-hidden="true" />
      <p className="panel__fine">
        Taking too long? <Link className="link" href="/duel/practice">Practice against the house</Link> while it loads.
      </p>
    </section>
  );
}
