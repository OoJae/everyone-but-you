"use client";

/**
 * /duel/split: both seats of one duel in one window, each with its own guest key ("a" and "b").
 *
 * Seat a opens the table; once that transaction is mined, seat b sits, which fills the table and deals.
 * Each guest's transactions queue on its own key, and b's sit is sent only after a's open has a receipt,
 * so the order cannot cross. The strip between the panes follows one ciphertext, seat a's number: the
 * key network decrypts it for guest b and refuses it to guest a.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChainDuelDriver } from "../../lib/duel/chain.ts";
import { parseTableId } from "../../lib/duel/invite.ts";
import { readTableOf } from "../../lib/duel/onchain.ts";
import type { OwnAnswer } from "../../lib/duel/types.ts";
import { useDuel, messageOf, type DuelController } from "../../lib/duel/useDuel.ts";
import { useDuelDriver } from "../../lib/duel/useDuelDriver.ts";
import { shortHandle, shown } from "./cast.ts";
import styles from "./duel.module.css";
import { DuelClosed, DuelLoading } from "./DuelGate.tsx";
import { DuelSeat } from "./DuelSeat.tsx";
import { DuelStageLine } from "./DuelStageLine.tsx";
import { useElsewhere } from "./useElsewhere.ts";
import { NETWORK } from "./network.ts";

const SPLIT_PATH = "/duel/split";

export function DuelSplit({ rawTable }: { rawTable: string | null }) {
  const table = rawTable === null ? null : parseTableId(rawTable);
  const a = useDuelDriver("a");
  const b = useDuelDriver("b");
  const problem = a.problem ?? b.problem;
  if (problem !== null) return <DuelClosed problem={problem} />;
  if (a.driver === null || b.driver === null || !a.ready || !b.ready) {
    return <DuelLoading what="Preparing two guest keys, one per seat, and the encryption keys." />;
  }
  if (a.stakedProblem !== null) {
    return (
      <DuelClosed problem={a.stakedProblem} title="The split screen needs a two-seat duel">
        <p>The split screen plays one two-seat duel with two guest keys, and two-seat tables take a stake.</p>
      </DuelClosed>
    );
  }
  return <SplitTable a={a.driver} b={b.driver} initial={table} />;
}

function SplitTable({ a, b, initial }: { a: ChainDuelDriver; b: ChainDuelDriver; initial: bigint | null }) {
  const duelA = useDuel(a, { autoSettle: true });
  // One settle is enough: seat a sends it, and seat b offers the button only if a's attempt failed.
  const duelB = useDuel(b, { autoSettle: false });
  const [table, setTable] = useState<bigint | null>(initial);
  const [resuming, setResuming] = useState(initial === null);
  const [dealing, setDealing] = useState(false);
  const [dealError, setDealError] = useState<string | null>(null);
  const elsewhereA = useElsewhere(a, duelA.snapshot);
  const elsewhereB = useElsewhere(b, duelB.snapshot);

  const follow = useCallback(
    (id: bigint) => {
      a.watch(id);
      b.watch(id);
      setTable(id);
      window.history.replaceState(null, "", `${SPLIT_PATH}?table=${id}`);
      void a.refresh().catch(() => undefined);
      void b.refresh().catch(() => undefined);
    },
    [a, b],
  );

  // Without ?table=, pick up the table guest a is still at, if any.
  useEffect(() => {
    if (initial !== null) {
      follow(initial);
      return;
    }
    let live = true;
    readTableOf(a.guest.address).then(
      (current) => {
        if (!live) return;
        if (current !== 0n) follow(current);
        setResuming(false);
      },
      () => live && setResuming(false),
    );
    return () => {
      live = false;
    };
  }, [initial, a, follow]);

  const deal = async () => {
    if (dealing) return;
    setDealing(true);
    setDealError(null);
    try {
      const id = await duelA.open(2);
      if (id === null) return;
      follow(id);
      // a's open has a receipt by now; b's sit fills the table and deals.
      await duelB.sit();
    } catch (error) {
      setDealError(messageOf(error));
    } finally {
      setDealing(false);
    }
  };

  const again = useCallback(() => {
    a.forget();
    b.forget();
    setTable(null);
    window.history.replaceState(null, "", SPLIT_PATH);
    window.scrollTo({ top: 0 });
  }, [a, b]);

  if (table === null) {
    return (
      <SplitIntro
        a={a}
        b={b}
        resuming={resuming}
        dealing={dealing}
        duelA={duelA}
        error={dealError ?? (duelA.failed === "open" ? duelA.error : null)}
        onDeal={() => void deal()}
        onDismiss={() => {
          setDealError(null);
          duelA.dismiss();
        }}
      />
    );
  }

  return (
    <div className={styles.split}>
      <section className={styles.pane} aria-label="Guest a">
        <DuelSeat
          duel={duelA}
          compact
          caption={<GuestCaption name="a" driver={a} />}
          elsewhere={elsewhereA}
          onAgain={again}
        />
      </section>
      <SplitStrip duelA={duelA} duelB={duelB} />
      <section className={styles.pane} aria-label="Guest b">
        <DuelSeat
          duel={duelB}
          compact
          caption={<GuestCaption name="b" driver={b} />}
          elsewhere={elsewhereB}
          onAgain={again}
        />
      </section>
    </div>
  );
}

function GuestCaption({ name, driver }: { name: "a" | "b"; driver: ChainDuelDriver }) {
  return (
    <>
      Guest {name} · <code>{shortHandle(driver.guest.address, 6, 4)}</code>
    </>
  );
}

function SplitIntro({
  a,
  b,
  resuming,
  dealing,
  duelA,
  error,
  onDeal,
  onDismiss,
}: {
  a: ChainDuelDriver;
  b: ChainDuelDriver;
  resuming: boolean;
  dealing: boolean;
  duelA: DuelController;
  error: string | null;
  onDeal: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="panel panel--intro">
      <p className="eyebrow">Split screen · {NETWORK}</p>
      <h1 className="panel__title">Two guests, one duel, one window</h1>
      <p>
        Guest a (<code>{shortHandle(a.guest.address, 6, 4)}</code>) opens a two-seat table and guest b (
        <code>{shortHandle(b.guest.address, 6, 4)}</code>) takes the other seat. Both keys live in this browser. Each pane
        asks the key network only for what its own key is allowed to read.
      </p>
      <p className="panel__fine">
        Dealing takes two transactions, about half a minute, and may ask the sponsor for test ETH and the faucet for test
        chips for each guest.
      </p>
      {dealing && duelA.busy === "open" && <DuelStageLine stage={duelA.stage} action="open" mode="chain" />}
      {error !== null && (
        <div className="panel panel--error" role="alert">
          <p className="panel__error">{error}</p>
          <div className="panel__row">
            <button type="button" className="btn btn--ghost" onClick={onDismiss}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      <div className="panel__row">
        <button type="button" className="btn btn--gold" disabled={resuming || dealing} onClick={onDeal}>
          {resuming ? "Looking for your table…" : dealing ? "Dealing…" : "Deal a duel"}
        </button>
        <Link className="btn btn--ghost" href="/duel">
          The Duel
        </Link>
      </div>
    </section>
  );
}

/** One ciphertext, two browsers: seat a's number decrypts for guest b and is refused to guest a. */
function SplitStrip({ duelA, duelB }: { duelA: DuelController; duelB: DuelController }) {
  const seat = duelA.snapshot.me;
  const handle = seat === null ? null : (duelA.snapshot.numberHandles[seat] ?? null);
  const readByB = seat === null ? null : (duelB.snapshot.numbers[seat] ?? null);
  const shownToA = duelA.snapshot.shownToMe;
  const [answer, setAnswer] = useState<{ handle: string; answer: OwnAnswer | null; error: string | null } | null>(null);
  const asking = useRef<string | null>(null);
  const askOwn = duelA.askOwn;

  const ask = useCallback(
    (target: string) => {
      if (asking.current === target) return;
      asking.current = target;
      askOwn().then(
        (result) => setAnswer({ handle: target, answer: result, error: null }),
        (error: unknown) => setAnswer({ handle: target, answer: null, error: messageOf(error) }),
      ).finally(() => {
        asking.current = null;
      });
    },
    [askOwn],
  );

  // Ask once per number, for real, as soon as it exists.
  useEffect(() => {
    if (handle !== null && answer?.handle !== handle) ask(handle);
  }, [handle, answer?.handle, ask]);

  const mine = answer !== null && answer.handle === handle ? answer : null;
  return (
    <aside className={styles.strip} aria-label="One ciphertext, two browsers">
      <p>
        <strong>Seat {seat === null ? "1" : seat + 1}&apos;s number</strong>
        <br />
        one ciphertext on chain
      </p>
      <p className={styles.stripHandle}>{handle === null ? "not dealt yet" : shortHandle(handle, 10, 8)}</p>

      <div className={styles.stripSide} data-can="false">
        <span>← guest a, its owner</span>
        {handle === null ? (
          <span>waiting for the deal</span>
        ) : shownToA !== null ? (
          <span>shown to it by a Show: {shown(shownToA)}</span>
        ) : mine === null ? (
          <span>asking the key network…</span>
        ) : mine.error !== null ? (
          <span>could not ask: {mine.error}</span>
        ) : mine.answer?.refused ? (
          <>
            <span className={styles.stripValue}>refused</span>
            <span>refused here</span>
          </>
        ) : (
          <span>{mine.answer?.detail}</span>
        )}
        {handle !== null && mine !== null && (
          <button type="button" className="btn btn--quiet" onClick={() => ask(handle)}>
            Ask again
          </button>
        )}
      </div>

      <div className={styles.stripSide} data-can="true">
        <span>guest b, the other seat →</span>
        {handle === null ? (
          <span>waiting for the deal</span>
        ) : readByB === null ? (
          <span>decrypting…</span>
        ) : (
          <>
            <span className={styles.stripValue}>{shown(readByB)}</span>
            <span>decrypts here</span>
          </>
        )}
      </div>
    </aside>
  );
}
