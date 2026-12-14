import Link from "next/link";
import { ESCROW, NUMBER_COUNT, ROOM_COUNT } from "@rules";
import { Ghost } from "../components/art/Ghost.tsx";
import { Candle } from "../components/art/Props.tsx";
import { GhostNote, PlayerNote } from "../components/night/Notes.tsx";

/** One number on the visual, so the three views agree. Raw 42 is shown as 43. */
const SAMPLE = 42;
const SAMPLE_HANDLE = "0x8f3ac4d91be07a52e1c96d0f4b7a28c3e5d1f09bff0000000000aa36a70200";

export default function Home() {
  return (
    <div className="page page--home">
      <section className="hero">
        <div className="hero__copy">
          <p className="eyebrow">A late-night game of encrypted state · Sepolia</p>
          <h1 className="hero__title">
            Everyone can read your number. <em>Everyone but you.</em>
          </h1>
          <p className="hero__lede">
            You wear a number from 1 to {NUMBER_COUNT} on a note stuck to your forehead. The ghosts at the table react
            to it; you only ever see the back. Read it in who loses their nerve, stake on it, then name it.
          </p>
          <div className="hero__actions">
            <Link className="btn btn--gold btn--big" href="/night">
              Play now
            </Link>
            <Link className="btn btn--ghost btn--big" href="/night?mode=chain">
              Play on Sepolia
            </Link>
          </div>
          <p className="hero__fine">
            Practice is instant and free. Sepolia uses a guest key in your browser: no wallet, no popups, test chips
            only. A night is {ROOM_COUNT} rooms and at most {ESCROW} chips.
          </p>
        </div>

        <figure className="rule" aria-labelledby="rule-caption">
          <Candle className="rule__candle" />
          <div className="rule__views">
            <div className="rule__view">
              <div className="rule__figure">
                <Ghost id="pip" uid="home-a" pose="holding" className="rule__ghost" />
              </div>
              <div className="rule__note">
                <GhostNote value={SAMPLE} handle={SAMPLE_HANDLE} lens="player" label="Pip sees your note: it" tilt={-3} />
              </div>
              <p className="rule__who">Pip</p>
              <p className="rule__acl" data-can="true">can read it</p>
            </div>
            <div className="rule__view rule__view--you">
              <div className="rule__you">
                <PlayerNote handle={SAMPLE_HANDLE} revealed={null} simulated={false} />
              </div>
              <p className="rule__who">You</p>
              <p className="rule__acl" data-can="false">refused</p>
            </div>
            <div className="rule__view">
              <div className="rule__figure">
                <Ghost id="widow" uid="home-b" pose="holding" className="rule__ghost" />
              </div>
              <div className="rule__note">
                <GhostNote value={SAMPLE} handle={SAMPLE_HANDLE} lens="player" label="The Widow sees your note: it" tilt={3} />
              </div>
              <p className="rule__who">The Widow</p>
              <p className="rule__acl" data-can="true">can read it</p>
            </div>
          </div>
          <figcaption id="rule-caption" className="rule__caption">
            One ciphertext, one access list, and the list is the rulebook. In the Night the ghosts are the contract:
            they react to your number under encryption, and no account can decrypt it, yours included, until the night
            is over.
          </figcaption>
        </figure>
      </section>

      <section className="facts" aria-label="How it stays fair">
        <article className="fact">
          <h2>What is encrypted</h2>
          <p>
            Your number, the ghosts&apos; numbers and their coins, your stay-or-pass, your call and your chips. All of it
            is drawn and settled on chain under fully homomorphic encryption.
          </p>
        </article>
        <article className="fact">
          <h2>Who can read what</h2>
          <p>
            You may decrypt the ghosts&apos; numbers, whether each one bolted, and your room results. Nobody may decrypt
            your number or the coins until the flip: not you, not the house, not us.
          </p>
        </article>
        <article className="fact">
          <h2>How a night is verified</h2>
          <p>
            At the flip every hidden value opens with the key network&apos;s signatures. The contract and your browser
            both replay the night from them, and the payout must match to the chip.
          </p>
        </article>
      </section>

      <section className="beats" aria-labelledby="beats-title">
        <h2 id="beats-title" className="beats__title">
          A night in four beats
        </h2>
        <ol className="beats__list">
          <li>
            <span className="beats__n">1</span>
            <strong>Sit down.</strong> {ESCROW} chips go on the table and your number is drawn, sealed.
          </li>
          <li>
            <span className="beats__n">2</span>
            <strong>Watch their nerve.</strong> Two ghosts per room. Each bolts when what it sees beats its nerve.
          </li>
          <li>
            <span className="beats__n">3</span>
            <strong>Stay or pass.</strong> Stay to play your number against the ghosts still seated. Learn won, tied or
            lost.
          </li>
          <li>
            <span className="beats__n">4</span>
            <strong>Name it, flip it.</strong> Call your number in the last room. The note turns over and the whole
            night opens.
          </li>
        </ol>
        <p className="beats__more">
          <Link className="link" href="/rules">
            The full rules
          </Link>{" "}
          ·{" "}
          <Link className="link" href="/judges">
            A two-minute tour for judges
          </Link>
        </p>
      </section>

      <section className="beats" aria-labelledby="duel-title">
        <h2 id="duel-title" className="beats__title">
          The Duel: a table for two to four
        </h2>
        <p className="lede">
          Here the other players are the ghosts. Your number is on every other seat&apos;s access list and not on yours:
          the same ciphertext decrypts in your opponent&apos;s browser and is refused in yours. Three laps of STAY or PASS,
          then every seat names its own number. Two seats play for test chips, three or four for points.
        </p>
        <div className="hero__actions">
          <Link className="btn btn--gold" href="/duel">
            Open the Duel
          </Link>
          <Link className="btn btn--ghost" href="/duel/practice">
            Practice against the house
          </Link>
          <Link className="btn btn--ghost" href="/duel/split">
            Both seats, one screen
          </Link>
        </div>
      </section>
    </div>
  );
}
