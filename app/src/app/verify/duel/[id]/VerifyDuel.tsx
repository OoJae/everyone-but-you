"use client";

/**
 * Verifies one Duel table from public data only, with no wallet: reads its facts and events, and once it
 * is settled fetches every opened value from the key network with its proof, replays the table through
 * the rules engine lap by lap, and compares the result with what the contract opened and, once proven,
 * recorded. For every seat it also checks the access list: a seat's own number may reach its own player
 * only through a Show.
 */
import { DUEL, type DuelSettlement } from "@rules/duel";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { isLocal, publicClient } from "../../../../lib/chain.ts";
import { missingContracts } from "../../../../lib/contracts.ts";
import { seatAclVerdict, showedByOf, type SeatAclVerdict } from "../../../../lib/duel/acl.ts";
import { toDuelChainError } from "../../../../lib/duel/errors.ts";
import { duelEventLine } from "../../../../lib/duel/eventLines.ts";
import { closedLaps, inMask } from "../../../../lib/duel/facts.ts";
import { duelPath, parseTableId, verifyDuelPath } from "../../../../lib/duel/invite.ts";
import {
  duelContract,
  findDuelEvents,
  openTable,
  readNumberHandle,
  readTableCount,
  readTableFacts,
  sendProveDuel,
  ZERO_HANDLE,
  type DuelEvents,
  type OpenedTable,
} from "../../../../lib/duel/onchain.ts";
import { openedLabel, openedLayout } from "../../../../lib/duel/opened.ts";
import { checkReplay, type ReplayCheck } from "../../../../lib/duel/replay.ts";
import type { TableFacts } from "../../../../lib/duel/types.ts";
import { readAclFacts, readAclHistory } from "../../../../lib/fhe/acl.ts";
import { ensureFunded, FundRequestError } from "../../../../lib/fund.ts";
import { escrowNote } from "../../../../lib/payback.ts";
import { revertOf } from "../../../../lib/revert.ts";
import { useGuest } from "../../../../lib/useGuest.ts";
import { AddressLink, Fact, Mono, shortHex, TxLink } from "../../ui.tsx";
import styles from "../../verify.module.css";

type Load =
  | { readonly kind: "loading"; readonly step: string }
  | { readonly kind: "failed"; readonly message: string }
  /** No table has this number yet; `count` is how many there are, when it could be read. */
  | { readonly kind: "missing"; readonly count: bigint | null }
  | { readonly kind: "facts"; readonly facts: TableFacts }
  | { readonly kind: "open"; readonly facts: TableFacts; readonly opened: OpenedTable; readonly check: ReplayCheck };

interface SeatAcl {
  readonly seat: number;
  readonly handle: Hex;
  /** `persistAllowed(handle, player)` for every seat's player, in seat order. */
  readonly allowed: readonly boolean[];
  readonly contractAllowed: boolean;
  readonly isPublic: boolean;
  readonly verdict: SeatAclVerdict;
}

type Acl =
  | { readonly kind: "loading" }
  | { readonly kind: "none"; readonly reason: string }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly seats: readonly SeatAcl[]; readonly historyNote: string | null };

type Prove =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly step: string }
  | { readonly kind: "done"; readonly txHash: Hex | null }
  | { readonly kind: "failed"; readonly message: string };

const shown = (raw: number) => raw + 1;
const seatName = (seat: number) => `Seat ${seat + 1}`;

export function VerifyDuel({ rawId }: { rawId: string }) {
  const id = parseTableId(rawId);
  const configured = missingContracts(["duel"]).length === 0;
  const [load, setLoad] = useState<Load>({ kind: "loading", step: "Reading the table's public facts" });
  const [events, setEvents] = useState<DuelEvents | null>(null);
  const [acl, setAcl] = useState<Acl>({ kind: "loading" });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (id === null || !configured) return;
    let live = true;
    const guard =
      <T,>(setter: (value: T) => void) =>
      (value: T) => {
        if (live) setter(value);
      };
    const setLoadSafe = guard(setLoad);
    const setEventsSafe = guard(setEvents);
    const setAclSafe = guard(setAcl);

    (async () => {
      let facts: TableFacts;
      try {
        facts = await readTableFacts(id);
      } catch (error) {
        // A number past the table count is not an error worth retrying: that table does not exist yet.
        const count = await readTableCount().catch(() => null);
        if (revertOf(error)?.name === "UnknownTable" || (count !== null && id > count)) {
          setLoadSafe({ kind: "missing", count });
        } else {
          setLoadSafe({ kind: "failed", message: toDuelChainError(error, "load").message });
        }
        return;
      }
      if (facts.seats === 0) {
        setLoadSafe({ kind: "missing", count: await readTableCount().catch(() => null) });
        return;
      }

      // Events and access-list facts load beside the replay; neither blocks it.
      const eventsPromise = findDuelEvents(id).then((found) => {
        setEventsSafe(found);
        return found;
      });
      loadAcl(id, facts, eventsPromise).then(setAclSafe, (error: unknown) =>
        setAclSafe({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
      );

      if (facts.status !== "settled") {
        setLoadSafe({ kind: "facts", facts });
        return;
      }
      setLoadSafe({ kind: "loading", step: `Fetching the ${openedLayout(facts).length} opened values and the key network's proof` });
      try {
        const opened = await openTable(id);
        const recorded = opened.facts.proven ? { owed: opened.facts.owed, allFunded: opened.facts.allFunded } : null;
        const check = checkReplay(opened.table, opened.owed, opened.funded, recorded);
        setLoadSafe({ kind: "open", facts: opened.facts, opened, check });
      } catch (error) {
        setLoadSafe({ kind: "failed", message: toDuelChainError(error, "flip").message });
      }
    })();

    return () => {
      live = false;
    };
  }, [id, configured, version]);

  if (id === null) {
    return (
      <Shell title="Not a table">
        <p className={styles.lede}>
          &ldquo;{rawId}&rdquo; is not a table number. Table numbers are whole numbers from 1.{" "}
          <Link className={styles.link} href="/duel">
            The Duel
          </Link>
          .
        </p>
      </Shell>
    );
  }
  if (!configured) {
    return (
      <Shell title={`Duel table #${id}`}>
        <p className={styles.lede}>
          The Duel is not deployed on this network yet, so there is nothing to verify.{" "}
          <Link className={styles.link} href="/duel/practice">
            Practice against the house
          </Link>{" "}
          in the meantime.
        </p>
      </Shell>
    );
  }

  return (
    <Shell title={`Duel table #${id}`}>
      {load.kind === "loading" && (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          {load.step}…
        </p>
      )}
      {load.kind === "failed" && (
        <div className={`${styles.verdict} ${styles.verdictBad}`} role="alert">
          <p className={styles.verdictLine}>Could not verify this table</p>
          <p className={styles.note}>{load.message}</p>
          <div className={styles.row}>
            <button type="button" className="btn btn--ghost" onClick={reload}>
              Try again
            </button>
          </div>
        </div>
      )}
      {load.kind === "missing" && <MissingTable id={id} count={load.count} />}
      {load.kind === "facts" && <NotOpen facts={load.facts} />}
      {load.kind === "open" && (
        <>
          <Verdict facts={load.facts} opened={load.opened} check={load.check} events={events} onProven={reload} />
          {load.check.settlement !== null && <Replay opened={load.opened} settlement={load.check.settlement} />}
          <OpenedValues opened={load.opened} />
        </>
      )}
      {(load.kind === "facts" || load.kind === "open") && (
        <>
          <TableFactsSection facts={load.facts} />
          <AclSection acl={acl} facts={load.facts} />
          <Transactions events={events} />
        </>
      )}
    </Shell>
  );
}

async function loadAcl(id: bigint, facts: TableFacts, eventsPromise: Promise<DuelEvents>): Promise<Acl> {
  if (facts.status === "filling" || facts.status === "cancelled") {
    return { kind: "none", reason: "No number was drawn: a table deals only when its last seat is taken." };
  }
  const players = facts.players.filter((player): player is Address => player !== null);
  if (players.length !== facts.seats) return { kind: "none", reason: "The table's seats are not all taken." };
  const duel = duelContract().address;
  const handles = await Promise.all(Array.from({ length: facts.seats }, (_, seat) => readNumberHandle(id, seat)));
  if (handles.some((handle) => handle === ZERO_HANDLE)) return { kind: "none", reason: "The numbers are not drawn yet." };
  const aclFacts = await Promise.all(handles.map((handle) => readAclFacts(handle, [...players, duel])));

  const found = await eventsPromise;
  const dealt = found.events.find((event) => event.name === "Dealt") ?? null;
  const showedBy = showedByOf(facts.showTarget, facts.seats);
  const shownTxs = (seat: number): Hex[] | null =>
    found.complete ? found.events.filter((event) => event.name === "Shown" && Number(event.args.target) === seat).map((event) => event.txHash) : null;

  let historyNote: string | null = null;
  let latest: bigint | null = null;
  if (dealt === null) {
    historyNote = "The public endpoints would not search the table's blocks, so the grant history is not matched to transactions.";
  } else {
    latest = await publicClient.getBlockNumber().catch(() => null);
  }

  const seats = await Promise.all(
    handles.map(async (handle, seat): Promise<SeatAcl> => {
      const facts_ = aclFacts[seat];
      const allowed = (facts_?.allowed ?? []).slice(0, players.length).map((entry) => entry.allowed);
      const allowedNow = allowed[seat] === true;
      let grantTxs: Hex[] | null = null;
      if (dealt !== null && latest !== null && allowedNow) {
        try {
          const history = await readAclHistory({ handle, account: players[seat] as Address, publisher: duel, fromBlock: dealt.blockNumber, toBlock: latest });
          grantTxs = history.grantsToAccount.map((grant) => grant.txHash);
        } catch {
          historyNote = "The public endpoints refused to search the access-control log, so the grant history is not matched to transactions.";
        }
      }
      return {
        seat,
        handle,
        allowed,
        contractAllowed: facts_?.allowed[players.length]?.allowed === true,
        isPublic: facts_?.isPublic === true,
        verdict: seatAclVerdict({ seat, allowedNow, showedBy: showedBy[seat] ?? [], shownTxs: shownTxs(seat), grantTxs }),
      };
    }),
  );
  return { kind: "ready", seats, historyNote };
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">Verify a Duel table{isLocal ? " · local node" : " · Sepolia"} · no wallet</p>
        <h1 className="page-head__title">{title}</h1>
        <p className="page-head__lede">
          When a table settles, every hidden value is opened by the key network with a signature anyone can check. This
          page fetches them, replays the table lap by lap through the same rules engine the game uses, and compares the
          result with what the contract opened. It also reads the access list of every seat&rsquo;s number. No wallet.
        </p>
      </header>
      {children}
    </div>
  );
}

function MissingTable({ id, count }: { id: bigint; count: bigint | null }) {
  return (
    <section className={`${styles.verdict} ${styles.verdictPending}`} aria-labelledby="missing-title">
      <p className={styles.verdictLine} id="missing-title">
        Duel table #{id.toString()} doesn&rsquo;t exist yet
      </p>
      <p className={styles.note}>
        {count === null
          ? "No table with this number has been opened on this contract."
          : count === 0n
            ? "No table has been opened on this contract yet."
            : `${count === 1n ? "1 table has" : `${count} tables have`} been opened on this contract so far, so the latest is table #${count}.`}
      </p>
      <div className={styles.row}>
        <Link className={styles.link} href="/verify/duel">
          See every Duel table
        </Link>
        {count !== null && count > 0n && (
          <Link className={styles.link} href={verifyDuelPath(count)}>
            Verify table #{count.toString()}
          </Link>
        )}
      </div>
    </section>
  );
}

function NotOpen({ facts }: { facts: TableFacts }) {
  if (facts.status === "cancelled") {
    return (
      <section className={`${styles.verdict} ${styles.verdictPending}`}>
        <p className={styles.verdictLine}>This table was cancelled before it filled</p>
        <p className={styles.note}>No number was drawn and nothing was played. Any escrow that moved was refunded.</p>
      </section>
    );
  }
  const what =
    facts.status === "filling"
      ? `It is taking seats: ${facts.filled} of ${facts.seats} taken.`
      : facts.status === "playing"
        ? `Lap ${facts.lap + 1} of ${DUEL.lapCount} is open.`
        : "Every lap is closed; anyone may settle it now.";
  return (
    <section className={`${styles.verdict} ${styles.verdictPending}`}>
      <p className={styles.verdictLine}>This table is still being played</p>
      <p className={styles.note}>
        {what} Nothing about it is open yet: each seat&rsquo;s number is on the other seats&rsquo; lists only. Come back
        when it settles.{" "}
        {facts.status !== "settling" && (
          <Link className={styles.link} href={duelPath(facts.id)}>
            Go to the table
          </Link>
        )}
      </p>
    </section>
  );
}

function Verdict(props: { facts: TableFacts; opened: OpenedTable; check: ReplayCheck; events: DuelEvents | null; onProven: () => void }) {
  const { facts, opened, check, events, onProven } = props;
  const good = check.ok;
  return (
    <section className={`${styles.verdict} ${styles.reveal}${good ? "" : ` ${styles.verdictBad}`}`} aria-labelledby="verdict-title">
      <span className={styles.stamp} aria-hidden="true">
        <span className={styles.stampSmall}>{good && facts.proven ? "Replayed · proven" : "Replayed"}</span>
        <span className={styles.stampWord}>{good ? "Match" : "Mismatch"}</span>
      </span>
      <p className={styles.eyebrow}>Verdict</p>
      <p className={styles.verdictLine} id="verdict-title">
        {good
          ? facts.proven
            ? "The replay matches what the contract opened and recorded."
            : "The replay matches what the contract opened."
          : "Mismatch: the replay does not give what the contract opened."}
      </p>
      {check.error !== null ? (
        <p className={styles.note}>The opened values are not a valid table: {check.error}</p>
      ) : (
        <div className={styles.scroll}>
          <table className={`${styles.table} ${styles.stack}`}>
            <thead>
              <tr>
                <th scope="col">Seat</th>
                <th scope="col">Player</th>
                <th scope="col" className={styles.num}>Replayed</th>
                <th scope="col" className={styles.num}>Opened</th>
                <th scope="col" className={styles.num}>Recorded</th>
                {check.paid !== null && (
                  <th scope="col" className={styles.num}>
                    Paid back
                  </th>
                )}
                <th scope="col">Match</th>
              </tr>
            </thead>
            <tbody>
              {check.seats.map((seat) => (
                <tr key={seat.seat}>
                  <th scope="row" data-label="Seat">
                    {seat.seat + 1}
                  </th>
                  <td className={styles.wide} data-label="Player">
                    {facts.players[seat.seat] ? <AddressLink address={facts.players[seat.seat] as string} /> : "—"}
                  </td>
                  <td className={styles.num} data-label="Replayed">
                    {seat.replayed}
                  </td>
                  <td className={styles.num} data-label="Opened">
                    {seat.opened}
                  </td>
                  <td className={styles.num} data-label="Recorded">
                    {seat.recorded ?? "—"}
                  </td>
                  {check.paid !== null && (
                    <td className={styles.num} data-label="Paid back">
                      {check.paid[seat.seat]}
                      {opened.funded?.every(Boolean) === true && ` (${escrowNote(check.paid[seat.seat] ?? 0, DUEL.escrow)})`}
                    </td>
                  )}
                  <td data-label="Match">
                    <Fact ok={seat.matches}>{seat.matches ? "yes" : "no"}</Fact>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className={styles.dl}>
        <dt>Amounts</dt>
        <dd>
          {facts.staked ? "chips (a two-seat duel, staked)" : "points (a party table: no chips move)"}; every seat starts with{" "}
          {DUEL.escrow}.
        </dd>
        <dt>Every chip accounted for</dt>
        <dd>
          <Fact ok={check.conserved}>{check.conserved ? "yes" : "no"}</Fact>: the opened amounts sum to{" "}
          {opened.owed.reduce((sum, owed) => sum + owed, 0)}, and {facts.seats} × {DUEL.escrow} = {facts.seats * DUEL.escrow}.
        </dd>
        {opened.funded !== null && (
          <>
            <dt>Both escrows moved</dt>
            <dd>
              <Fact ok={opened.funded.every(Boolean)}>{opened.funded.every(Boolean) ? "yes" : "no"}</Fact>
              {opened.funded.every(Boolean)
                ? ": each seat is paid what it is owed"
                : `: the game is void, and each seat gets back what moved (${opened.funded.map((bit, seat) => `seat ${seat + 1} ${bit ? "funded" : "not funded"}`).join(", ")})`}
            </dd>
          </>
        )}
      </dl>
      <ProofStatus facts={facts} opened={opened} events={events} onProven={onProven} />
    </section>
  );
}

function ProofStatus({ facts, opened, events, onProven }: { facts: TableFacts; opened: OpenedTable; events: DuelEvents | null; onProven: () => void }) {
  const guest = useGuest("a");
  const [prove, setProve] = useState<Prove>({ kind: "idle" });
  const provenTx = events?.events.find((event) => event.name === "DuelProven") ?? null;

  const run = useCallback(async () => {
    if (guest === null) return;
    try {
      setProve({ kind: "working", step: "Getting test ETH for gas" });
      try {
        await ensureFunded(guest.address);
      } catch (error) {
        // A guest that already holds enough gas does not need the sponsor.
        if (!(error instanceof FundRequestError)) throw error;
      }
      setProve({ kind: "working", step: "Sending proveDuel" });
      const tx = await sendProveDuel(guest, opened.ref);
      setProve({ kind: "done", txHash: tx.hash });
      onProven();
    } catch (error) {
      if (revertOf(error)?.name === "AlreadyProven") {
        // Someone else proved it first: the table is proven all the same.
        setProve({ kind: "done", txHash: null });
        onProven();
        return;
      }
      setProve({ kind: "failed", message: toDuelChainError(error, "prove").message });
    }
  }, [guest, opened, onProven]);

  if (facts.proven) {
    return (
      <p className={styles.note}>
        <Fact ok>Proven on chain.</Fact> The contract checked the key network&rsquo;s signatures over these{" "}
        {opened.ref.handles.length} values, replayed the table in plain Solidity and recorded {facts.owed.join(", ")} owed
        {provenTx !== null ? (
          <>
            {" "}
            in <TxLink hash={provenTx.txHash} />
          </>
        ) : null}
        .
      </p>
    );
  }
  if (prove.kind === "done") {
    // The proof is mined but the RPC may still serve the table's state from before it: say so from the receipt.
    return (
      <p className={styles.note} role="status">
        <Fact ok>Proven on chain.</Fact> The contract checked the key network&rsquo;s signatures over these{" "}
        {opened.ref.handles.length} values and replayed the table in plain Solidity
        {prove.txHash !== null ? (
          <>
            {" "}
            in <TxLink hash={prove.txHash} />
          </>
        ) : null}
        .
      </p>
    );
  }
  return (
    <div className={styles.attempt}>
      <p className={styles.note}>
        <Fact ok={false}>Not proven on chain yet.</Fact> The values above carry the key network&rsquo;s signatures;
        proving sends them to the contract, which checks the signatures and replays the table in Solidity. Anyone may do
        it. It costs a little test ETH, which this site&rsquo;s sponsor covers.
      </p>
      <div className={styles.row}>
        <button type="button" className="btn btn--gold" onClick={run} disabled={guest === null || prove.kind === "working"}>
          Prove this table on chain
        </button>
        {prove.kind === "working" && <span role="status">{prove.step}…</span>}
        {prove.kind === "failed" && <span role="alert">{prove.message}</span>}
      </div>
    </div>
  );
}

function Replay({ opened, settlement }: { opened: OpenedTable; settlement: DuelSettlement }) {
  const { table } = opened;
  const seats = Array.from({ length: table.seats }, (_, seat) => seat);
  return (
    <section className={styles.section} aria-labelledby="replay-title">
      <h2 className={styles.sectionTitle} id="replay-title">
        The table, replayed
      </h2>
      <p className={styles.note}>
        Numbers: {seats.map((seat) => `seat ${seat + 1} wore ${shown(table.numbers[seat] ?? 0)}`).join(", ")}. Numbers are
        shown 1 to {DUEL.numberCount}. In each lap the highest number among the seats that stayed takes the pot; when
        nobody stays, it rolls on.
      </p>

      {settlement.laps.map((lap) => {
        const glancers = seats.filter((seat) => table.glanceLap[seat] === lap.lap);
        const plays = table.plays[lap.lap] ?? [];
        return (
          <div className={styles.room} key={lap.lap}>
            <h3 className={styles.roomTitle}>
              Lap {lap.lap + 1} · ante {DUEL.ante[lap.lap]}, stay {DUEL.stay[lap.lap]}
            </h3>
            <div className={styles.scroll}>
              <table className={`${styles.table} ${styles.stack}`}>
                <thead>
                  <tr>
                    <th scope="col">Seat</th>
                    <th scope="col" className={styles.num}>Number</th>
                    <th scope="col">Choice</th>
                    <th scope="col">Glanced</th>
                    <th scope="col" className={styles.num}>Put in</th>
                    <th scope="col" className={styles.num}>Took</th>
                  </tr>
                </thead>
                <tbody>
                  {seats.map((seat) => {
                    const play = plays[seat] ?? null;
                    const putIn =
                      DUEL.ante[lap.lap]! + (lap.stayed[seat] ? DUEL.stay[lap.lap]! : 0) + (table.glanceLap[seat] === lap.lap ? DUEL.glanceCost : 0);
                    return (
                      <tr key={seat}>
                        <th scope="row" data-label="Seat">
                          {seat + 1}
                        </th>
                        <td className={styles.num} data-label="Number">
                          {shown(table.numbers[seat] ?? 0)}
                        </td>
                        <td data-label="Choice">{play === null ? "did not play (pass)" : play.stay ? "stay" : "pass"}</td>
                        <td data-label="Glanced">{table.glanceLap[seat] === lap.lap ? "yes" : "no"}</td>
                        <td className={styles.num} data-label="Put in">
                          {putIn}
                        </td>
                        <td className={styles.num} data-label="Took">
                          {lap.shares[seat]}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className={styles.note}>
              Pot {lap.pot}
              {glancers.length > 0 ? ` (with ${glancers.length} glance${glancers.length === 1 ? "" : "s"})` : ""}.{" "}
              {lap.winners.length === 0
                ? `Nobody stayed: ${lap.carryOut} roll${lap.carryOut === 1 ? "s" : ""} on.`
                : lap.winners.length === 1
                  ? `Seat ${lap.winners[0]! + 1} takes it${lap.stayed.filter(Boolean).length === 1 ? ", the only seat that stayed" : `, with the highest number among the stayers (${shown(table.numbers[lap.winners[0]!] ?? 0)})`}.`
                  : `Seats ${lap.winners.map((seat) => seat + 1).join(" and ")} tie on ${shown(table.numbers[lap.winners[0]!] ?? 0)} and split it.`}
            </p>
          </div>
        );
      })}

      <div className={styles.room}>
        <h3 className={styles.roomTitle}>The call · ante {DUEL.callAnte}</h3>
        <div className={styles.scroll}>
          <table className={`${styles.table} ${styles.stack}`}>
            <thead>
              <tr>
                <th scope="col">Seat</th>
                <th scope="col" className={styles.num}>Number</th>
                <th scope="col" className={styles.num}>Call</th>
                <th scope="col" className={styles.num}>Distance</th>
                <th scope="col" className={styles.num}>Took</th>
                <th scope="col" className={styles.num}>Owed</th>
              </tr>
            </thead>
            <tbody>
              {seats.map((seat) => {
                const play = table.plays[DUEL.lapCount - 1]?.[seat] ?? null;
                return (
                  <tr key={seat}>
                    <th scope="row" data-label="Seat">
                      {seat + 1}
                    </th>
                    <td className={styles.num} data-label="Number">
                      {shown(table.numbers[seat] ?? 0)}
                    </td>
                    <td className={styles.num} data-label="Call">
                      {play === null ? "none" : shown(play.call)}
                    </td>
                    <td className={styles.num} data-label="Distance">
                      {play === null ? `${settlement.call.distances[seat]} (no call)` : settlement.call.distances[seat]}
                    </td>
                    <td className={styles.num} data-label="Took">
                      {settlement.call.shares[seat]}
                    </td>
                    <td className={styles.num} data-label="Owed">
                      <strong className={styles.fig}>{settlement.owed[seat]}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.note}>
          Call pot {settlement.call.pot}: the closest call takes it
          {settlement.call.winners.length > 1 ? `, split between seats ${settlement.call.winners.map((seat) => seat + 1).join(" and ")}` : ` (seat ${settlement.call.winners[0]! + 1})`}
          . A seat that sent no call in the last lap is {DUEL.missingCall} away. Owed = {DUEL.escrow} escrowed − everything
          put in + everything taken.
        </p>
      </div>
    </section>
  );
}

function OpenedValues({ opened }: { opened: OpenedTable }) {
  const layout = openedLayout(opened.facts);
  return (
    <section className={styles.section} aria-labelledby="opened-title">
      <h2 className={styles.sectionTitle} id="opened-title">
        The {opened.ref.handles.length} opened values
      </h2>
      <p className={styles.note}>
        In the order of <Mono>handlesToOpen</Mono>: numbers, then each STAY or PASS of a seat that played, then the last
        lap&rsquo;s calls, then what each seat is owed{opened.facts.staked ? ", then whether each escrow moved" : ""}. Seats
        that did not play in a lap have no value there: they passed.
      </p>
      <details className={styles.details}>
        <summary>Show every handle and value</summary>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Value</th>
                <th scope="col" className={styles.num}>Cleartext</th>
                <th scope="col">Handle</th>
              </tr>
            </thead>
            <tbody>
              {opened.ref.handles.map((handle, index) => (
                <tr key={handle}>
                  <td>{index}</td>
                  <td>{layout[index] ? openedLabel(layout[index]) : "?"}</td>
                  <td className={styles.num}>{String(opened.ref.words[index])}</td>
                  <td>
                    <Mono title={handle}>{shortHex(handle, 10, 8)}</Mono>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.note}>Key network proof ({(opened.ref.decryptionProof.length - 2) / 2} bytes):</p>
        <pre className={styles.raw}>{opened.ref.decryptionProof}</pre>
      </details>
    </section>
  );
}

function TableFactsSection({ facts }: { facts: TableFacts }) {
  const closed = closedLaps(facts);
  return (
    <section className={styles.section} aria-labelledby="facts-title">
      <h2 className={styles.sectionTitle} id="facts-title">
        Public facts
      </h2>
      <dl className={styles.dl}>
        <dt>Duel contract</dt>
        <dd>
          <AddressLink address={duelContract().address} />
        </dd>
        <dt>Table</dt>
        <dd>
          {facts.seats} seats, {facts.staked ? "staked in chips" : "for points"}, {facts.status}
          {facts.openedAt > 0 ? `, opened ${new Date(facts.openedAt * 1000).toLocaleString()}` : ""}
        </dd>
        <dt>Seats</dt>
        <dd>
          {facts.players.map((player, seat) => (
            <span key={seat}>
              {seat > 0 ? " · " : ""}
              {seat + 1}: {player === null ? "empty" : <AddressLink address={player} />}
            </span>
          ))}
        </dd>
        {closed.length > 0 && (
          <>
            <dt>Played, per closed lap</dt>
            <dd>
              {closed
                .map((lap) => {
                  const played = Array.from({ length: facts.seats }, (_, seat) => seat).filter((seat) => inMask(facts.actedMasks[lap] ?? 0, seat));
                  return `lap ${lap + 1}: ${played.length === 0 ? "nobody" : played.map((seat) => seat + 1).join(", ")}`;
                })
                .join("; ")}
            </dd>
          </>
        )}
        <dt>Glances</dt>
        <dd>
          {facts.glanceLap.every((lap) => lap === null)
            ? "none"
            : facts.glanceLap
                .map((lap, seat) => (lap === null ? null : `seat ${seat + 1} in lap ${lap + 1}`))
                .filter((line): line is string => line !== null)
                .join(", ")}
        </dd>
        <dt>Shows</dt>
        <dd>
          {facts.showTarget.every((target) => target === null)
            ? "none"
            : facts.showTarget
                .map((target, seat) => (target === null ? null : `seat ${seat + 1} showed seat ${target + 1}`))
                .filter((line): line is string => line !== null)
                .join(", ")}
        </dd>
      </dl>
    </section>
  );
}

function AclSection({ acl, facts }: { acl: Acl; facts: TableFacts }) {
  return (
    <section className={styles.section} aria-labelledby="acl-title">
      <h2 className={styles.sectionTitle} id="acl-title">
        Who could read each number
      </h2>
      <p className={styles.note}>
        Read from the protocol&rsquo;s access-control contract, the same list the key network checks before it decrypts
        anything for anyone. The rule: each number is on every other seat&rsquo;s list, and on its own seat&rsquo;s list
        only through a Show.
      </p>
      {acl.kind === "loading" && (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          Reading the access lists…
        </p>
      )}
      {acl.kind === "none" && <p className={styles.note}>{acl.reason}</p>}
      {acl.kind === "failed" && (
        <p className={styles.note} role="alert">
          Could not read the access lists: {acl.message}
        </p>
      )}
      {acl.kind === "ready" && (
        <>
          <div className={styles.scroll}>
            <table className={`${styles.table} ${styles.stack}`}>
              <thead>
                <tr>
                  <th scope="col">Number of</th>
                  <th scope="col">Handle</th>
                  <th scope="col">Other seats can read it</th>
                  <th scope="col">Its own seat</th>
                  <th scope="col">Public</th>
                </tr>
              </thead>
              <tbody>
                {acl.seats.map((row) => {
                  const others = row.allowed.filter((_, seat) => seat !== row.seat);
                  const allOthers = others.every(Boolean);
                  const expectPublic = facts.status === "settled";
                  return (
                    <tr key={row.seat}>
                      <th scope="row">{seatName(row.seat)}</th>
                      <td className={styles.wide} data-label="Handle">
                        <Mono title={row.handle}>{shortHex(row.handle, 10, 8)}</Mono>
                      </td>
                      <td data-label="Other seats can read it">
                        <Fact ok={allOthers}>{allOthers ? "yes" : "no"}</Fact>
                        {allOthers ? "" : ` (${row.allowed.map((ok, seat) => (seat === row.seat ? null : `seat ${seat + 1} ${ok ? "yes" : "no"}`)).filter(Boolean).join(", ")})`}
                      </td>
                      <td data-label="Its own seat">
                        {row.verdict.ok === null ? (
                          <span>cannot tell</span>
                        ) : (
                          <Fact ok={row.verdict.ok}>
                            {row.verdict.status === "never" ? <span className={styles.never}>never</span> : row.verdict.ok ? "via a Show" : "broken"}
                          </Fact>
                        )}
                      </td>
                      <td data-label="Public">
                        <Fact ok={row.isPublic === expectPublic}>{row.isPublic ? "yes" : "no"}</Fact>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className={styles.list}>
            {acl.seats.map((row) => (
              <li key={row.seat}>
                {row.verdict.sentence}
                {row.verdict.strayGrants.length > 0 && (
                  <>
                    {" "}
                    Grants:{" "}
                    {row.verdict.strayGrants.map((hash) => (
                      <TxLink key={hash} hash={hash} />
                    ))}
                    .
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className={styles.note}>
            The Duel contract is on every list (
            <Fact ok={acl.seats.every((row) => row.contractAllowed)}>{acl.seats.every((row) => row.contractAllowed) ? "yes" : "no"}</Fact>
            ): it computes with the numbers but cannot show them to anyone. Numbers become public only at the settle.
          </p>
          {acl.historyNote !== null && <p className={styles.note}>{acl.historyNote}</p>}
        </>
      )}
    </section>
  );
}

function Transactions({ events }: { events: DuelEvents | null }) {
  return (
    <section className={styles.section} aria-labelledby="txs-title">
      <h2 className={styles.sectionTitle} id="txs-title">
        Events and transactions
      </h2>
      {events === null ? (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          Searching the table&rsquo;s events…
        </p>
      ) : (
        <>
          {events.events.length === 0 ? (
            <p className={styles.note}>No events found.</p>
          ) : (
            <ul className={styles.txList}>
              {events.events.map((event) => (
                <li key={`${event.txHash}:${event.logIndex}`}>
                  {duelEventLine(event)}: <TxLink hash={event.txHash} />
                </li>
              ))}
            </ul>
          )}
          {!events.complete && (
            <p className={styles.note}>Some events may be missing: the public endpoints search a limited range of blocks.</p>
          )}
        </>
      )}
    </section>
  );
}
