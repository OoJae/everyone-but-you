"use client";

/** Pick a Duel table to verify: by number or invite link, this browser's last table, or one of the latest. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { isLocal } from "../../../lib/chain.ts";
import { missingContracts } from "../../../lib/contracts.ts";
import { parseInvite, recentTableIds, verifyDuelPath } from "../../../lib/duel/invite.ts";
import { readLastTableOf, readTableCount, readTableFacts } from "../../../lib/duel/onchain.ts";
import type { TableFacts } from "../../../lib/duel/types.ts";
import { useGuest } from "../../../lib/useGuest.ts";
import styles from "../verify.module.css";

const RECENT = 12;

export function VerifyDuelIndex() {
  const router = useRouter();
  const guest = useGuest("a");
  const configured = missingContracts(["duel"]).length === 0;
  const [raw, setRaw] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [recent, setRecent] = useState<(TableFacts | bigint)[] | null>(null);
  const [mine, setMine] = useState<bigint | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) return;
    let live = true;
    readTableCount().then(
      async (count) => {
        const ids = recentTableIds(count, RECENT);
        if (live) setRecent(ids);
        // The facts are a nicety: a table whose read fails is listed by number only.
        const facts = await Promise.all(ids.map((id) => readTableFacts(id).catch(() => id)));
        if (live) setRecent(facts);
      },
      () => live && setReadError("Sepolia did not answer, so the latest tables are not listed."),
    );
    return () => {
      live = false;
    };
  }, [configured]);

  useEffect(() => {
    if (!configured || guest === null) return;
    let live = true;
    readLastTableOf(guest.address).then(
      (id) => live && setMine(id === 0n ? null : id),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [configured, guest]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const id = parseInvite(raw);
    if (id === null) {
      setInvalid(true);
      return;
    }
    router.push(verifyDuelPath(id));
  };

  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">Verify · the Duel{isLocal ? " · local node" : " · Sepolia"} · no wallet</p>
        <h1 className="page-head__title">
          Check <em>any</em> Duel table
        </h1>
        <p className="page-head__lede">
          When a table settles, every hidden value opens with the key network&rsquo;s signatures: every seat&rsquo;s
          number, every sealed STAY or PASS, the last lap&rsquo;s calls and what each seat is owed. Pick a table and this
          page replays it lap by lap, in your browser, with no wallet.{" "}
          <Link className={styles.link} href="/verify">
            Verify a night instead
          </Link>
          .
        </p>
      </header>

      {!configured ? (
        <p className={styles.lede}>
          The Duel is not deployed on this network yet, so there is nothing to verify.{" "}
          <Link className={styles.link} href="/duel/practice">
            Practice against the house
          </Link>
          .
        </p>
      ) : (
        <div className={styles.split}>
          <section className={`${styles.section} ${styles.card}`} aria-labelledby="pick-title">
            <h2 className={styles.sectionTitle} id="pick-title">
              By number or invite link
            </h2>
            <form className={styles.row} onSubmit={submit} noValidate>
              <label htmlFor="table-id">Table</label>
              <input
                id="table-id"
                className={styles.input}
                autoComplete="off"
                value={raw}
                onChange={(event) => {
                  setRaw(event.target.value);
                  setInvalid(false);
                }}
                aria-invalid={invalid}
                aria-describedby={invalid ? "table-id-error" : undefined}
              />
              <button type="submit" className="btn btn--gold">
                Verify
              </button>
              {invalid && (
                <span id="table-id-error" role="alert">
                  Paste a table number, or an invite link ending in /duel/ and a number.
                </span>
              )}
            </form>
            {mine !== null && (
              <p className={styles.note}>
                Your last table in this browser:{" "}
                <Link className={styles.link} href={verifyDuelPath(mine)}>
                  table #{mine.toString()}
                </Link>
                .
              </p>
            )}
          </section>

          <section className={styles.section} aria-labelledby="recent-title">
            <h2 className={styles.sectionTitle} id="recent-title">
              Latest tables
            </h2>
            {readError !== null && (
              <p className={styles.note} role="alert">
                {readError}
              </p>
            )}
            {recent === null && readError === null && (
              <p className={`${styles.status} ${styles.loading}`} role="status">
                Reading the table count…
              </p>
            )}
            {recent !== null && recent.length === 0 && <p className={styles.note}>No table has been opened yet.</p>}
            {recent !== null && recent.length > 0 && (
              <ul className={styles.pickRows}>
                {recent.map((entry) => {
                  const id = typeof entry === "bigint" ? entry : entry.id;
                  return (
                    <li key={id.toString()}>
                      <Link className={styles.link} href={verifyDuelPath(id)}>
                        Table #{id.toString()}
                      </Link>
                      {typeof entry !== "bigint" &&
                        ` · ${entry.seats} seats, ${entry.staked ? "staked" : "points"}, ${entry.status}${entry.proven ? ", proven" : ""}`}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
