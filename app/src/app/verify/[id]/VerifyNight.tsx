"use client";

/**
 * Verifies one finished night with no wallet: reads its public facts and handles, fetches every
 * opened value from the key network with its proof, replays the night through the rules engine, and
 * shows the replay room by room next to what the contract paid. Also shows whether the night was
 * proven on chain and the access-control facts for the player's number.
 */
import { ANTE, CALL_EXACT, CALL_FEE, CALL_NEAR, CALL_NEAR_RANGE, STAY } from "@rules";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { isLocal, publicClient } from "../../../lib/chain.ts";
import { missingContracts } from "../../../lib/contracts.ts";
import { readAclFacts, readAclHistory, type AclFacts, type AclHistory } from "../../../lib/fhe/acl.ts";
import { ensureFunded, FundRequestError } from "../../../lib/fund.ts";
import { toNightChainError } from "../../../lib/night/chain.ts";
import { explainNight, signedChips, type ExplanationFailure, type NightExplanation, type RoomLine } from "../../../lib/night/explain.ts";
import {
  findNightTxs,
  nightContract,
  openNight,
  readNightCount,
  readNightFacts,
  readNumberHandle,
  sendProveNight,
  type NightFacts,
  type NightTxs,
  type OpenedNight,
} from "../../../lib/night/onchain.ts";
import { parseNightId, verifyPath } from "../../../lib/night/ids.ts";
import { OPENED_COUNT, openedLabel } from "../../../lib/night/opened.ts";
import { escrowNote } from "../../../lib/payback.ts";
import { revertOf } from "../../../lib/revert.ts";
import { useGuest } from "../../../lib/useGuest.ts";
import { AddressLink, Fact, Mono, shortHex, TxLink } from "../ui.tsx";
import styles from "../verify.module.css";

type Load =
  | { readonly kind: "loading"; readonly step: string }
  | { readonly kind: "failed"; readonly message: string }
  /** No night has this number yet; `count` is how many there are, when it could be read. */
  | { readonly kind: "missing"; readonly count: bigint | null }
  | { readonly kind: "live"; readonly facts: NightFacts }
  | {
      readonly kind: "open";
      readonly facts: NightFacts;
      readonly opened: OpenedNight;
      readonly story: NightExplanation | ExplanationFailure;
    };

type Acl =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly handle: Hex; readonly facts: AclFacts; readonly history: AclHistory | null; readonly historyNote: string | null };

type Prove =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly step: string }
  | { readonly kind: "done"; readonly txHash: Hex }
  | { readonly kind: "failed"; readonly message: string };

const shown = (raw: number) => raw + 1;

export function VerifyNight({ rawId }: { rawId: string }) {
  const id = parseNightId(rawId);
  const configured = missingContracts(["night"]).length === 0;
  const [load, setLoad] = useState<Load>({ kind: "loading", step: "Reading the night's public facts" });
  const [txs, setTxs] = useState<NightTxs | null>(null);
  const [acl, setAcl] = useState<Acl>({ kind: "loading" });
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (id === null || !configured) return;
    let live = true;
    const set = <T,>(setter: (value: T) => void) => (value: T) => {
      if (live) setter(value);
    };
    const setLoadSafe = set(setLoad);
    const setTxsSafe = set(setTxs);
    const setAclSafe = set(setAcl);

    (async () => {
      let facts: NightFacts;
      try {
        facts = await readNightFacts(id);
      } catch (error) {
        // A number past the night count is not an error worth retrying: that night does not exist yet.
        const count = await readNightCount().catch(() => null);
        if (revertOf(error)?.name === "UnknownNight" || (count !== null && id > count)) {
          setLoadSafe({ kind: "missing", count });
        } else {
          setLoadSafe({ kind: "failed", message: toNightChainError(error, "flip").message });
        }
        return;
      }
      if (/^0x0{40}$/i.test(facts.player)) {
        setLoadSafe({ kind: "missing", count: await readNightCount().catch(() => null) });
        return;
      }

      // Transactions and access-list facts load beside the replay; neither blocks it.
      const txsPromise = findNightTxs(id).then((found) => {
        setTxsSafe(found);
        return found;
      });
      loadAcl(id, facts, txsPromise).then(setAclSafe, (error: unknown) =>
        setAclSafe({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
      );

      if (!facts.finished) {
        setLoadSafe({ kind: "live", facts });
        return;
      }
      setLoadSafe({ kind: "loading", step: "Fetching the 21 opened values and the key network's proof" });
      try {
        const opened = await openNight(id);
        setLoadSafe({ kind: "open", facts, opened, story: explainNight(opened.revealed, opened) });
      } catch (error) {
        setLoadSafe({ kind: "failed", message: toNightChainError(error, "flip").message });
      }
    })();

    return () => {
      live = false;
    };
  }, [id, configured, version]);

  if (id === null) {
    return (
      <Shell title="Not a night">
        <p className={styles.lede}>
          &ldquo;{rawId}&rdquo; is not a night number. Night numbers are whole numbers from 1. <Link className={styles.link} href="/verify">Pick a night</Link>.
        </p>
      </Shell>
    );
  }
  if (!configured) {
    return (
      <Shell title={`Night #${id}`}>
        <p className={styles.lede}>The Night is not deployed on this network yet, so there is nothing to verify.</p>
      </Shell>
    );
  }

  return (
    <Shell title={`Night #${id}`}>
      {load.kind === "loading" && (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          {load.step}…
        </p>
      )}
      {load.kind === "failed" && (
        <div className={`${styles.verdict} ${styles.verdictBad}`} role="alert">
          <p className={styles.verdictLine}>Could not verify this night</p>
          <p className={styles.note}>{load.message}</p>
          <div className={styles.row}>
            <button type="button" className="btn btn--ghost" onClick={reload}>
              Try again
            </button>
          </div>
        </div>
      )}
      {load.kind === "missing" && <MissingNight id={id} count={load.count} />}
      {load.kind === "live" && <LiveNight facts={load.facts} />}
      {load.kind === "open" && (
        <>
          <Verdict facts={load.facts} opened={load.opened} story={load.story} txs={txs} onProven={reload} />
          {"rooms" in load.story && <Replay story={load.story} />}
          <OpenedValues opened={load.opened} />
        </>
      )}
      {(load.kind === "live" || load.kind === "open") && (
        <>
          <AclSection acl={acl} facts={load.facts} />
          <Transactions txs={txs} facts={load.facts} />
        </>
      )}
    </Shell>
  );
}

async function loadAcl(id: bigint, facts: NightFacts, txsPromise: Promise<NightTxs>): Promise<Acl> {
  const night = nightContract().address;
  const handle = await readNumberHandle(id);
  const aclFacts = await readAclFacts(handle, [facts.player, night]);
  const txs = await txsPromise;
  if (txs.entered === null) {
    return {
      kind: "ready",
      handle,
      facts: aclFacts,
      history: null,
      historyNote: "The public endpoints would not search the night's blocks, so the grant history is not shown.",
    };
  }
  try {
    const latest = await publicClient.getBlockNumber();
    const history = await readAclHistory({
      handle,
      account: facts.player,
      publisher: night,
      fromBlock: txs.entered.blockNumber,
      toBlock: latest,
    });
    return { kind: "ready", handle, facts: aclFacts, history, historyNote: null };
  } catch {
    return {
      kind: "ready",
      handle,
      facts: aclFacts,
      history: null,
      historyNote: "The public endpoints refused to search the access-control log, so the grant history is not shown.",
    };
  }
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">Verify{isLocal ? " · local node" : " · Sepolia"} · no wallet</p>
        <h1 className="page-head__title">{title}</h1>
        <p className="page-head__lede">
          Every hidden value of a finished night is opened by the key network with a signature anyone can check. This
          page fetches them, replays the night through the same rules engine the game uses, and compares the result
          with what the contract paid. No wallet, nothing to trust but the signatures.
        </p>
      </header>
      {children}
    </div>
  );
}

function MissingNight({ id, count }: { id: bigint; count: bigint | null }) {
  return (
    <section className={`${styles.verdict} ${styles.verdictPending}`} aria-labelledby="missing-title">
      <p className={styles.verdictLine} id="missing-title">
        Night #{id.toString()} doesn&rsquo;t exist yet
      </p>
      <p className={styles.note}>
        {count === null
          ? "No night with this number has been played on this contract."
          : count === 0n
            ? "No night has been played on this contract yet."
            : `${count === 1n ? "1 night has" : `${count} nights have`} been played on this contract so far, so the latest is night #${count}.`}
      </p>
      <div className={styles.row}>
        <Link className={styles.link} href="/verify">
          See every night
        </Link>
        {count !== null && count > 0n && (
          <Link className={styles.link} href={verifyPath(count)}>
            Verify night #{count.toString()}
          </Link>
        )}
      </div>
    </section>
  );
}

function LiveNight({ facts }: { facts: NightFacts }) {
  const expiresAt = new Date((facts.lastActionAt + 600) * 1000);
  return (
    <section className={`${styles.verdict} ${styles.verdictPending}`} aria-labelledby="live-title">
      <p className={styles.verdictLine} id="live-title">
        This night is still being played
      </p>
      <p className={styles.note}>
        Player <AddressLink address={facts.player} /> has acted in {facts.acted} of 3 rooms. Nothing about it is open
        yet: the number below is on no account&rsquo;s access list, the player&rsquo;s included. Come back when it
        finishes. If it stays idle, anyone may expire it from {expiresAt.toLocaleString()}.
      </p>
    </section>
  );
}

function Verdict(props: {
  facts: NightFacts;
  opened: OpenedNight;
  story: NightExplanation | ExplanationFailure;
  txs: NightTxs | null;
  onProven: () => void;
}) {
  const { facts, opened, story, txs, onProven } = props;
  const chainAgrees = !facts.proven || (facts.owed === opened.owed && facts.funded === opened.funded);
  const good = story.matches && chainAgrees;
  return (
    <section className={`${styles.verdict} ${styles.reveal}${good ? "" : ` ${styles.verdictBad}`}`} aria-labelledby="verdict-title">
      <span className={styles.stamp} aria-hidden="true">
        <span className={styles.stampSmall}>Replayed</span>
        <span className={styles.stampWord}>{good ? "Match" : "Mismatch"}</span>
      </span>
      <p className={styles.eyebrow}>Verdict</p>
      <p className={styles.verdictLine} id="verdict-title">
        {good ? "The replay matches what the contract paid." : "Mismatch: the replay does not give what the contract opened."}
      </p>
      {"rooms" in story ? (
        <dl className={styles.dl}>
          <dt>Replayed by the rules engine</dt>
          <dd>
            Pays back <span className={styles.fig}>{story.replayedOwed}</span> ({escrowNote(story.replayedOwed, story.escrow)})
          </dd>
          <dt>Opened by the contract</dt>
          <dd>
            Pays back <span className={styles.fig}>{story.openedOwed}</span>
          </dd>
          <dt>Escrow moved</dt>
          <dd>
            <Fact ok={story.funded}>{story.funded ? "yes" : "no"}</Fact>
            {story.funded ? "" : ": an unfunded night pays nothing"}
          </dd>
          <dt>Paid back to the player</dt>
          <dd>
            <span className={styles.fig}>{story.paid}</span>
            {story.funded ? ` chips (${escrowNote(story.paid, story.escrow)})` : " chips"}
          </dd>
          {story.expired && (
            <>
              <dt>Expired</dt>
              <dd>Missing choices counted as passes and the call scored nothing.</dd>
            </>
          )}
        </dl>
      ) : (
        <p className={styles.note}>The opened values are outside the rules&rsquo; ranges: {story.error}</p>
      )}
      <ProofStatus facts={facts} opened={opened} txs={txs} onProven={onProven} />
    </section>
  );
}

function ProofStatus({ facts, opened, txs, onProven }: { facts: NightFacts; opened: OpenedNight; txs: NightTxs | null; onProven: () => void }) {
  const guest = useGuest("a");
  const [prove, setProve] = useState<Prove>({ kind: "idle" });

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
      setProve({ kind: "working", step: "Sending proveNight" });
      const tx = await sendProveNight(guest, opened);
      setProve({ kind: "done", txHash: tx.hash });
      onProven();
    } catch (error) {
      setProve({ kind: "failed", message: toNightChainError(error, "prove").message });
    }
  }, [guest, opened, onProven]);

  if (facts.proven) {
    return (
      <p className={styles.note}>
        <Fact ok>Proven on chain.</Fact> The contract checked the key network&rsquo;s signatures over these{" "}
        {OPENED_COUNT} values, replayed the night in plain Solidity and recorded {facts.owed} chips owed
        {txs?.proven ? (
          <>
            {" "}
            in <TxLink hash={txs.proven.hash} />
          </>
        ) : null}
        .
      </p>
    );
  }
  if (prove.kind === "done") {
    // The proof is mined but the RPC may still serve the night's state from before it: say so from the receipt.
    return (
      <p className={styles.note} role="status">
        <Fact ok>Proven on chain.</Fact> The contract checked the key network&rsquo;s signatures over these{" "}
        {OPENED_COUNT} values and replayed the night in plain Solidity in <TxLink hash={prove.txHash} />.
      </p>
    );
  }
  return (
    <div className={styles.attempt}>
      <p className={styles.note}>
        <Fact ok={false}>Not proven on chain yet.</Fact> The values above carry the key network&rsquo;s signatures;
        proving sends them to the contract, which checks the signatures and replays the night in Solidity. Anyone may
        do it. It costs a little test ETH, which this site&rsquo;s sponsor covers.
      </p>
      <div className={styles.row}>
        <button type="button" className="btn btn--gold" onClick={run} disabled={guest === null || prove.kind === "working"}>
          Prove this night on chain
        </button>
        {prove.kind === "working" && <span role="status">{prove.step}…</span>}
        {prove.kind === "failed" && <span role="alert">{prove.message}</span>}
      </div>
    </div>
  );
}

function choiceSentence(line: RoomLine): string {
  if (!line.dealt) return "The night expired before this room was dealt. It counts as a pass against nobody.";
  if (line.expired) return "No choice was sent before the night expired. It counts as a pass.";
  if (line.choice === "pass") {
    return line.holders === 0
      ? "The player passed with both ghosts gone: the antes roll over to the next room."
      : "The player passed.";
  }
  const against =
    line.holders === 0 ? "an empty table" : `${line.holders === 1 ? "the ghost" : "the best ghost"} holding ${shown(line.best ?? 0)}`;
  return `The player stayed against ${against}: ${line.result}.`;
}

function Replay({ story }: { story: NightExplanation }) {
  const trail = story.rooms.filter((line) => line.room < 2 && line.call !== null);
  return (
    <section className={styles.section} aria-labelledby="replay-title">
      <h2 className={styles.sectionTitle} id="replay-title">
        The night, replayed
      </h2>
      <p className={styles.note}>
        The player wore <strong className={styles.fig}>{shown(story.number)}</strong>. Numbers are shown 1 to 64; a ghost bolts when the
        highest number it can see (never its own) is above its nerve and its coin is not 0.
      </p>

      {story.rooms.map((line) => (
        <div className={styles.room} key={line.room}>
          <h3 className={styles.roomTitle}>
            Room {line.room + 1} · ante {ANTE[line.room]}, stay {STAY[line.room]}
          </h3>
          {line.ghosts !== null && (
            <div className={styles.scroll}>
              <table className={`${styles.table} ${styles.stack}`}>
                <thead>
                  <tr>
                    <th scope="col">Ghost</th>
                    <th scope="col" className={styles.num}>Number</th>
                    <th scope="col" className={styles.num}>Coin</th>
                    <th scope="col" className={styles.num}>Saw</th>
                    <th scope="col" className={styles.num}>Nerve</th>
                    <th scope="col">Bolted</th>
                    <th scope="col">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {line.ghosts.map((ghost) => (
                    <tr key={ghost.ghost}>
                      <th scope="row" data-label="Ghost">
                        {ghost.ghost}
                      </th>
                      <td className={styles.num} data-label="Number">
                        {shown(ghost.number)}
                      </td>
                      <td className={styles.num} data-label="Coin">
                        {ghost.coin}
                      </td>
                      <td className={styles.num} data-label="Saw">
                        {shown(ghost.seen)}
                      </td>
                      <td className={styles.num} data-label="Nerve">
                        {ghost.nerve}
                      </td>
                      <td data-label="Bolted">{ghost.bolted ? "bolted" : "held"}</td>
                      <td className={styles.wide} data-label="Why">
                        {ghost.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={styles.note}>{choiceSentence(line)}</p>
          <p className={styles.note}>
            Chips: <strong className={styles.fig}>{signedChips(line.delta)}</strong>
            {line.carryIn > 0 ? `, with ${line.carryIn} carried in` : ""}
            {line.carryOut > 0 ? `; ${line.carryOut} carried out` : ""}.
          </p>
        </div>
      ))}

      <div className={styles.room}>
        <h3 className={styles.roomTitle}>The call</h3>
        <p className={styles.note}>
          {story.call.call === null
            ? `No call was sent: the night expired before the last move, so the missing call scored as a miss, ${signedChips(story.call.delta)} chips.`
            : `Called ${shown(story.call.call)} against ${shown(story.number)}: ${story.call.result}, ${signedChips(story.call.delta)} chips. ` +
              `(Exact pays ${CALL_EXACT}, within ${CALL_NEAR_RANGE} pays ${CALL_NEAR}, the fee is ${CALL_FEE}.)`}
        </p>
        {trail.length > 0 && (
          <p className={styles.note}>
            The trail: sealed calls sent with earlier rooms, never scored:{" "}
            {trail.map((line) => `room ${line.room + 1} → ${shown(line.call ?? 0)}`).join(", ")}.
          </p>
        )}
        <p className={styles.note}>
          Total: {story.escrow} escrowed {signedChips(story.net)} = <strong>{story.replayedOwed} chips owed</strong>.
        </p>
      </div>
    </section>
  );
}

function OpenedValues({ opened }: { opened: OpenedNight }) {
  return (
    <section className={styles.section} aria-labelledby="opened-title">
      <h2 className={styles.sectionTitle} id="opened-title">
        The {OPENED_COUNT} opened values
      </h2>
      <p className={styles.note}>
        In the contract&rsquo;s canonical order. Rooms never dealt or played hold encryptions of zero and are ignored
        by the replay ({opened.facts.dealt} dealt, {opened.facts.acted} played).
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
              {opened.handles.map((handle, index) => (
                <tr key={index}>
                  <td>{index}</td>
                  <td>{openedLabel(index)}</td>
                  <td className={styles.num}>{String(opened.words[index])}</td>
                  <td>
                    <Mono title={handle}>{shortHex(handle, 10, 8)}</Mono>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.note}>Key network proof ({(opened.decryptionProof.length - 2) / 2} bytes):</p>
        <pre className={styles.raw}>{opened.decryptionProof}</pre>
      </details>
    </section>
  );
}

function AclSection({ acl, facts }: { acl: Acl; facts: NightFacts }) {
  return (
    <section className={styles.section} aria-labelledby="acl-title">
      <h2 className={styles.sectionTitle} id="acl-title">
        Who could read the number
      </h2>
      <p className={styles.note}>
        Read from the protocol&rsquo;s access-control contract, the same list the key network checks before it
        decrypts anything for anyone.
      </p>
      {acl.kind === "loading" && (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          Reading the access list…
        </p>
      )}
      {acl.kind === "failed" && (
        <p className={styles.note} role="alert">
          Could not read the access list: {acl.message}
        </p>
      )}
      {acl.kind === "ready" && <AclFactsView acl={acl} facts={facts} />}
    </section>
  );
}

function AclFactsView({ acl, facts }: { acl: Extract<Acl, { kind: "ready" }>; facts: NightFacts }) {
  const [player, contract] = acl.facts.allowed;
  return (
    <>
      <dl className={styles.dl}>
        <dt>Number handle</dt>
        <dd>
          <Mono title={acl.handle}>{shortHex(acl.handle, 10, 8)}</Mono>
        </dd>
        <dt>ACL contract</dt>
        <dd>
          <AddressLink address={acl.facts.acl} />
        </dd>
        <dt>Player on the list</dt>
        <dd>
          <Fact ok={player?.allowed === false}>{player?.allowed ? "yes" : "no"}</Fact> (
          <Mono>persistAllowed(handle, {shortHex(facts.player)})</Mono> is {String(player?.allowed ?? false)})
        </dd>
        <dt>Night contract on the list</dt>
        <dd>
          <Fact ok={contract?.allowed === true}>{contract?.allowed ? "yes" : "no"}</Fact>: it computes with the number
          but cannot show it to anyone.
        </dd>
        <dt>Publicly decryptable</dt>
        <dd>
          <Fact ok={acl.facts.isPublic === facts.finished}>{acl.facts.isPublic ? "yes" : "no"}</Fact>
          {facts.finished ? " (opened when the night finished)" : " (it opens when the night finishes)"}
        </dd>
      </dl>
      {acl.history !== null ? (
        <p className={styles.note}>
          {acl.history.grantsToAccount.length === 0 ? (
            <>
              <Fact ok>
                <span className={styles.never}>Never on the list.</span>
              </Fact> The access-control log from the night&rsquo;s first block (
              {acl.history.fromBlock.toString()}) to block {acl.history.toBlock.toString()} records no grant of this
              handle to the player.
            </>
          ) : (
            <>
              <Fact ok={false}>Granted to the player</Fact> in{" "}
              {acl.history.grantsToAccount.map((grant) => (
                <TxLink key={grant.txHash} hash={grant.txHash} />
              ))}
              .
            </>
          )}{" "}
          {acl.history.madePublic !== null && (
            <>
              Made public by the Night contract in <TxLink hash={acl.history.madePublic.txHash} />.
            </>
          )}
        </p>
      ) : (
        acl.historyNote !== null && <p className={styles.note}>{acl.historyNote}</p>
      )}
    </>
  );
}

function Transactions({ txs, facts }: { txs: NightTxs | null; facts: NightFacts }) {
  return (
    <section className={styles.section} aria-labelledby="txs-title">
      <h2 className={styles.sectionTitle} id="txs-title">
        Transactions
      </h2>
      <dl className={styles.dl}>
        <dt>Player</dt>
        <dd>
          <AddressLink address={facts.player as Address} />
        </dd>
        <dt>Night contract</dt>
        <dd>
          <AddressLink address={nightContract().address} />
        </dd>
      </dl>
      {txs === null ? (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          Searching the night&rsquo;s events…
        </p>
      ) : (
        <>
          <ul className={styles.txList}>
            {txs.entered && (
              <li>
                Entered: <TxLink hash={txs.entered.hash} />
              </li>
            )}
            {txs.acted.map((act, room) =>
              act ? (
                <li key={room}>
                  Room {room + 1}: <TxLink hash={act.hash} />
                </li>
              ) : null,
            )}
            {txs.finished && (
              <li>
                Finished{facts.expired ? " by expiry" : ""}: <TxLink hash={txs.finished.hash} />
              </li>
            )}
            {txs.proven && (
              <li>
                Proven: <TxLink hash={txs.proven.hash} />
              </li>
            )}
          </ul>
          {!txs.complete && (
            <p className={styles.note}>
              Some transactions were not found: the public endpoints search a limited range of blocks.
            </p>
          )}
        </>
      )}
    </section>
  );
}
