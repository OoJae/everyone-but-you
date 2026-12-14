"use client";

/**
 * /duel: the rule in three lines and the ways to sit down. Practice is always open; the live tables
 * need the Duel deployed on Sepolia (two-seat tables also need it registered with the chip ledger).
 */
import { DUEL, DUEL_BOT } from "@rules/duel";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import type { ChainDuelDriver } from "../../lib/duel/chain.ts";
import { DuelChainError, toDuelChainError } from "../../lib/duel/errors.ts";
import { houseTableState, inviteHouse, loadHouseStatus, type HouseStatus } from "../../lib/duel/house.ts";
import { duelPath, parseInvite, verifyDuelPath } from "../../lib/duel/invite.ts";
import { readTableOf } from "../../lib/duel/onchain.ts";
import type { DuelStage } from "../../lib/duel/types.ts";
import { useDuelDriver } from "../../lib/duel/useDuelDriver.ts";
import styles from "./duel.module.css";
import { DuelStageLine } from "./DuelStageLine.tsx";
import { NETWORK } from "./network.ts";

const PARTY_SEATS = [3, 4] as const;
const PRACTICE_SEATS = [2, 3, 4] as const;

export function DuelLobby() {
  const { driver, ready, problem, stakedProblem } = useDuelDriver("a");
  const chain = driver !== null && ready && problem === null ? driver : null;
  const [partySeats, setPartySeats] = useState<number>(PARTY_SEATS[0]);
  const [practiceSeats, setPracticeSeats] = useState<number>(PRACTICE_SEATS[0]);
  const [opening, setOpening] = useState<number | null>(null);
  const [stage, setStage] = useState<DuelStage | null>(null);
  const [error, setError] = useState<DuelChainError | null>(null);
  const current = useCurrentTable(chain);
  const router = useRouter();
  const [house, setHouse] = useState<HouseStatus | null>(null);
  const [houseNote, setHouseNote] = useState<string | null>(null);
  const [houseTable, setHouseTable] = useState<bigint | null>(null);

  useEffect(() => {
    let live = true;
    void loadHouseStatus().then((status) => {
      if (live) setHouse(status);
    });
    return () => {
      live = false;
    };
  }, []);

  /** Opens a two-seat staked table, asks the house to sit, and waits until it has. */
  const duelHouse = async () => {
    if (chain === null || opening !== null) return;
    setOpening(-1);
    setStage(null);
    setError(null);
    setHouseNote(null);
    let id: bigint | null = null;
    try {
      id = await chain.open(2, setStage);
      setHouseTable(id);
      setStage(null);
      setHouseNote("The house is taking the other seat: it gets chips from the faucet, sits, and the table deals. About a minute.");
      await inviteHouse(id);
      const deadline = Date.now() + 4 * 60_000;
      for (;;) {
        const state = await houseTableState(id);
        if (state?.stage === "failed") throw new Error(state.message);
        if (state !== null && state.stage !== "sitting") break;
        if (Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 3_000));
      }
      router.push(duelPath(id));
    } catch (caught) {
      if (id === null) {
        setError(caught instanceof DuelChainError ? caught : toDuelChainError(caught, "open"));
        setHouseNote(null);
      } else {
        const message = caught instanceof Error ? caught.message : String(caught);
        setHouseNote(`The house could not sit (${message}). Your table #${id.toString()} is open: send its invite to someone, or cancel it from the table.`);
      }
      setOpening(null);
    }
  };

  const open = async (seats: number) => {
    if (chain === null || opening !== null) return;
    setOpening(seats);
    setStage(null);
    setError(null);
    try {
      const id = await chain.open(seats, setStage);
      router.push(duelPath(id));
    } catch (caught) {
      setError(caught instanceof DuelChainError ? caught : toDuelChainError(caught, "open"));
      setOpening(null);
    }
  };

  const chainNote = problem ?? (driver === null || !ready ? `Checking ${NETWORK} and preparing your guest key. Practice is open either way.` : null);
  const busy = opening !== null;

  return (
    <div className={styles.lobby}>
      <header className={styles.lobbyHead}>
        <p className="eyebrow">A second table · {DUEL.minSeats} to {DUEL.maxSeats} seats · {NETWORK}</p>
        <h1>
          The <em>Duel</em>
        </h1>
        <ul className={styles.rule}>
          <li>Every seat&apos;s number, 1 to {DUEL.numberCount}, is readable by every other seat and refused to its own.</li>
          <li>
            {DUEL.lapCount} laps: everyone antes and seals STAY or PASS. The highest number among the stayers takes the lap&apos;s pot.
          </li>
          <li>After the last lap every seat names its own number. The closest call takes the rest.</li>
        </ul>
      </header>

      {current !== null && (
        <p className={styles.notice}>
          This guest is at table #{current.toString()}.{" "}
          <Link className="link" href={duelPath(current)}>
            Go back to it
          </Link>
          .
        </p>
      )}
      {chainNote !== null && <p className={styles.notice}>{chainNote}</p>}
      {busy && <DuelStageLine stage={stage} action="open" mode="chain" />}
      {error !== null && <OpenError error={error} onDismiss={() => setError(null)} />}

      {houseNote !== null && (
        <p className={styles.notice} role="status">
          {houseNote}
          {houseTable !== null && opening === null && (
            <>
              {" "}
              <Link className="link" href={duelPath(houseTable)}>
                Go to table #{houseTable.toString()}
              </Link>
              .
            </>
          )}
        </p>
      )}

      {house?.enabled === true && (
        <section className={styles.hero} aria-labelledby="duel-house-title">
          <div className={styles.heroCopy}>
            <p className="eyebrow">
              Two seats · {NETWORK} · at most {DUEL.escrow} test chips
            </p>
            <h2 id="duel-house-title">Duel the house</h2>
            <p>
              A real two-seat table on {NETWORK} against the house, staked in test chips (at most {DUEL.escrow}). The house reads
              your number the way any opponent may; the key network refuses it its own. Its rule is public: it stays when your
              number is {DUEL_BOT.stayAtOrBelow.map((line) => line + 1).join(", then ")} or lower in laps 1, 2 and 3, so every stay
              or pass it makes tells you something about yourself.
            </p>
            {stakedProblem !== null && <p className={styles.notice}>{stakedProblem}</p>}
            <div className={styles.choiceRow}>
              <button
                type="button"
                className="btn btn--gold"
                disabled={chain === null || stakedProblem !== null || busy || house.free === 0}
                onClick={() => void duelHouse()}
              >
                {opening === -1 ? "Sitting down…" : house.free === 0 ? "The house is busy" : "Duel the house"}
              </button>
            </div>
          </div>
          <HouseLines />
        </section>
      )}

      <div className={styles.choices}>
        <section className={styles.choice}>
          <p className={styles.choiceTag}>In this browser · {PRACTICE_SEATS[0]} to {PRACTICE_SEATS[PRACTICE_SEATS.length - 1]} seats · free</p>
          <h2>Practice</h2>
          <p>
            Against the house bot, in this browser: two, three or four seats. The house&apos;s rule is public, so its plays tell
            you something.
          </p>
          <div className={styles.choiceRow}>
            <div className="lens" role="group" aria-label="Seats">
              {PRACTICE_SEATS.map((seats) => (
                <button key={seats} type="button" aria-pressed={practiceSeats === seats} onClick={() => setPracticeSeats(seats)}>
                  {seats}
                </button>
              ))}
            </div>
            <Link className="btn btn--gold" href={practiceSeats === 2 ? "/duel/practice" : `/duel/practice?seats=${practiceSeats}`}>
              Practice
            </Link>
          </div>
        </section>

        <section className={styles.choice}>
          <p className={styles.choiceTag}>{NETWORK} · 2 seats · chips</p>
          <h2>Open a duel</h2>
          <p>
            Two seats, staked in test chips: at most {DUEL.escrow} each. You get an invite link to send to one person. The
            faucet tops your guest key up when it is short.
          </p>
          {stakedProblem !== null && <p className={styles.notice}>{stakedProblem}</p>}
          <div className={styles.choiceRow}>
            <button type="button" className="btn btn--gold" disabled={chain === null || stakedProblem !== null || busy} onClick={() => void open(2)}>
              {opening === 2 ? "Opening…" : "Open a duel"}
            </button>
          </div>
        </section>

        <section className={styles.choice}>
          <p className={styles.choiceTag}>
            {NETWORK} · {PARTY_SEATS[0]} or {PARTY_SEATS[PARTY_SEATS.length - 1]} seats · points
          </p>
          <h2>Open a party table</h2>
          <p>Three or four seats, played for points. No chips move. Send the invite to the others.</p>
          <div className={styles.choiceRow}>
            <div className="lens" role="group" aria-label="Seats">
              {PARTY_SEATS.map((seats) => (
                <button key={seats} type="button" aria-pressed={partySeats === seats} onClick={() => setPartySeats(seats)}>
                  {seats} seats
                </button>
              ))}
            </div>
            <button type="button" className="btn btn--gold" disabled={chain === null || busy} onClick={() => void open(partySeats)}>
              {opening !== null && opening > 2 ? "Opening…" : "Open"}
            </button>
          </div>
        </section>

        <section className={styles.choice}>
          <p className={styles.choiceTag}>{NETWORK} · two guest keys · one window</p>
          <h2>Split screen</h2>
          <p>
            Both seats of one duel in this window, with two guest keys. Watch the same ciphertext decrypt on one side and get
            refused on the other.
          </p>
          <div className={styles.choiceRow}>
            <Link className="btn btn--ghost" href="/duel/split">
              Open the split screen
            </Link>
          </div>
        </section>
      </div>

      <JoinBox />
    </div>
  );
}

/** The house's public rule, drawn: in each lap it stays when the highest number it sees is at or below its line. */
function HouseLines() {
  return (
    <figure className={styles.houseLines}>
      <figcaption className={styles.houseLinesHead}>The house stays at or below</figcaption>
      <dl className={styles.houseList}>
        {DUEL_BOT.stayAtOrBelow.map((line, lap) => (
          <div key={lap} className={styles.houseLine}>
            <dt>Lap {lap + 1}</dt>
            <dd>
              <span className={styles.houseBar} style={{ "--fill": (line + 1) / DUEL.numberCount } as CSSProperties} aria-hidden="true" />
              <span className={styles.houseFigure}>{line + 1}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className={styles.houseScale} aria-hidden="true">
        <span>1</span>
        <span>{DUEL.numberCount}</span>
      </p>
    </figure>
  );
}

/** The table this browser's guest is still at (filling, playing or settling), if any. */
function useCurrentTable(driver: ChainDuelDriver | null): bigint | null {
  const [current, setCurrent] = useState<bigint | null>(null);
  useEffect(() => {
    if (driver === null) return;
    let live = true;
    readTableOf(driver.guest.address).then(
      (id) => live && setCurrent(id === 0n ? null : id),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [driver]);
  return current;
}

function OpenError({ error, onDismiss }: { error: DuelChainError; onDismiss: () => void }) {
  return (
    <div className="panel panel--error" role="alert">
      <p className="panel__error">{error.message}</p>
      <div className="panel__row">
        {error.code === "AT_TABLE" && error.tableId !== undefined && (
          <Link className="btn btn--gold" href={duelPath(error.tableId)}>
            Go to table #{error.tableId.toString()}
          </Link>
        )}
        <button type="button" className="btn btn--ghost" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

function JoinBox() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);

  const go = (verify: boolean) => {
    const id = parseInvite(text);
    if (id === null) {
      setBad(true);
      return;
    }
    router.push(verify ? verifyDuelPath(id) : duelPath(id));
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    go(false);
  };

  return (
    <section className={`${styles.choice} ${styles.joinBox}`} aria-labelledby="join-title">
      <div>
        <h2 id="join-title">Got an invite?</h2>
        <p>Paste the link or the table number to take your seat, or to check a finished table.</p>
      </div>
      <form className={styles.join} onSubmit={submit}>
        <label className="sr-only" htmlFor="duel-invite">
          Invite link or table number
        </label>
        <input
          id="duel-invite"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setBad(false);
          }}
          placeholder="https://…/duel/12 or 12"
          aria-invalid={bad}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="btn btn--gold">
          Go to the table
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => go(true)}>
          Verify it
        </button>
      </form>
      {bad && <p role="alert">That is not a Duel invite: paste a link ending in /duel/ and a number, or the number alone.</p>}
    </section>
  );
}
