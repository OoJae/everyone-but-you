"use client";

/**
 * The break-it panel: five ways to cheat the Night, each tried for real and each refused, with the
 * refusal exactly as it came back. Nothing here sends a transaction except "Start a night", which plays
 * an ordinary night (the same one /night?mode=chain continues).
 */
import { ESCROW } from "@rules";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { WaxSeal } from "../../components/art/Props.tsx";
import { isLocal } from "../../lib/chain.ts";
import { missingContracts } from "../../lib/contracts.ts";
import type { Guest } from "../../lib/guest.ts";
import {
  findTargets,
  readNumberAcl,
  tryActInOthersNight,
  tryForgeProof,
  tryReadCoin,
  tryReadOwnNumber,
  type AttemptResult,
  type Targets,
} from "../../lib/night/attempts.ts";
import { chainDriverFor, toNightChainError } from "../../lib/night/chain.ts";
import { parseNightId, verifyPath } from "../../lib/night/ids.ts";
import { OPENED_COUNT, OPENED_INDEX, openedLabel } from "../../lib/night/opened.ts";
import type { NightStage } from "../../lib/night/types.ts";
import { useGuest } from "../../lib/useGuest.ts";
import { AddressLink, Fact, Mono, TxLink } from "../verify/ui.tsx";
import styles from "../verify/verify.module.css";

const STAGE_TEXT: Record<NightStage["kind"], string> = {
  funding: "Getting test ETH and chips for this guest",
  sealing: "Sealing",
  sending: "Waiting for a block",
  dealing: "Dealing room 1",
  decrypting: "Decrypting the ghosts you may see",
  opening: "Opening",
  proving: "Proving",
};

function messageOf(error: unknown): string {
  return toNightChainError(error, "flip").message;
}

export function BreakIt() {
  const guest = useGuest("a");
  const configured = missingContracts(["night", "chipLedger", "faucet"]).length === 0;
  const [targets, setTargets] = useState<Targets | null>(null);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!configured || guest === null) return;
    let live = true;
    setTargetsError(null);
    findTargets(guest.address).then(
      (found) => live && setTargets(found),
      (error: unknown) => live && setTargetsError(messageOf(error)),
    );
    return () => {
      live = false;
    };
  }, [configured, guest, version]);

  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">Break it{isLocal ? " · local node" : " · Sepolia"} · five attempts · no wallet</p>
        <h1 className="page-head__title">
          Try to <em>cheat</em>
        </h1>
        <p className="page-head__lede">
          Five things a cheater would try, each run for real against the deployed contracts and the key network from
          this browser&rsquo;s guest key. Contract calls are simulated, so nothing here costs anything. Each one is
          refused, and the refusal is shown exactly as it came back.
        </p>
      </header>

      {!configured ? (
        <p className={styles.lede}>The Night is not deployed on this network yet, so there is nothing to attack.</p>
      ) : guest === null ? (
        <p className={`${styles.status} ${styles.loading}`} role="status">
          Loading the guest key…
        </p>
      ) : (
        <>
          <Seat guest={guest} targets={targets} error={targetsError} onChanged={refresh} />
          <Attempts guest={guest} targets={targets} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The guest and its night
// ---------------------------------------------------------------------------

function Seat(props: { guest: Guest; targets: Targets | null; error: string | null; onChanged: () => void }) {
  const { guest, targets, error, onChanged } = props;
  const [start, setStart] = useState<{ kind: "idle" } | { kind: "working"; text: string } | { kind: "failed"; message: string }>({
    kind: "idle",
  });

  const startNight = useCallback(async () => {
    setStart({ kind: "working", text: "Checking this guest" });
    try {
      await chainDriverFor(guest).enter((stage) => setStart({ kind: "working", text: STAGE_TEXT[stage.kind] }));
      setStart({ kind: "idle" });
      onChanged();
    } catch (failure) {
      setStart({ kind: "failed", message: messageOf(failure) });
    }
  }, [guest, onChanged]);

  return (
    <section className={styles.section} aria-labelledby="seat-title">
      <h2 className={styles.sectionTitle} id="seat-title">
        Your seat
      </h2>
      <dl className={styles.dl}>
        <dt>Guest key</dt>
        <dd>
          <AddressLink address={guest.address} />
        </dd>
        <dt>Your night in progress</dt>
        <dd>
          {targets === null ? "reading…" : targets.live === null ? "none" : <>night #{targets.live.toString()}</>}
        </dd>
        <dt>A finished night</dt>
        <dd>
          {targets === null ? (
            "reading…"
          ) : targets.finished === null ? (
            "none yet"
          ) : (
            <Link className={styles.link} href={verifyPath(targets.finished)}>
              night #{targets.finished.toString()}
            </Link>
          )}
        </dd>
        <dt>Another player&rsquo;s night</dt>
        <dd>{targets === null ? "reading…" : targets.other === null ? "none with a move yet" : `night #${targets.other}`}</dd>
      </dl>
      {error !== null && (
        <p className={styles.note} role="alert">
          {error}
        </p>
      )}
      {targets !== null && targets.live === null && (
        <div className={styles.attempt}>
          <p className={styles.note}>
            The first two attempts need a night in progress. Starting one plays an ordinary night: this guest gets test
            ETH and chips if it has none, escrows {ESCROW} chips and is dealt room 1. You can finish it at{" "}
            <Link className={styles.link} href="/night?mode=chain">
              the live table
            </Link>
            .
          </p>
          <div className={styles.row}>
            <button type="button" className="btn btn--gold" onClick={startNight} disabled={start.kind === "working"}>
              Start a night to attack
            </button>
            {start.kind === "working" && <span role="status">{start.text}…</span>}
            {start.kind === "failed" && <span role="alert">{start.message}</span>}
          </div>
        </div>
      )}
      <div className={styles.row}>
        <button type="button" className="btn btn--quiet" onClick={onChanged}>
          Read again
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The five attempts
// ---------------------------------------------------------------------------

function Attempts({ guest, targets }: { guest: Guest; targets: Targets | null }) {
  const [otherRaw, setOtherRaw] = useState("");
  const [finishedRaw, setFinishedRaw] = useState("");
  const [index, setIndex] = useState<number>(OPENED_INDEX.owed);

  const other = parseNightId(otherRaw) ?? targets?.other ?? null;
  const finished = parseNightId(finishedRaw) ?? targets?.finished ?? null;
  const live = targets?.live ?? null;
  const aclNight = live ?? targets?.finished ?? null;

  return (
    <>
      <AttemptCard
        number={1}
        title="Read your own number during the night"
        cheat="Ask the key network to decrypt the number you are wearing, with your own guest key, while the night is on."
        guard="The Night grants the number to no account, yours included, until the night ends. The key network decrypts only for accounts on a handle's access list."
        target={live}
        needs="a night in progress of your own"
        run={(id) => tryReadOwnNumber(guest, id)}
      />
      <AttemptCard
        number={2}
        title="Read a ghost's coin"
        cheat="Find the handle of a ghost's coin (it is public: the access-control contract logs every grant) and decrypt it, to know which ghosts are steady."
        guard="Coins are granted to the Night contract only. Knowing a handle is useless without being on its access list."
        target={live}
        needs="a night in progress"
        run={(id) => tryReadCoin(guest, id)}
      />
      <AttemptCard
        number={3}
        title="Act in someone else's night"
        cheat="Copy another player's sealed move from their transaction and send it from your account, or reuse their sealed handles without a proof."
        guard="act() takes no night id: it always plays the sender's own night. A sealed input's proof binds it to the account that sealed it, and bare handles must already be on the sender's access list."
        target={other}
        needs="another player's night with at least one move"
        run={(id) => tryActInOthersNight(guest, id)}
        controls={<NightInput id="other-night" label="Night to copy from" value={otherRaw} onChange={setOtherRaw} placeholder={targets?.other?.toString()} />}
      />
      <AttemptCard
        number={4}
        title="Prove a night with one value changed"
        cheat="Take a finished night's opened values and the key network's proof, change one value, and submit it to proveNight."
        guard="The key network signed the exact values. The contract checks every signature before it replays anything."
        target={finished}
        needs="a finished night"
        run={(id) => tryForgeProof(guest.address, id, index)}
        controls={
          <>
            <NightInput id="finished-night" label="Night" value={finishedRaw} onChange={setFinishedRaw} placeholder={targets?.finished?.toString()} />
            <label htmlFor="tamper-index">Value to change</label>
            <select id="tamper-index" className={styles.input} value={index} onChange={(event) => setIndex(Number(event.target.value))}>
              {Array.from({ length: OPENED_COUNT }, (_, position) => (
                <option key={position} value={position}>
                  {openedLabel(position)}
                </option>
              ))}
            </select>
          </>
        }
      />
      <AttemptCard
        number={5}
        title="Read the access list of your number"
        cheat="Not a cheat: look at who the protocol lets decrypt the number, as the key network sees it."
        guard="The access-control contract is the single source of truth for who may decrypt which handle."
        target={aclNight}
        needs="a night of your own, in progress or finished"
        run={(id) => readNumberAcl(guest, id)}
        action="Read it"
      />
    </>
  );
}

function NightInput(props: { id: string; label: string; value: string; onChange: (value: string) => void; placeholder: string | undefined }) {
  const invalid = props.value.trim() !== "" && parseNightId(props.value) === null;
  return (
    <>
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        className={styles.input}
        inputMode="numeric"
        autoComplete="off"
        value={props.value}
        placeholder={props.placeholder}
        aria-invalid={invalid}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </>
  );
}

type Run = { kind: "idle" } | { kind: "working" } | { kind: "done"; result: AttemptResult } | { kind: "failed"; message: string };

function AttemptCard(props: {
  number: number;
  title: string;
  cheat: string;
  guard: string;
  target: bigint | null;
  needs: string;
  run: (id: bigint) => Promise<AttemptResult>;
  controls?: ReactNode;
  action?: string;
}) {
  const { number, title, cheat, guard, target, needs, run, controls, action } = props;
  const [state, setState] = useState<Run>({ kind: "idle" });
  const titleId = `attempt-${number}`;

  const go = useCallback(async () => {
    if (target === null) return;
    setState({ kind: "working" });
    try {
      setState({ kind: "done", result: await run(target) });
    } catch (error) {
      setState({ kind: "failed", message: messageOf(error) });
    }
  }, [run, target]);

  return (
    <section className={`${styles.section} ${styles.card}`} aria-labelledby={titleId}>
      <p className={styles.eyebrow}>Attempt {number}</p>
      <h2 className={styles.sectionTitle} id={titleId}>
        {title}
      </h2>
      <div className={styles.claims}>
        <p className={styles.note}>
          <strong>The cheat.</strong> {cheat}
        </p>
        <p className={styles.note}>
          <strong>What stops it.</strong> {guard}
        </p>
      </div>
      <div className={styles.row}>
        {controls}
        <button type="button" className="btn btn--ghost" onClick={go} disabled={target === null || state.kind === "working"}>
          {action ?? "Try it"}
          {target !== null ? ` on night #${target}` : ""}
        </button>
        {target === null && <span className={styles.note}>Needs {needs}.</span>}
        {state.kind === "working" && (
          <span className={`${styles.status} ${styles.loading}`} role="status">
            Trying…
          </span>
        )}
      </div>
      {state.kind === "failed" && (
        <p className={styles.note} role="alert">
          <Fact ok={false}>Could not run the attempt.</Fact> {state.message}
        </p>
      )}
      {state.kind === "done" && <Result result={state.result} />}
    </section>
  );
}

const OUTCOME_LINE: Record<AttemptResult["outcome"], string> = {
  refused: "Refused",
  observed: "Read from the chain",
  breached: "Breached",
  unavailable: "Nothing to try against",
};

/** The verdict's tone: a refusal is sealed in wax, a breach is wax too, what was only read is moss. */
const OUTCOME_TONE: Record<AttemptResult["outcome"], string> = {
  refused: styles.verdictRefused ?? "",
  observed: "",
  breached: styles.verdictBad ?? "",
  unavailable: styles.verdictPending ?? "",
};

function Result({ result }: { result: AttemptResult }) {
  const good = result.outcome === "refused" || result.outcome === "observed";
  return (
    <div
      className={`${styles.verdict} ${styles.reveal} ${OUTCOME_TONE[result.outcome]}`}
      role={result.outcome === "breached" ? "alert" : "status"}
    >
      <div className={styles.verdictHead}>
        {result.outcome === "refused" && <WaxSeal className={styles.seal} />}
        <p className={styles.verdictLine}>
          <Fact ok={good}>{OUTCOME_LINE[result.outcome]}.</Fact>
        </p>
      </div>
      <p className={styles.note}>{result.summary}</p>

      {result.refusals.map((refusal, position) => (
        <div className={styles.attempt} key={position}>
          <dl className={styles.dl}>
            <dt>Tried</dt>
            <dd>{refusal.tried}</dd>
            <dt>Refused by</dt>
            <dd>{refusal.by}</dd>
            {refusal.decoded !== null && (
              <>
                <dt>Error</dt>
                <dd>
                  <Mono>{refusal.decoded}</Mono>
                </dd>
              </>
            )}
          </dl>
          <pre className={styles.raw} aria-label="The refusal exactly as it came back">
            {refusal.raw}
          </pre>
        </div>
      ))}

      {result.observations.length > 0 && (
        <dl className={styles.dl}>
          {result.observations.map((observation) => (
            <Observed key={observation.label} label={observation.label} value={observation.value} ok={observation.ok} />
          ))}
        </dl>
      )}

      {result.txs.length > 0 && (
        <ul className={styles.txList}>
          {result.txs.map((tx) => (
            <li key={tx.hash}>
              {tx.label}: <TxLink hash={tx.hash} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Observed({ label, value, ok }: { label: string; value: string; ok: boolean | undefined }) {
  const isHex = /^0x[0-9a-fA-F]{40,}$/.test(value);
  const shown = isHex && value.length === 42 ? <AddressLink address={value as Address} /> : isHex ? <Mono title={value}>{value}</Mono> : value;
  return (
    <>
      <dt>{label}</dt>
      <dd>{ok === undefined ? shown : <Fact ok={ok}>{shown}</Fact>}</dd>
    </>
  );
}
