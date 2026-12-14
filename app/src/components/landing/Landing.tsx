"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Ghost } from "../art/Ghost.tsx";
import { WaxSeal } from "../art/Props.tsx";
import { PaperNote } from "../brand/Note.tsx";
import "../../styles/landing.css";

/**
 * The landing page: the life of one number, told by one object.
 *
 * A paper note hangs in a dark room. You read its number as you scroll (you are "everyone"), it turns to
 * show the side its wearer sees, its number decodes into the handle the chain holds, the game opens and is
 * proven, and at the end the note comes at you and turns its back: now it is yours, and you can't read it.
 * That last note carries the view-transition name "your-note", so pressing Play carries it to the table.
 *
 * All copy is plain HTML and reads in order with no script. The motion (landing/motion.ts: GSAP,
 * ScrollTrigger and Lenis) loads only on this page, after hydration, and is skipped when the visitor asks
 * for less motion; then each scene shows its final state, swapped without movement.
 */

/** The number on the landing's note, as shown (1 to 64). */
const NUMBER = 43;
const HANDLE_SHORT = "0x8f3a…a70200";
const HANDLE_FULL = "0x8f3ac4d91be07a52e1c96d0f4b7a28c3e5d1f09bff0000000000aa36a70200";

export function Landing() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (el === null) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void import("./motion.ts").then(({ startLanding }) => {
      if (cancelled) return;
      void startLanding(el).then((cleanup) => {
        if (cancelled) cleanup();
        else stop = cleanup;
      });
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  return (
    <div className="landing" ref={root}>
      {/* The theatre: one pinned stage, three scenes of copy scrolling over it. */}
      <div className="l-theatre" data-l="theatre">
        <div className="l-stage" data-l="stage" data-scene="1" aria-hidden="true">
          <div className="l-glow" data-l="glow" />
          <div className="l-anchor" data-l="anchor">
            <div className="l-tilt" data-l="tilt">
              <PaperNote
                open
                className="l-note"
                front={
                  <>
                    <span className="player-note__numeral l-numeral" data-l="numeral">
                      {NUMBER}
                    </span>
                    <span className="l-cipher" data-l="cipher">
                      <span className="l-cipher__type">euint8</span>
                      <span className="l-cipher__handle" data-l="handle" data-full={HANDLE_FULL}>
                        {HANDLE_FULL}
                      </span>
                    </span>
                  </>
                }
                back={<NoteBack />}
              />
              <ul className="l-seats" data-l="seats">
                <li className="l-seat l-seat--a">
                  Seat 2 <b>can read</b>
                </li>
                <li className="l-seat l-seat--b">
                  Seat 3 <b>can read</b>
                </li>
                <li className="l-seat l-seat--c">
                  The house <b>can read</b>
                </li>
                <li className="l-seat l-seat--you">
                  You <b>refused</b>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="l-scenes">
          <section className="l-scene l-scene--hero" data-l="scene" aria-labelledby="l-title">
            <div className="l-copy">
              <p className="eyebrow l-reveal">01 · Drawn · a number from 1 to 64, by the chain</p>
              <h1 id="l-title" className="l-title">
                <span className="l-line">
                  <span>Everyone can read</span>
                </span>
                <span className="l-line">
                  <span>your number.</span>
                </span>
                <span className="l-line">
                  <em>Everyone but you.</em>
                </span>
              </h1>
              <p className="l-lede l-reveal">
                A number from 1 to 64 is stuck to your forehead. Ghosts react to it, opponents read it, and the
                chain refuses you alone. Work it out from how they act, stake on it, then name it.
              </p>
              <div className="l-actions l-reveal">
                <Link className="btn btn--gold" href="/night?mode=chain">
                  Play on Sepolia
                </Link>
                <Link className="btn btn--ghost" href="/night">
                  Practice instantly
                </Link>
              </div>
              <p className="l-fine l-reveal">No wallet and no popups: a guest key in your browser, test chips only.</p>
            </div>
            <p className="l-chainline l-reveal" aria-hidden="true">
              <span>euint8</span> <span>{HANDLE_SHORT}</span> <span>access list: every seat but yours</span>
            </p>
          </section>

          <section className="l-scene l-scene--sealed" data-l="scene" aria-labelledby="l-sealed">
            <div className="l-copy">
              <p className="eyebrow">02 · Sealed · on every list but yours</p>
              <h2 id="l-sealed" className="l-h2">
                The access list is <em>the rulebook.</em>
              </h2>
              <p className="l-body">
                Your number is encrypted on chain, and the contract decides who may decrypt it. At a duel that is
                every other seat. At the Night it is nobody until the flip, not even the deployer. You are never on
                your own number&apos;s list, and the key network checks that list before it decrypts anything.
              </p>
              <p className="l-body l-dim">
                Nobody chose your number either. The chain draws it with encrypted randomness after your stake is
                locked.
              </p>
            </div>
          </section>

          <section className="l-scene l-scene--played" data-l="scene" aria-labelledby="l-played">
            <div className="l-copy">
              <p className="eyebrow">03 · Played · every move encrypted</p>
              <h2 id="l-played" className="l-h2">
                On chain, your number is <em>a handle.</em>
              </h2>
              <p className="l-body">
                Every stay, pass and call is encrypted in your browser and sealed on chain. A stay and a pass are
                the same transaction running the same encrypted operations, so watching the chain tells nobody
                what you did.
              </p>
              <table className="l-ledger">
                <caption className="sr-only">What is encrypted, and who may read it during play</caption>
                <thead>
                  <tr>
                    <th scope="col">Value</th>
                    <th scope="col">Type</th>
                    <th scope="col">Who may read it</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Your number</th>
                    <td>euint8</td>
                    <td>everyone but you</td>
                  </tr>
                  <tr>
                    <th scope="row">Stay or pass</th>
                    <td>ebool</td>
                    <td>the contract, until the lap closes</td>
                  </tr>
                  <tr>
                    <th scope="row">Your call</th>
                    <td>euint8</td>
                    <td>the contract, until the flip</td>
                  </tr>
                  <tr>
                    <th scope="row">Your chips</th>
                    <td>euint64</td>
                    <td>you</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      <section className="l-opened" aria-labelledby="l-opened">
        <header className="l-opened__head">
          <p className="eyebrow">04 · Opened · proven on Sepolia</p>
          <h2 id="l-opened" className="l-h2">
            Then the note turns over, <em>and anyone can check.</em>
          </h2>
          <p className="l-body">
            At the end every hidden value opens with the key network&apos;s signatures. The contract replays the game
            in plain Solidity and pays only if it matches, and any browser can replay it again, no wallet needed.
          </p>
        </header>
        <div className="l-receipts">
          <article className="l-receipt" aria-labelledby="l-r1">
            <p className="l-receipt__head" id="l-r1">
              Night #3 · solo · Sepolia
            </p>
            <dl className="l-receipt__rows">
              <div>
                <dt>Wore</dt>
                <dd className="l-hand">46</dd>
              </div>
              <div>
                <dt>Called</dt>
                <dd className="l-hand">48</dd>
              </div>
              <div>
                <dt>Paid back</dt>
                <dd>38 (escrow 20, +18)</dd>
              </div>
              <div>
                <dt>Proof</dt>
                <dd>0xc6f8b8c0…dacfe</dd>
              </div>
            </dl>
            <Link className="l-receipt__link" href="/verify/3">
              Replay night #3 <span aria-hidden="true">→</span>
            </Link>
          </article>
          <article className="l-receipt" aria-labelledby="l-r2">
            <p className="l-receipt__head" id="l-r2">
              Duel #5 · a guest against the house
            </p>
            <dl className="l-receipt__rows">
              <div>
                <dt>The guest wore</dt>
                <dd className="l-hand">7</dd>
              </div>
              <div>
                <dt>The house wore</dt>
                <dd className="l-hand">36</dd>
              </div>
              <div>
                <dt>Paid back</dt>
                <dd>4 and 44 (escrow 24 each)</dd>
              </div>
              <div>
                <dt>Proof</dt>
                <dd>0x03d139f6…9c62</dd>
              </div>
            </dl>
            <Link className="l-receipt__link" href="/verify/duel/5">
              Replay duel #5 <span aria-hidden="true">→</span>
            </Link>
          </article>
          <p className="l-stamp" data-l="stamp" aria-hidden="true">
            Proven on Sepolia
          </p>
        </div>
      </section>

      <section className="l-finale" data-l="finale" aria-labelledby="l-finale">
        <div className="l-finale__stage">
          <div className="l-finale__note" data-l="finale-note" aria-hidden="true">
            <PaperNote
              open={false}
              morph
              className="l-note"
              front={
                <span className="player-note__numeral l-numeral" data-l="finale-numeral">
                  {NUMBER}
                </span>
              }
              back={<NoteBack />}
            />
          </div>
          <div className="l-finale__copy" data-l="finale-copy">
            <p className="eyebrow">Your turn</p>
            <h2 id="l-finale" className="l-h2 l-h2--finale">
              Now it&apos;s <em>on you.</em>
            </h2>
            <p className="l-body">
              Everyone at the table will read it. You&apos;ll have to work it out from how they act.
            </p>
            <div className="l-tables">
              <div className="l-table">
                <Ghost id="pip" uid="landing-pip" pose="holding" className="l-table__art" />
                <div>
                  <h3 className="l-table__name">The Night</h3>
                  <p className="l-table__what">Alone against the ghosts. Three rooms, about three minutes.</p>
                  <div className="l-table__actions">
                    <Link className="btn btn--gold" href="/night?mode=chain">
                      Play on Sepolia
                    </Link>
                    <Link className="btn btn--quiet" href="/night">
                      Practice
                    </Link>
                  </div>
                </div>
              </div>
              <div className="l-table">
                <div className="l-table__art l-table__notes" aria-hidden="true">
                  <span>7</span>
                  <span>36</span>
                </div>
                <div>
                  <h3 className="l-table__name">The Duel</h3>
                  <p className="l-table__what">Against the house, or two to four friends. Each reads every number but their own.</p>
                  <div className="l-table__actions">
                    <Link className="btn btn--gold" href="/duel">
                      Duel the house
                    </Link>
                    <Link className="btn btn--quiet" href="/duel/split">
                      Both seats, one screen
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** The side its wearer sees: blank paper, the wax with the closed eye, the handle printed small. */
function NoteBack() {
  return (
    <>
      <WaxSeal className="player-note__seal" />
      <p className="player-note__blank">Everyone can read this side but you.</p>
      <p className="player-note__serial">
        <span>euint8</span>
        <span className="player-note__handle">{HANDLE_SHORT}</span>
        <span>access list: every seat but yours</span>
      </p>
    </>
  );
}
