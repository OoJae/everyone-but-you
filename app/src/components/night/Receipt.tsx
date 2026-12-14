/**
 * The receipt of the night: every value opened at the flip, the night recomputed by the rules engine in
 * this browser, and whether that matches what the contract (or the practice driver) settled.
 */

import Link from "next/link";
import { ESCROW, type NightReplay } from "@rules";
import { explorerTxUrl } from "../../lib/chain.ts";
import { nightCheer } from "../../lib/cheer.ts";
import type { FlipView } from "../../lib/night/types.ts";
import { escrowNote } from "../../lib/payback.ts";
import type { BeliefView, PlayedRoom } from "../../lib/night/useNight.ts";
import { CallStamp } from "./CallStamp.tsx";
import { percent, roomProfile, shortHandle, shown, signed } from "./cast.ts";
import { Gauge } from "./Gauge.tsx";

interface ReceiptProps {
  readonly flip: FlipView;
  readonly replay: NightReplay | null;
  readonly matches: boolean | null;
  readonly rooms: readonly PlayedRoom[];
  readonly belief: BeliefView;
}

const CALL_WORDS = { exact: "exact", near: "near", miss: "missed", none: "no call" } as const;

export function Receipt({ flip, replay, matches, rooms, belief }: ReceiptProps) {
  const { revealed } = flip;
  const number = revealed.number;
  const net = flip.owed - ESCROW;
  const trail = rooms.map((room) => room.call).filter((call): call is number => call !== undefined);
  const cheer = replay === null ? null : nightCheer(replay.call, number);

  return (
    <section className="receipt receipt--slip" aria-labelledby="receipt-title">
      <header className="receipt__head">
        <p className="eyebrow">The night, opened</p>
        <h2 id="receipt-title" className="receipt__title">
          You wore <span className="receipt__number">{shown(number)}</span>
        </h2>
        <p className="receipt__sum">
          {flip.funded ? "Paid back" : "Would have paid back"} <strong>{flip.owed}</strong>{" "}
          <span className="receipt__net" data-sign={Math.sign(net)}>
            ({escrowNote(flip.owed, ESCROW)})
          </span>
          {!flip.funded && <span className="receipt__warn"> · the escrow never moved, so nothing was paid</span>}
        </p>
        {cheer !== null && <CallStamp cheer={cheer} />}
      </header>

      <Verdict flip={flip} replay={replay} matches={matches} />

      <div className="receipt__scroll">
        <table className="receipt__table">
          <caption className="sr-only">Every room of the night, as opened</caption>
          <thead>
            <tr>
              <th scope="col">Room</th>
              <th scope="col">Ghost A</th>
              <th scope="col">Ghost B</th>
              <th scope="col">You</th>
              <th scope="col">Result</th>
              <th scope="col" className="num">
                Chips
              </th>
            </tr>
          </thead>
          <tbody>
            {revealed.deals.map((deal, index) => {
              const profile = roomProfile(index);
              const replayed = replay?.rooms[index];
              const move = revealed.moves[index];
              return (
                <tr key={index}>
                  <th scope="row">
                    {profile.name}
                    <span className="receipt__dim">
                      ante {profile.ante} · stay {profile.stay}
                    </span>
                  </th>
                  <td data-label="Ghost A">
                    <GhostCell name={profile.ghosts.A.name} number={deal.ghostA} coin={deal.coinA} bolted={replayed?.boltA ?? false} />
                  </td>
                  <td data-label="Ghost B">
                    <GhostCell name={profile.ghosts.B.name} number={deal.ghostB} coin={deal.coinB} bolted={replayed?.boltB ?? false} />
                  </td>
                  <td data-label="You">
                    {move === undefined ? "missed" : move.choice}
                    {move !== undefined && index === revealed.deals.length - 1 && (
                      <span className="receipt__dim">call {shown(move.call)}</span>
                    )}
                  </td>
                  <td data-result={replayed?.result} data-label="Result">
                    {replayed?.result ?? "?"}
                    {replayed !== undefined && replayed.carryIn > 0 && <span className="receipt__dim">carry in {replayed.carryIn}</span>}
                  </td>
                  <td className="num receipt__key" data-label="Chips">
                    {replayed === undefined ? "?" : signed(replayed.delta)}
                  </td>
                </tr>
              );
            })}
            <tr className="receipt__call">
              <th scope="row">The call</th>
              <td colSpan={3} className="receipt__wide">
                {replay?.call.call === null || replay === null
                  ? "No call"
                  : `You called ${shown(replay.call.call)}; you wore ${shown(number)}`}
              </td>
              <td data-label="Result">{replay === null ? "?" : CALL_WORDS[replay.call.result]}</td>
              <td className="num receipt__key" data-label="Chips">
                {replay === null ? "?" : signed(replay.call.delta)}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5}>
                Net for the night
              </th>
              <td className="num">{replay === null ? "?" : signed(replay.net)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="receipt__read">
        <Gauge probabilities={belief.probabilities} summary={belief.summary} truth={number} label="Your read at the end" compact />
        <p>
          Your gauge gave {shown(number)} a {percent(belief.probabilities[number] ?? 0)} chance.
          {trail.length > 1 && (
            <>
              {" "}
              Earlier rooms also sealed a call, filled in from your read and never scored:{" "}
              {trail.slice(0, -1).map((call) => shown(call)).join(" → ")}.
            </>
          )}
        </p>
      </div>
    </section>
  );
}

function GhostCell({ name, number, coin, bolted }: { name: string; number: number; coin: number; bolted: boolean }) {
  return (
    <>
      <span className="receipt__ghost">
        {name} <strong>{shown(number)}</strong>
      </span>
      <span className="receipt__dim">
        coin {coin} ({coin === 0 ? "steady" : "skittish"}) · {bolted ? "bolted" : "held"}
      </span>
    </>
  );
}

function Verdict({ flip, replay, matches }: { flip: FlipView; replay: NightReplay | null; matches: boolean | null }) {
  if (replay === null) {
    return (
      <p className="verdict" data-ok="false">
        The opened values do not form a valid night. Nothing here can be trusted.
      </p>
    );
  }
  const chain = flip.chain;
  return (
    <div className="verdict" data-ok={matches === true}>
      <p>
        {matches === true ? "✓ " : "✗ "}
        Recomputed in this browser by the rules engine: <strong>{replay.owed}</strong>.{" "}
        {chain === null ? "Settled by the practice table" : "Opened by the contract"}: <strong>{flip.owed}</strong>.{" "}
        {matches === true ? "They match." : "They do not match."}
      </p>
      {chain === null ? (
        <p className="verdict__note">
          Practice runs the same rules engine with your browser's randomness. On Sepolia the numbers are drawn and
          settled under encryption, then opened with the key network&apos;s signatures.
        </p>
      ) : (
        <p className="verdict__note">
          <Link className="link" href={`/verify/${chain.nightId.toString()}`}>
            Verify night #{chain.nightId.toString()} from the chain →
          </Link>{" "}
          {chain.txs.map((hash, index) => {
            const url = explorerTxUrl(hash);
            const label = index === 0 ? "enter" : `act ${index}`;
            return url === undefined ? (
              <span key={hash} className="receipt__tx">
                {label} {shortHandle(hash, 8, 6)}
              </span>
            ) : (
              <a key={hash} className="receipt__tx link" href={url} target="_blank" rel="noreferrer">
                {label} {shortHandle(hash, 8, 6)}
              </a>
            );
          })}
        </p>
      )}
    </div>
  );
}
