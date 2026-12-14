"use client";

/** Pick a night to verify: by number, this browser's last night, or one of the latest nights. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { isLocal } from "../../lib/chain.ts";
import { missingContracts } from "../../lib/contracts.ts";
import { parseNightId, recentNightIds, verifyPath } from "../../lib/night/ids.ts";
import { readLastNightOf, readNightCount } from "../../lib/night/onchain.ts";
import { useGuest } from "../../lib/useGuest.ts";
import styles from "./verify.module.css";

const RECENT = 12;

export function VerifyIndex() {
  const router = useRouter();
  const guest = useGuest("a");
  const configured = missingContracts(["night"]).length === 0;
  const [raw, setRaw] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [recent, setRecent] = useState<bigint[] | null>(null);
  const [mine, setMine] = useState<bigint | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    if (!configured) return;
    let live = true;
    readNightCount().then(
      (count) => live && setRecent(recentNightIds(count, RECENT)),
      () => live && setReadError("Sepolia did not answer, so the latest nights are not listed."),
    );
    return () => {
      live = false;
    };
  }, [configured]);

  useEffect(() => {
    if (!configured || guest === null) return;
    let live = true;
    readLastNightOf(guest.address).then(
      (id) => live && setMine(id === 0n ? null : id),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [configured, guest]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const id = parseNightId(raw);
    if (id === null) {
      setInvalid(true);
      return;
    }
    router.push(verifyPath(id));
  };

  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">Verify{isLocal ? " · local node" : " · Sepolia"} · no wallet</p>
        <h1 className="page-head__title">
          Check <em>any</em> night
        </h1>
        <p className="page-head__lede">
          When a night ends, every hidden value opens with the key network&rsquo;s signatures: the player&rsquo;s
          number, every ghost and coin, every sealed choice and call. Pick a night and this page replays it through the
          rules engine, in your browser, with no wallet.{" "}
          <Link className={styles.link} href="/verify/duel">
            Verify a Duel table instead
          </Link>
          .
        </p>
      </header>

      {!configured ? (
        <p className={styles.lede}>The Night is not deployed on this network yet, so there is nothing to verify.</p>
      ) : (
        <div className={styles.split}>
          <section className={`${styles.section} ${styles.card}`} aria-labelledby="pick-title">
            <h2 className={styles.sectionTitle} id="pick-title">
              By number
            </h2>
            <form className={styles.row} onSubmit={submit} noValidate>
              <label htmlFor="night-id">Night</label>
              <input
                id="night-id"
                className={styles.input}
                inputMode="numeric"
                autoComplete="off"
                value={raw}
                onChange={(event) => {
                  setRaw(event.target.value);
                  setInvalid(false);
                }}
                aria-invalid={invalid}
                aria-describedby={invalid ? "night-id-error" : undefined}
              />
              <button type="submit" className="btn btn--gold">
                Verify
              </button>
              {invalid && (
                <span id="night-id-error" role="alert">
                  A night number is a whole number from 1.
                </span>
              )}
            </form>
            {mine !== null && (
              <p className={styles.note}>
                Your last night in this browser:{" "}
                <Link className={styles.link} href={verifyPath(mine)}>
                  night #{mine.toString()}
                </Link>
                .
              </p>
            )}
          </section>

          <section className={styles.section} aria-labelledby="recent-title">
            <h2 className={styles.sectionTitle} id="recent-title">
              Latest nights
            </h2>
            {readError !== null && (
              <p className={styles.note} role="alert">
                {readError}
              </p>
            )}
            {recent === null && readError === null && (
              <p className={`${styles.status} ${styles.loading}`} role="status">
                Reading the night count…
              </p>
            )}
            {recent !== null && recent.length === 0 && <p className={styles.note}>No night has been played yet.</p>}
            {recent !== null && recent.length > 0 && (
              <ul className={styles.picks}>
                {recent.map((id) => (
                  <li key={id.toString()}>
                    <Link className={styles.pick} href={verifyPath(id)}>
                      Night #{id.toString()}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
