"use client";

/**
 * The stats page: reads every night of the Night contract, opens each finished one (from the proof
 * transaction the contract accepted when it was proven, otherwise from the key network, like the
 * verify page), replays it through the rules engine and sets what happened beside the solver's
 * figures. No wallet. A failing endpoint costs only the night it failed on.
 */
import { CALL_NEAR_RANGE, COIN_COUNT, ESCROW, GHOST_COUNT, MAX_OWED, NUMBER_COUNT, ROOM_COUNT, type CallOutcome } from "@rules";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isLocal } from "../../lib/chain.ts";
import { missingContracts } from "../../lib/contracts.ts";
import { verifyPath } from "../../lib/night/ids.ts";
import { computeStats, NUMBER_GROUPS, type NightRow, type NightStats, type RowStatus } from "../../lib/stats/compute.ts";
import { decimal, intervalText, NO_VALUE, percent, plural, pValueText, signed } from "../../lib/stats/format.ts";
import { loadNights, type LoadPhase } from "../../lib/stats/load.ts";
import { MIN_EXPECTED, type Rate, type UniformTest } from "../../lib/stats/math.ts";
import { pendingRecords, shortReason, withRecord, type NightRecord } from "../../lib/stats/records.ts";
import { BLIND_CALL, SOLVER_CALL, SOLVER_CALL_CHIPS, SOLVER_ROOMS, SOLVER_STRATEGIES } from "../../lib/stats/solver.ts";
import { chainSources } from "../../lib/stats/sources.ts";
import { AddressLink, Fact, TxLink } from "../verify/ui.tsx";
import verify from "../verify/verify.module.css";
import styles from "./stats.module.css";

export type Load =
  | { readonly kind: "counting" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "loading"; readonly phase: Exclude<LoadPhase, "done"> }
  | { readonly kind: "done" };

const PHASE_TEXT: Record<Exclude<LoadPhase, "done">, string> = {
  facts: "Reading each night's public facts",
  proofs: "Finding the transactions that proved nights on chain",
  values: "Fetching the opened values of finished nights",
};

/** Numbers are stored 0 to 63 and shown 1 to 64. */
const shown = (raw: number) => raw + 1;

export function Stats() {
  const configured = missingContracts(["night"]).length === 0;
  const sources = useMemo(() => (configured ? chainSources() : null), [configured]);
  const [load, setLoad] = useState<Load>({ kind: "counting" });
  const [records, setRecords] = useState<readonly NightRecord[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [version, setVersion] = useState(0);
  const signalRef = useRef<AbortSignal | null>(null);

  useEffect(() => {
    if (sources === null) return;
    const controller = new AbortController();
    signalRef.current = controller.signal;
    const live = () => !controller.signal.aborted;

    (async () => {
      let count: bigint;
      try {
        count = await sources.nightCount();
      } catch (error) {
        if (live()) setLoad({ kind: "failed", message: shortReason(error) });
        return;
      }
      if (!live()) return;
      const initial = pendingRecords(count);
      setRecords(initial);
      setLoad({ kind: "loading", phase: "facts" });
      await loadNights(
        sources,
        initial.map((record) => record.id),
        {
          signal: controller.signal,
          onRecord: (record) => {
            if (live()) setRecords((current) => withRecord(current, record));
          },
          onPhase: (phase) => {
            if (live()) setLoad(phase === "done" ? { kind: "done" } : { kind: "loading", phase });
          },
        },
      );
    })();

    return () => controller.abort();
  }, [sources, version]);

  const reload = useCallback(() => {
    setRecords([]);
    setRetrying(false);
    setLoad({ kind: "counting" });
    setVersion((current) => current + 1);
  }, []);

  const retryUnavailable = useCallback(async () => {
    const signal = signalRef.current;
    if (sources === null || signal === null) return;
    const ids = records.filter((record) => record.kind === "unavailable").map((record) => record.id);
    if (ids.length === 0) return;
    setRetrying(true);
    setRecords((current) => current.map((record) => (record.kind === "unavailable" ? { kind: "pending", id: record.id } : record)));
    await loadNights(sources, ids, {
      signal,
      onRecord: (record) => {
        if (!signal.aborted) setRecords((current) => withRecord(current, record));
      },
    });
    if (!signal.aborted) setRetrying(false);
  }, [sources, records]);

  const stats = useMemo(() => computeStats(records), [records]);

  return (
    <StatsView configured={configured} load={load} stats={stats} retrying={retrying} onReload={reload} onRetry={retryUnavailable} />
  );
}

export interface StatsViewProps {
  readonly configured: boolean;
  readonly load: Load;
  readonly stats: NightStats;
  readonly retrying: boolean;
  readonly onReload: () => void;
  readonly onRetry: () => void;
}

/** The page for a given loading state and figures. Holds no state of its own beyond the histogram's pointer. */
export function StatsView(props: StatsViewProps) {
  const { configured, load, stats, retrying, onReload, onRetry } = props;
  if (!configured) {
    return (
      <Shell>
        <p className={verify.lede}>The Night is not deployed on this network yet, so there is nothing to count.</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <Progress load={load} stats={stats} retrying={retrying} onReload={onReload} onRetry={onRetry} />
      {(load.kind === "loading" || load.kind === "done") && (
        <>
          <Summary stats={stats} />
          <Numbers stats={stats} />
          <Bolts stats={stats} />
          <Calls stats={stats} />
          <Chips stats={stats} />
          <EveryNight rows={stats.rows} />
        </>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={`page page--read ${verify.page}`}>
      <header className="page-head">
        <p className="eyebrow">Stats{isLocal ? " · local node" : " · Sepolia"} · replayed in this browser</p>
        <h1 className="page-head__title">
          Every night, <em>counted</em>
        </h1>
        <p className="page-head__lede">
          A finished night opens every hidden value. This page reads every night on the contract, replays each finished
          one through the rules engine in your browser, and sets what happened beside what the solver expects. Proven
          nights are read from the proof transaction the contract accepted; the others from the key network, as the
          verify page does. No wallet, no server.
        </p>
      </header>
      {children}
    </div>
  );
}

function Progress(props: { load: Load; stats: NightStats; retrying: boolean; onReload: () => void; onRetry: () => void }) {
  const { load, stats, retrying, onReload, onRetry } = props;
  if (load.kind === "counting") {
    return (
      <p className={`${verify.status} ${verify.loading}`} role="status">
        Reading the night count…
      </p>
    );
  }
  if (load.kind === "failed") {
    return (
      <div className={`${verify.verdict} ${verify.verdictBad}`} role="alert">
        <p className={verify.verdictLine}>Could not read the night count</p>
        <p className={verify.note}>{load.message}</p>
        <div className={verify.row}>
          <button type="button" className="btn btn--ghost" onClick={onReload}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const { counts } = stats;
  const busy = load.kind === "loading" || retrying;
  const step = load.kind === "loading" ? PHASE_TEXT[load.phase] : retrying ? "Trying the unavailable nights again" : null;
  return (
    <section className={styles.progress} aria-label="Loading">
      <p className={busy ? `${verify.status} ${verify.loading}` : verify.status} role="status">
        {counts.played === 0
          ? "No night has been played on this contract yet."
          : `${step === null ? "Done" : step}: ${counts.loaded} of ${plural(counts.played, "night")} read` +
            (counts.unavailable > 0 ? `, ${counts.unavailable} unavailable.` : ".")}
      </p>
      {counts.played > 0 && (
        <progress
          className={busy ? styles.bar : `${styles.bar} ${styles.barDone}`}
          max={counts.played * 2}
          value={counts.factsRead + counts.loaded}
          aria-label={`${counts.loaded} of ${counts.played} nights read`}
        />
      )}
      {!busy && counts.unavailable > 0 && (
        <div className={verify.row}>
          <button type="button" className="btn btn--ghost" onClick={onRetry}>
            Try the unavailable nights again
          </button>
          <span className={verify.note}>An endpoint or the key network failed for them. Every figure below leaves them out.</span>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The nights
// ---------------------------------------------------------------------------

function Summary({ stats }: { stats: NightStats }) {
  const { counts } = stats;
  const problems = counts.mismatched + counts.malformed;
  return (
    <section className={verify.section} aria-labelledby="summary-title">
      <h2 className={verify.sectionTitle} id="summary-title">
        The nights
      </h2>
      <dl className={styles.tiles}>
        <Tile label="Played" value={counts.played} note="every night entered" />
        <Tile label="Finished" value={counts.finished} note={`${counts.expired} of them by expiry`} />
        <Tile label="Proven on chain" value={counts.proven} note="signatures checked by the contract" />
        <Tile label="In progress" value={counts.inProgress} note="nothing open yet" />
        <Tile label="Replayed" value={counts.replayed} note={`${counts.matching} match what the contract opened`} />
        <Tile label="Unavailable" value={counts.unavailable} note="left out of the figures" />
      </dl>
      {counts.replayed + counts.malformed > 0 && (
        <p className={verify.note}>
          {problems === 0 ? (
            <>
              <Fact ok>Every replay matches.</Fact> The rules engine gives exactly the amount the contract opened for
              all {plural(counts.replayed, "night")} replayed{counts.proven > 0 ? ", and what it recorded for the proven ones" : ""}.
            </>
          ) : (
            <>
              <Fact ok={false}>{problemSentence(counts.mismatched, counts.malformed)}</Fact> The table at the bottom
              names them; each links to its verify page.
            </>
          )}
        </p>
      )}
      {counts.fromProof + counts.fromKeyNetwork > 0 && (
        <p className={verify.note}>
          Opened values came from {plural(counts.fromProof, "proof transaction")} and{" "}
          {plural(counts.fromKeyNetwork, "key network answer")}. Values in a proof transaction were checked by the
          contract against the key network&rsquo;s signatures when it accepted them. Values from the key network carry
          those signatures too, but this page does not check them; the contract does when someone proves the night,
          which anyone can do from its verify page.
        </p>
      )}
    </section>
  );
}

/** "1 replay disagrees with what the contract opened and 2 nights opened values the rules refuse." */
function problemSentence(mismatched: number, malformed: number): string {
  const parts: string[] = [];
  if (mismatched > 0) {
    parts.push(`${plural(mismatched, "replay")} ${mismatched === 1 ? "disagrees" : "disagree"} with what the contract opened`);
  }
  if (malformed > 0) parts.push(`${plural(malformed, "night")} opened values the rules refuse`);
  return `${parts.join(" and ")}.`;
}

function Tile({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className={styles.tile}>
      <dt>{label}</dt>
      <dd>
        <span className={styles.tileValue}>{value}</span>
        <span className={styles.tileNote}>{note}</span>
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The numbers drawn
// ---------------------------------------------------------------------------

const NUMBERS_PER_NIGHT = 1 + GHOST_COUNT * ROOM_COUNT;
const COINS_PER_NIGHT = GHOST_COUNT * ROOM_COUNT;

function Numbers({ stats }: { stats: NightStats }) {
  const { draws } = stats;
  const { tests } = draws;
  const neededNumbers = MIN_EXPECTED * NUMBER_COUNT;
  const neededGroups = MIN_EXPECTED * NUMBER_GROUPS;
  const neededCoins = MIN_EXPECTED * COIN_COUNT;
  const groupSize = NUMBER_COUNT / NUMBER_GROUPS;
  return (
    <section className={verify.section} aria-labelledby="numbers-title">
      <h2 className={verify.sectionTitle} id="numbers-title">
        The numbers drawn
      </h2>
      <p className={verify.note}>
        Every number the contract drew in the nights opened so far: each player&rsquo;s and every dealt ghost&rsquo;s,{" "}
        {tests.all.draws} in all. The contract draws each with <code>FHE.randEuint8(64)</code>, so every value from 1 to
        64 should come up about equally often
        {tests.all.draws > 0 ? `: ${decimal(tests.all.expectedPerValue, 1)} times each here.` : "."}
      </p>
      <Histogram all={draws.all} players={draws.players} ghosts={draws.ghosts} expected={tests.all.expectedPerValue} />
      <div className={verify.scroll}>
        <table className={verify.table}>
          <thead>
            <tr>
              <th scope="col">Drawn</th>
              <th scope="col" className={verify.num}>Draws</th>
              <th scope="col">Tested as</th>
              <th scope="col" className={verify.num}>Expected in each</th>
              <th scope="col" className={verify.num}>Chi-square</th>
              <th scope="col" className={verify.num}>Degrees of freedom</th>
              <th scope="col" className={verify.num}>p-value</th>
            </tr>
          </thead>
          <tbody>
            <TestRow label="All numbers, 1 to 64" test={tests.all} />
            <TestRow label="Players' numbers" test={tests.players} />
            <TestRow label="Ghosts' numbers" test={tests.ghosts} />
            <TestRow label="Coins, 0 to 3" test={tests.coins} />
          </tbody>
        </table>
      </div>
      <p className={verify.note}>
        <strong>What this can and cannot show.</strong> The chi-square statistic measures how far the counts are from
        perfectly even. The p-value is the chance that fair draws would land at least that far from even. A p-value
        below 0.01 would be a reason to look closer. A larger one means only that these draws show no sign of bias; it
        does not prove the draws are fair. The test can only be trusted once every group it counts is expected at
        least {MIN_EXPECTED} times. Below that this page shows no p-value, only how many more draws it needs. Until
        each number from 1 to 64 is expected {MIN_EXPECTED} times ({neededNumbers} numbers, about{" "}
        {Math.ceil(neededNumbers / NUMBERS_PER_NIGHT)} nights), the numbers are counted in {NUMBER_GROUPS} groups of{" "}
        {groupSize} (1 to {groupSize}, {groupSize + 1} to {2 * groupSize}, and so on), which needs only {neededGroups}{" "}
        numbers, about {Math.ceil(neededGroups / NUMBERS_PER_NIGHT)} nights. The coins need {neededCoins}, about{" "}
        {Math.ceil(neededCoins / COINS_PER_NIGHT)} nights. Even with plenty of draws the test only catches large biases:
        one number drawn 10% more often than the others would take about 200,000 draws, some 30,000 nights, before this
        test would be likely to notice. Nights still in progress are not counted: their numbers are not open.
      </p>
      <details className={verify.details}>
        <summary>Show the count of every number</summary>
        <div className={verify.scroll}>
          <table className={verify.table}>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col" className={verify.num}>Players&rsquo;</th>
                <th scope="col" className={verify.num}>Ghosts&rsquo;</th>
                <th scope="col" className={verify.num}>All</th>
              </tr>
            </thead>
            <tbody>
              {draws.all.map((count, raw) => (
                <tr key={raw}>
                  <th scope="row">{shown(raw)}</th>
                  <td className={verify.num}>{draws.players[raw]}</td>
                  <td className={verify.num}>{draws.ghosts[raw]}</td>
                  <td className={verify.num}>{count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function TestRow({ label, test }: { label: string; test: UniformTest }) {
  const chi = test.chiSquare;
  if (chi === null) {
    return (
      <tr>
        <th scope="row">{label}</th>
        <td className={verify.num}>{test.draws}</td>
        <td colSpan={5}>
          Too few draws to test yet: {plural(test.drawsNeeded, "more draw")} needed.
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <th scope="row">{label}</th>
      <td className={verify.num}>{test.draws}</td>
      <td>{test.groupSize === 1 ? `each value` : `${test.cells} groups of ${test.groupSize}`}</td>
      <td className={verify.num}>{decimal(chi.expected, 1)}</td>
      <td className={verify.num}>{decimal(chi.statistic, 1)}</td>
      <td className={verify.num}>{chi.df}</td>
      <td className={verify.num}>{pValueText(chi.pValue)}</td>
    </tr>
  );
}

const AXIS_TICKS = [1, 8, 16, 24, 32, 40, 48, 56, 64] as const;

function Histogram(props: { all: readonly number[]; players: readonly number[]; ghosts: readonly number[]; expected: number }) {
  const { all, players, ghosts, expected } = props;
  const [focus, setFocus] = useState<number | null>(null);
  const total = all.reduce((sum, count) => sum + count, 0);
  const most = Math.max(0, ...all);
  const top = Math.max(1, most, expected);
  const height = (count: number) => `${(count / top) * 100}%`;
  const focused = focus === null ? null : { count: all[focus] ?? 0, players: players[focus] ?? 0, ghosts: ghosts[focus] ?? 0 };

  return (
    <figure className={styles.figure}>
      <p className={styles.readout} aria-hidden="true">
        {total === 0
          ? "No number has been opened yet."
          : focus === null || focused === null
            ? "Point at a bar to read its count."
            : `Number ${shown(focus)}: drawn ${plural(focused.count, "time")} (${focused.players} as a player's number, ${focused.ghosts} as a ghost's).`}
      </p>
      <div className={styles.plot}>
        <div
          className={styles.bars}
          role="img"
          aria-label={
            total === 0
              ? "Histogram of drawn numbers: nothing drawn yet."
              : `Histogram of ${total} drawn numbers from 1 to 64. Each is expected ${decimal(expected, 1)} times; the most drawn came up ${most} times. The table below lists every count.`
          }
          onPointerLeave={() => setFocus(null)}
        >
          {total > 0 && (
            <>
              <div className={styles.band} style={{ height: height(expected) }} aria-hidden="true" />
              <div className={styles.expected} style={{ bottom: height(expected) }} aria-hidden="true">
                <span>expected {decimal(expected, 1)}</span>
              </div>
            </>
          )}
          {all.map((count, raw) => (
            <div
              key={raw}
              className={focus === raw ? `${styles.column} ${styles.columnActive}` : styles.column}
              onPointerEnter={() => setFocus(raw)}
              onClick={() => setFocus(raw)}
            >
              <div className={styles.mark} style={{ height: height(count) }} />
            </div>
          ))}
        </div>
      </div>
      <div className={styles.axis} aria-hidden="true">
        {AXIS_TICKS.map((tick) => (
          <span key={tick} style={{ left: `${((tick - 0.5) / NUMBER_COUNT) * 100}%` }}>
            {tick}
          </span>
        ))}
      </div>
      <figcaption className={verify.note}>
        How often each number from 1 to 64 was drawn, players&rsquo; and ghosts&rsquo; together. The dashed line is
        the count every number would have if the draws were perfectly even.
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Ghosts bolting
// ---------------------------------------------------------------------------

/** Whether `target` lies inside a rate's interval, as a yes/no cell. */
function Agrees({ rate, target }: { rate: Rate; target: number }) {
  if (rate.interval === null) return <>{NO_VALUE}</>;
  const inside = target >= rate.interval.low && target <= rate.interval.high;
  return <Fact ok={inside}>{inside ? "inside" : "outside"}</Fact>;
}

function rateCell(rate: Rate): string {
  return rate.rate === null ? NO_VALUE : `${percent(rate.rate)} (${rate.hits} of ${rate.trials})`;
}

function Bolts({ stats }: { stats: NightStats }) {
  const { rooms, bolts } = stats;
  const target = bolts.expected ?? bolts.solver;
  const mixDiffers = bolts.expected !== null && Math.abs(bolts.expected - bolts.solver) >= 0.0005;
  return (
    <section className={verify.section} aria-labelledby="bolts-title">
      <h2 className={verify.sectionTitle} id="bolts-title">
        How often a ghost bolts
      </h2>
      <p className={verify.note}>
        A ghost bolts when the highest number it can see beats its nerve and its coin is not 0. That depends only on
        what the contract drew, never on how the player plays, so this checks the draws and the bolt rule together.
        The solver puts it at <strong>{percent(bolts.solver)}</strong> of rooms.
      </p>
      <div className={verify.scroll}>
        <table className={verify.table}>
          <thead>
            <tr>
              <th scope="col">Room</th>
              <th scope="col">At least one ghost bolted</th>
              <th scope="col">95% interval</th>
              <th scope="col" className={verify.num}>Solver</th>
              <th scope="col">Solver&rsquo;s figure in the interval</th>
              <th scope="col">Ghost A bolted (rules)</th>
              <th scope="col">Ghost B bolted (rules)</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.room}>
                <th scope="row">Room {room.room + 1}</th>
                <td>{rateCell(room.anyBolted)}</td>
                <td>{intervalText(room.anyBolted.interval, (value) => percent(value))}</td>
                <td className={verify.num}>{percent(room.solverBolted)}</td>
                <td>
                  <Agrees rate={room.anyBolted} target={room.solverBolted} />
                </td>
                <td>
                  {percent(room.aBolted.rate)} ({percent(room.odds.a)})
                </td>
                <td>
                  {percent(room.bBolted.rate)} ({percent(room.odds.b)})
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">All rooms</th>
              <td>
                <strong>{rateCell(bolts.all)}</strong>
              </td>
              <td>{intervalText(bolts.all.interval, (value) => percent(value))}</td>
              <td className={verify.num}>
                {percent(bolts.solver)}
                {mixDiffers ? `; ${percent(target)} for these rooms` : ""}
              </td>
              <td>
                <Agrees rate={bolts.all} target={target} />
              </td>
              <td />
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <p className={verify.note}>
        The solver&rsquo;s figures are exact, and so are the ghost columns&rsquo; figures in brackets, which come straight
        from the rules engine. The interval is the range of true rates these rooms are consistent with (a 95% Wilson
        interval). If the solver&rsquo;s figure is inside it, the rooms agree with the rules. With few rooms the
        interval is wide, so agreement says little, and about one figure in twenty lands outside its interval by
        chance alone. Expired nights deal fewer late rooms, which bolt less often, so the all-rooms row is compared with
        the rate the rules give for the rooms actually dealt.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------

function Calls({ stats }: { stats: NightStats }) {
  const { calls } = stats;
  const rateWithInterval = (rate: Rate) =>
    rate.rate === null ? NO_VALUE : `${percent(rate.rate)} (${intervalText(rate.interval, (value) => percent(value, 0))})`;
  return (
    <section className={verify.section} aria-labelledby="calls-title">
      <h2 className={verify.sectionTitle} id="calls-title">
        The call
      </h2>
      <p className={verify.note}>
        With the last room the player names their own number. Exact wins, within {CALL_NEAR_RANGE} wins a little back,
        anything else loses the fee.
      </p>
      <div className={verify.scroll}>
        <table className={verify.table}>
          <thead>
            <tr>
              <th scope="col">Call</th>
              <th scope="col" className={verify.num}>Nights</th>
              <th scope="col">Share of calls (95% interval)</th>
              <th scope="col" className={verify.num}>Optimal believer</th>
              <th scope="col" className={verify.num}>Blind call</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Exact</th>
              <td className={verify.num}>{calls.exact}</td>
              <td>{rateWithInterval(calls.exactRate)}</td>
              <td className={verify.num}>{percent(SOLVER_CALL.exact)}</td>
              <td className={verify.num}>{percent(BLIND_CALL.exact)}</td>
            </tr>
            <tr>
              <th scope="row">Within {CALL_NEAR_RANGE}, exact included</th>
              <td className={verify.num}>{calls.exact + calls.near}</td>
              <td>{rateWithInterval(calls.withinNearRate)}</td>
              <td className={verify.num}>{percent(SOLVER_CALL.withinNear)}</td>
              <td className={verify.num}>{percent(BLIND_CALL.withinNear)}</td>
            </tr>
            <tr>
              <th scope="row">More than {CALL_NEAR_RANGE} away</th>
              <td className={verify.num}>{calls.miss}</td>
              <td>{rateWithInterval(calls.missRate)}</td>
              <td className={verify.num}>{percent(1 - SOLVER_CALL.withinNear)}</td>
              <td className={verify.num}>{percent(1 - BLIND_CALL.withinNear)}</td>
            </tr>
            <tr>
              <th scope="row">No call: expired before the last move</th>
              <td className={verify.num}>{calls.none}</td>
              <td>not counted</td>
              <td className={verify.num}>{NO_VALUE}</td>
              <td className={verify.num}>{NO_VALUE}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className={verify.note}>
        {calls.sent === 0
          ? "No call has been opened yet."
          : `Calls landed ${decimal(calls.distance.mean, 1)} away from the number on average, over ${plural(calls.sent, "call")}. ` +
            `The call added ${signed(calls.chips.mean)} chips a night, fee included, against ${signed(SOLVER_CALL_CHIPS)} for the optimal player.`}
      </p>
      <p className={verify.note}>
        The optimal believer is the solver&rsquo;s player: it reads every ghost exactly and calls the number its belief
        makes most valuable. The blind call reads nothing and names the same number every night. People on their first
        nights are expected to land between the two. Shares are over the nights that sent a call; a night that expired
        before its last move sent none and paid the fee as a miss.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Chips
// ---------------------------------------------------------------------------

function Chips({ stats }: { stats: NightStats }) {
  const { chips, rooms, calls } = stats;
  const mean = chips.net.mean;
  const ladder: { name: string; description: string; chips: number; here: boolean }[] = SOLVER_STRATEGIES.map((strategy) => ({
    ...strategy,
    here: false,
  }));
  if (mean !== null) {
    ladder.push({ name: "players on this site", description: plural(chips.net.count, "night"), chips: mean, here: true });
    ladder.sort((a, b) => b.chips - a.chips);
  }
  const optimal = SOLVER_STRATEGIES[0]?.chips ?? 0;
  return (
    <section className={verify.section} aria-labelledby="chips-title">
      <h2 className={verify.sectionTitle} id="chips-title">
        Chips a night
      </h2>
      <p className={styles.headline}>
        <span className={styles.big}>{signed(mean)}</span>
        <span>
          net chips a night for players here
          {chips.net.count > 0 ? `, over ${plural(chips.net.count, "night")}` : ""}
          {chips.net.interval !== null ? ` (95% interval ${intervalText(chips.net.interval, (value) => signed(value))})` : ""}. The
          solver&rsquo;s optimal player: {signed(optimal, 3)}.
        </span>
      </p>
      <div className={verify.scroll}>
        <table className={verify.table}>
          <thead>
            <tr>
              <th scope="col">Part of the night</th>
              <th scope="col" className={verify.num}>Stayed here</th>
              <th scope="col" className={verify.num}>Stayed, optimal</th>
              <th scope="col" className={verify.num}>Chips here</th>
              <th scope="col" className={verify.num}>Chips, optimal</th>
            </tr>
          </thead>
          <tbody>
            {rooms.map((room) => (
              <tr key={room.room}>
                <th scope="row">Room {room.room + 1}</th>
                <td className={verify.num}>{percent(room.stays.rate)}</td>
                <td className={verify.num}>{percent(SOLVER_ROOMS[room.room as 0 | 1 | 2].stays)}</td>
                <td className={verify.num}>{signed(room.chips.mean)}</td>
                <td className={verify.num}>{signed(room.solverChips, 3)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">The call</th>
              <td className={verify.num}>{NO_VALUE}</td>
              <td className={verify.num}>{NO_VALUE}</td>
              <td className={verify.num}>{signed(calls.chips.mean)}</td>
              <td className={verify.num}>{signed(SOLVER_CALL_CHIPS, 3)}</td>
            </tr>
            <tr>
              <th scope="row">The night</th>
              <td className={verify.num}>{NO_VALUE}</td>
              <td className={verify.num}>{NO_VALUE}</td>
              <td className={verify.num}>
                <strong>{signed(mean)}</strong>
              </td>
              <td className={verify.num}>
                <strong>{signed(optimal, 3)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <h3 className={verify.roomTitle}>Where that sits among the solver&rsquo;s strategies</h3>
      <div className={verify.scroll}>
        <table className={verify.table}>
          <thead>
            <tr>
              <th scope="col">Strategy</th>
              <th scope="col" className={verify.num}>Chips a night</th>
            </tr>
          </thead>
          <tbody>
            {ladder.map((entry) => (
              <tr key={entry.name} className={entry.here ? styles.here : undefined}>
                <th scope="row">
                  {entry.here ? <strong>{entry.name}</strong> : entry.name}{" "}
                  <span className={styles.small}>({entry.description})</span>
                </th>
                <td className={verify.num}>{entry.here ? <strong>{signed(entry.chips)}</strong> : signed(entry.chips, 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={verify.note}>
        {chips.netPlayedOut.count > 0 && chips.netPlayedOut.count !== chips.net.count
          ? `Nights played to the end only: ${signed(chips.netPlayedOut.mean)} a night over ${plural(chips.netPlayedOut.count, "night")}. `
          : ""}
        {chips.net.count > 0
          ? `Together the players ${chips.total >= 0 ? "won" : "lost"} ${Math.abs(chips.total)} chips by the rules, and ${chips.paid} chips were credited back to them.` +
            (chips.unfunded > 0 ? ` ${plural(chips.unfunded, "night")} never moved its escrow, so paid nothing.` : "")
          : "No night has been opened yet."}
      </p>
      <p className={verify.note}>
        Net chips are what a night returns minus the {ESCROW} escrowed, as the rules engine replays it, so one night
        lands anywhere from -{ESCROW} to +{MAX_OWED - ESCROW}. With swings that large, the average of a few dozen
        nights is uncertain by a few chips: read the interval, not only the average. The solver&rsquo;s figures are exact
        expectations over every possible night. Players here are people, so their average shows how they play; the
        house&rsquo;s edge itself comes from the call fee.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Every night
// ---------------------------------------------------------------------------

const STATUS_TEXT: Record<RowStatus, string> = {
  loading: "loading…",
  opening: "opening…",
  "in progress": "in progress",
  finished: "finished",
  expired: "expired",
  unavailable: "unavailable",
  malformed: "values refused",
};

function callText(call: CallOutcome | null): string {
  if (call === null) return NO_VALUE;
  if (call.call === null) return "none (a miss)";
  const result = call.result === "exact" ? "exact" : call.result === "near" ? `within ${CALL_NEAR_RANGE}` : "miss";
  return `${shown(call.call)}, ${result}`;
}

function EveryNight({ rows }: { rows: readonly NightRow[] }) {
  return (
    <section className={verify.section} aria-labelledby="every-title">
      <h2 className={verify.sectionTitle} id="every-title">
        Every night
      </h2>
      {rows.length === 0 ? (
        <p className={verify.note}>No night has been played yet.</p>
      ) : (
        <>
          <p className={verify.note}>
            Newest first. Each links to its verify page, which replays it room by room. Numbers are shown 1 to 64; the
            ghost and choice columns read room 1 · room 2 · room 3.
          </p>
          <div className={verify.scroll}>
            <table className={verify.table}>
              <thead>
                <tr>
                  <th scope="col">Night</th>
                  <th scope="col">Status</th>
                  <th scope="col">Player</th>
                  <th scope="col" className={verify.num}>Number</th>
                  <th scope="col">Ghosts bolted</th>
                  <th scope="col">Choices</th>
                  <th scope="col">Call</th>
                  <th scope="col" className={verify.num}>Net</th>
                  <th scope="col">Values from</th>
                  <th scope="col">Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <NightLine key={row.id.toString()} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function NightLine({ row }: { row: NightRow }) {
  return (
    <tr>
      <th scope="row">
        <Link className={verify.link} href={verifyPath(row.id)}>
          #{row.id.toString()}
        </Link>
      </th>
      <td>
        {STATUS_TEXT[row.status]}
        {row.proven === true ? " · proven" : ""}
      </td>
      <td>{row.player === null ? NO_VALUE : <AddressLink address={row.player} />}</td>
      <td className={verify.num}>{row.number === null ? NO_VALUE : shown(row.number)}</td>
      <td>{row.bolts === null ? NO_VALUE : row.bolts.map((count) => (count === null ? NO_VALUE : String(count))).join(" · ")}</td>
      <td>{row.choices === null ? NO_VALUE : row.choices.map((choice) => choice ?? NO_VALUE).join(" · ")}</td>
      <td>{callText(row.call)}</td>
      <td className={verify.num}>{row.net === null ? NO_VALUE : signed(row.net, 0)}</td>
      <td>
        {row.source === null ? (
          NO_VALUE
        ) : row.source === "proof" && row.proofTx !== null ? (
          <TxLink hash={row.proofTx} label="proof tx" />
        ) : (
          "key network"
        )}
      </td>
      <td className={styles.small}>
        {row.matches === false ? <Fact ok={false}>{row.note}</Fact> : (row.note ?? "")}
      </td>
    </tr>
  );
}
