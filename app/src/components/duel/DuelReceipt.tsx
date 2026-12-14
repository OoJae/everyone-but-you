/**
 * The receipt of a table: every value opened at the flip, the table recomputed by the rules engine in
 * this browser, and whether that matches what the contract opened (and, once proven, recorded).
 */
import Link from "next/link";
import { DUEL } from "@rules/duel";
import { explorerTxUrl } from "../../lib/chain.ts";
import { verifyDuelPath } from "../../lib/duel/invite.ts";
import type { ReplayCheck } from "../../lib/duel/replay.ts";
import type { DuelSnapshot } from "../../lib/duel/types.ts";
import { escrowNote, pointsNote } from "../../lib/payback.ts";
import { CallStamp } from "../night/CallStamp.tsx";
import { listWords, seatName, shortHandle, shown, unit } from "./cast.ts";
import styles from "./duel.module.css";
import { seatCheer } from "./seatCheer.ts";

interface DuelReceiptProps {
  readonly snapshot: DuelSnapshot;
  readonly replay: ReplayCheck;
  readonly proving: boolean;
  readonly onProve: () => void;
}

export function DuelReceipt({ snapshot, replay, proving, onProve }: DuelReceiptProps) {
  const flip = snapshot.flip;
  const facts = snapshot.facts;
  if (flip === null || facts === null) return null;
  const { table } = flip;
  const me = snapshot.me;
  const name = (seat: number) => seatName(snapshot, seat);
  const settlement = replay.settlement;
  const allFunded = flip.funded === null || flip.funded.every(Boolean);
  const mine = me === null ? null : (flip.owed[me] ?? null);
  const cheer = seatCheer(snapshot, settlement);

  return (
    <section className={styles.slip} aria-labelledby="duel-receipt-title">
      <header className={styles.slipHead}>
        <p className="eyebrow">The table, opened</p>
        <h2 id="duel-receipt-title" className={styles.slipTitle}>
          {me === null ? (
            "Every number, opened"
          ) : (
            <>
              You wore <span className={styles.slipNumber}>{shown(table.numbers[me] ?? 0)}</span>
            </>
          )}
        </h2>
        {mine !== null && (
          <p className={styles.slipSum}>
            {!facts.staked ? "Ended on" : allFunded ? "Paid back" : "Would have paid back"} <strong>{mine}</strong>
            {!facts.staked && ` ${unit(facts)}`}{" "}
            <span className={styles.slipNet} data-sign={Math.sign(mine - DUEL.escrow)}>
              ({facts.staked ? escrowNote(mine, DUEL.escrow) : pointsNote(mine, DUEL.escrow)})
            </span>
            {facts.staked && !allFunded && (
              <span className={styles.slipWarn}> · an escrow never moved, so the game is void and each seat got back what it put in</span>
            )}
            {!facts.staked && <span className={styles.slipWarn}> · a party table plays for points; no chips move</span>}
          </p>
        )}
        {cheer !== null && <CallStamp cheer={cheer} />}
      </header>

      <Verdict snapshot={snapshot} replay={replay} />

      <div className={styles.slipScroll}>
        <table className={`${styles.ledgerTable} ${styles.seatsTable}`}>
          <caption className="sr-only">Every seat, as opened</caption>
          <thead>
            <tr>
              <th scope="col">Seat</th>
              <th scope="col" className={styles.num}>Number</th>
              {[0, 1, 2].map((lap) => (
                <th key={lap} scope="col">
                  Lap {lap + 1}
                </th>
              ))}
              <th scope="col">Call</th>
              <th scope="col" className={styles.num}>Owed</th>
              {replay.paid !== null && <th scope="col" className={styles.num}>Paid</th>}
            </tr>
          </thead>
          <tbody>
            {table.numbers.map((number, seat) => {
              const check = replay.seats[seat];
              const lastPlay = table.plays[DUEL.lapCount - 1]?.[seat] ?? null;
              const distance = settlement?.call.distances[seat];
              return (
                <tr key={seat}>
                  <th scope="row">
                    {name(seat)}
                    {table.glanceLap[seat] != null && <span className={styles.dim}>glanced in lap {(table.glanceLap[seat] ?? 0) + 1}</span>}
                    {facts.showTarget[seat] != null && <span className={styles.dim}>showed {name(facts.showTarget[seat] ?? 0).toLowerCase()}</span>}
                  </th>
                  <td className={styles.num} data-label="Number">
                    {shown(number)}
                  </td>
                  {[0, 1, 2].map((lap) => {
                    const play = table.plays[lap]?.[seat] ?? null;
                    return (
                      <td key={lap} data-result={play?.stay ? "won" : undefined} data-label={`Lap ${lap + 1}`}>
                        {play === null ? "no play" : play.stay ? "stay" : "pass"}
                      </td>
                    );
                  })}
                  <td data-label="Call">
                    {lastPlay === null ? "none" : shown(lastPlay.call)}
                    {distance !== undefined && (
                      <span className={styles.dim}>{distance === DUEL.missingCall ? "counts as missing" : `${distance} off`}</span>
                    )}
                  </td>
                  <td className={`${styles.num} ${styles.key}`} data-label="Owed">
                    {check?.replayed ?? "?"}
                    {check !== undefined && !check.matches && <span className={styles.dim}>opened {check.opened}</span>}
                  </td>
                  {replay.paid !== null && (
                    <td className={styles.num} data-label="Paid">
                      {replay.paid[seat]}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {settlement !== null && (
        <div className={styles.slipScroll}>
          <table className={styles.ledgerTable}>
            <caption className="sr-only">Every pot, as the rules engine recomputed it</caption>
            <thead>
              <tr>
                <th scope="col">Pot</th>
                <th scope="col" className={styles.num}>{facts.staked ? "Chips" : "Points"}</th>
                <th scope="col">Stayed</th>
                <th scope="col">Taken by</th>
                <th scope="col" className={styles.num}>Rolls on</th>
              </tr>
            </thead>
            <tbody>
              {settlement.laps.map((lap) => {
                const stayers = lap.stayed.flatMap((stayed, seat) => (stayed ? [name(seat)] : []));
                return (
                  <tr key={lap.lap}>
                    <th scope="row">
                      Lap {lap.lap + 1}
                      <span className={styles.dim}>
                        ante {DUEL.ante[lap.lap]} · stay {DUEL.stay[lap.lap]}
                      </span>
                    </th>
                    <td className={`${styles.num} ${styles.key}`} data-label={facts.staked ? "Chips" : "Points"}>
                      {lap.pot}
                    </td>
                    <td data-label="Stayed">{stayers.length === 0 ? "nobody" : listWords(stayers)}</td>
                    <td data-label="Taken by">
                      {lap.winners.length === 0
                        ? "nobody"
                        : lap.winners.map((seat) => `${name(seat)} ${lap.shares[seat] ?? 0}`).join(", ")}
                    </td>
                    <td className={styles.num} data-label="Rolls on">
                      {lap.carryOut}
                    </td>
                  </tr>
                );
              })}
              <tr className={styles.callRow}>
                <th scope="row">
                  The call
                  <span className={styles.dim}>each seat adds {DUEL.callAnte}; the closest call takes it</span>
                </th>
                <td className={`${styles.num} ${styles.key}`} data-label={facts.staked ? "Chips" : "Points"}>
                  {settlement.call.pot}
                </td>
                <td className={styles.optional}>—</td>
                <td data-label="Taken by">
                  {settlement.call.winners.map((seat) => `${name(seat)} ${settlement.call.shares[seat] ?? 0}`).join(", ")}
                </td>
                <td className={`${styles.num} ${styles.optional}`}>0</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {flip.chain !== null && <ProofLine snapshot={snapshot} proving={proving} onProve={onProve} />}
    </section>
  );
}

function Verdict({ snapshot, replay }: { snapshot: DuelSnapshot; replay: ReplayCheck }) {
  const flip = snapshot.flip;
  const facts = snapshot.facts;
  if (flip === null || facts === null) return null;
  if (replay.settlement === null) {
    return (
      <p className={styles.verdict} data-ok="false">
        The opened values do not form a valid table ({replay.error}). Nothing here can be trusted.
      </p>
    );
  }
  const replayed = replay.seats.map((seat) => seat.replayed).join(" · ");
  const opened = flip.owed.join(" · ");
  return (
    <div className={styles.verdict} data-ok={replay.ok}>
      <p>
        {replay.ok ? "✓ " : "✗ "}
        Owed per seat, recomputed in this browser by the rules engine: <strong>{replayed}</strong>.{" "}
        {flip.chain === null ? "Settled by the practice table" : "Opened by the contract"}: <strong>{opened}</strong>.
        {facts.proven && (
          <>
            {" "}
            Recorded on chain by <code>proveDuel</code>: <strong>{facts.owed.join(" · ")}</strong>.
          </>
        )}{" "}
        {replay.ok ? "They match." : "They do not match."}
        {!replay.conserved && " The amounts do not add up to every chip put in."}
      </p>
      {flip.chain === null ? (
        <p className={styles.verdictNote}>
          Practice runs the same rules engine with your browser&apos;s randomness. On Sepolia every number is drawn and every
          pot settled under encryption, then opened with the key network&apos;s signatures.
        </p>
      ) : (
        <p className={styles.verdictNote}>
          <Link className="link" href={verifyDuelPath(flip.chain.tableId)}>
            Verify table #{flip.chain.tableId.toString()} from the chain →
          </Link>{" "}
          {snapshot.txs.map((tx) => {
            const url = explorerTxUrl(tx.hash);
            return url === undefined ? (
              <span key={tx.hash} className={styles.tx}>
                {tx.label} {shortHandle(tx.hash, 8, 6)}
              </span>
            ) : (
              <a key={tx.hash} className={`${styles.tx} link`} href={url} target="_blank" rel="noreferrer">
                {tx.label} {shortHandle(tx.hash, 8, 6)}
              </a>
            );
          })}
        </p>
      )}
    </div>
  );
}

function ProofLine({ snapshot, proving, onProve }: { snapshot: DuelSnapshot; proving: boolean; onProve: () => void }) {
  const facts = snapshot.facts;
  const proof = snapshot.proof;
  if (facts?.proven === true || proof?.status === "proven") {
    const hash = proof?.status === "proven" ? proof.txHash : null;
    const url = hash === null ? undefined : explorerTxUrl(hash);
    return (
      <p className={styles.verdictNote}>
        Proven on chain: the contract checked the key network&apos;s signatures over every opened value and replayed the table
        in plain Solidity.
        {hash !== null &&
          (url === undefined ? (
            <span className={styles.tx}> prove {shortHandle(hash, 8, 6)}</span>
          ) : (
            <a className={`${styles.tx} link`} href={url} target="_blank" rel="noreferrer">
              prove {shortHandle(hash, 8, 6)}
            </a>
          ))}
      </p>
    );
  }
  return (
    <div className={styles.proof}>
      <button type="button" className="btn btn--gold" onClick={onProve} disabled={proving}>
        {proving ? "Proving…" : "Prove on chain"}
      </button>
      <p className="panel__fine">
        Sends the opened values and the key network&apos;s signatures to <code>proveDuel</code>, which checks them and replays the
        table in Solidity. Anyone may do it; the sponsor covers the gas.
      </p>
    </div>
  );
}
