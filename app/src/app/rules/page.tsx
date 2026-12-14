import type { Metadata } from "next";
import Link from "next/link";
import {
  ANTE,
  CALL_EXACT,
  CALL_FEE,
  CALL_NEAR,
  CALL_NEAR_RANGE,
  COIN_COUNT,
  ESCROW,
  EXPIRY_SECONDS,
  GHOST_COUNT,
  MAX_OWED,
  NERVE,
  NUMBER_COUNT,
  ROOM_COUNT,
  STAY,
} from "@rules";
import { DUEL } from "@rules/duel";
import { ROOMS, signed } from "../../components/night/cast.ts";

export const metadata: Metadata = {
  title: "Rules",
  description: "The rules of the Night and the Duel in plain words, with every constant read from the rules engine.",
};

/** The contents rail: each game and its sections, by the ids of their headings below. */
const CONTENTS = [
  {
    id: "night",
    title: "The Night",
    sections: [
      ["night-number", "Your number"],
      ["night-ghosts", "The ghosts"],
      ["night-stay", "Stay or pass"],
      ["night-call", "The call"],
      ["night-flip", "The flip"],
      ["night-shape", "The same shape, every night"],
      ["night-reading", "Reading your own number"],
      ["night-who", "Who can read what"],
    ],
  },
  {
    id: "duel",
    title: "The Duel",
    sections: [
      ["duel-seats", "Seats and stakes"],
      ["duel-laps", "Three laps"],
      ["duel-glance", "Glance and Show"],
      ["duel-call", "The call"],
      ["duel-flip", "The escrow and the flip"],
      ["duel-clock", "The lap clock"],
      ["duel-who", "Who can read what at a Duel"],
    ],
  },
] as const;

/** Every number on this page comes from the rules engine (packages/rules), never typed in by hand. */
export default function RulesPage() {
  const rooms = Array.from({ length: ROOM_COUNT }, (_, room) => ({
    room,
    profile: ROOMS[room],
    ante: ANTE[room] ?? 0,
    stay: STAY[room] ?? 0,
    nerve: NERVE[room] ?? { A: 0, B: 0 },
  }));
  const skittish = COIN_COUNT - 1;
  const laps = Array.from({ length: DUEL.lapCount }, (_, lap) => ({ lap, ante: DUEL.ante[lap] ?? 0, stay: DUEL.stay[lap] ?? 0 }));
  const antes = laps.reduce((total, { ante }) => total + ante, 0);
  const stays = laps.reduce((total, { stay }) => total + stay, 0);

  return (
    <div className="page page--read">
      <header className="page-head">
        <p className="eyebrow">Rules · two games · every number read from the rules engine</p>
        <h1 className="page-head__title">
          The <em>rules</em>
        </h1>
        <p className="page-head__lede">
          Two games on one idea: you wear a number you cannot read. In the Night you play alone against the house&apos;s
          ghosts. In the Duel, two to four people each read every number but their own. Every number on this page is read
          from the same rules engine the game, the contract tests and the verify pages use.
        </p>
      </header>

      <div className="longread">
        <nav className="toc" aria-labelledby="toc-title">
          <p className="toc__title" id="toc-title">
            On this page
          </p>
          <ul className="toc__parts">
            {CONTENTS.map((part) => (
              <li key={part.id}>
                <a href={`#${part.id}`}>{part.title}</a>
                <ul className="toc__sections">
                  {part.sections.map(([id, title]) => (
                    <li key={id}>
                      <a href={`#${id}`}>{title}</a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>

        <div className="longread__body">
          <section className="prose" id="night" aria-labelledby="night-title">
            <header className="part-head">
              <p className="eyebrow">
                Part 1 of 2 · one player · {ROOM_COUNT} rooms · at most {ESCROW} chips
              </p>
              <h2 className="rules-part" id="night-title">
                The Night
              </h2>
            </header>
            <p>
              One player, the house&apos;s ghosts, {ROOM_COUNT} rooms. You wear a number nobody can decrypt until the night
              is over, and you work it out from how the ghosts behave.
            </p>

            <h2 id="night-number">Your number</h2>
            <p>
              When you sit down, {ESCROW} chips move from your balance to the table (that is the most a night can cost) and
              the contract draws your number, from 1 to {NUMBER_COUNT}, uniformly at random. You wear it for the whole
              night. Its ciphertext is on nobody&apos;s access list, yours included, until the night is over.
            </p>

            <h2 id="night-ghosts">The ghosts</h2>
            <p>
              Each room deals two fresh ghosts, each with its own number from 1 to {NUMBER_COUNT} that you can read, and its
              own nerve, printed on its place card. A ghost looks at the highest number it can see: yours or the other
              ghost&apos;s, never its own. If that number is above its nerve, it bolts {skittish} times in {COIN_COUNT} (a
              hidden coin decides) and leaves its ante on the table. Otherwise it holds.
            </p>

            <div className="table-wrap">
              <table className="data data--stack">
                <caption>The rooms</caption>
                <thead>
                  <tr>
                    <th scope="col">Room</th>
                    <th scope="col" className="num">
                      Ante
                    </th>
                    <th scope="col" className="num">
                      Stay
                    </th>
                    <th scope="col">Ghost A bolts above</th>
                    <th scope="col">Ghost B bolts above</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms.map(({ room, profile, ante, stay, nerve }) => (
                    <tr key={room}>
                      <th scope="row">
                        {room + 1}. {profile?.name}
                      </th>
                      <td className="num" data-label="Ante">
                          {ante}
                        </td>
                      <td className="num" data-label="Stay">
                          {stay}
                        </td>
                      <td data-label="Ghost A bolts above">
                        <strong>{nerve.A}</strong> <span className="dim">{profile?.ghosts.A.name}</span>
                      </td>
                      <td data-label="Ghost B bolts above">
                        <strong>{nerve.B}</strong> <span className="dim">{profile?.ghosts.B.name}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p>
              You see who bolted before you choose. A ghost that bolts when the other ghost&apos;s number is low tells you
              your number is high. A ghost that holds tells you a little less: either your number is low, or the coin made it
              steady.
            </p>

            <h2 id="night-stay">Stay or pass</h2>
            <p>
              In every room you seal one choice. <strong>Pass</strong> and you lose the room&apos;s ante.{" "}
              <strong>Stay</strong> and your number is put against the ghosts still seated: the highest number takes the pot.
              You learn only whether you won, tied or lost, which bounds your number without telling it.
            </p>

            <div className="table-wrap">
              <table className="data data--stack data--stack3">
                <caption>What a room pays, in chips</caption>
                <thead>
                  <tr>
                    <th scope="col">You</th>
                    <th scope="col">When</th>
                    {rooms.map(({ room, profile }) => (
                      <th key={room} scope="col" className="num">
                        {profile?.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Pass</th>
                    <td className="wide" data-label="When">
                      any table
                    </td>
                    {rooms.map(({ room, ante }) => (
                      <td key={room} className="num" data-label={ROOMS[room]?.name}>
                        {signed(-ante)}
                      </td>
                    ))}
                  </tr>
                  {[0, 1, 2].slice(0, GHOST_COUNT + 1).map((holders) => (
                    <tr key={holders}>
                      <th scope="row">Stay, won</th>
                      <td className="wide" data-label="When">
                        {holders === 0 ? "both ghosts bolted" : holders === 1 ? "one ghost held" : "both held"}, plus any carry
                      </td>
                      {rooms.map(({ room, ante, stay }) => (
                        <td key={room} className="num" data-label={ROOMS[room]?.name}>
                          {signed(GHOST_COUNT * ante + holders * stay)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th scope="row">Stay, tied</th>
                    <td className="wide" data-label="When">
                      your number equals the best one held; the carry waits
                    </td>
                    {rooms.map(({ room }) => (
                      <td key={room} className="num" data-label={ROOMS[room]?.name}>
                        {signed(0)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Stay, lost</th>
                    <td className="wide" data-label="When">
                      a ghost that held wears more
                    </td>
                    {rooms.map(({ room, ante, stay }) => (
                      <td key={room} className="num" data-label={ROOMS[room]?.name}>
                        {signed(-(ante + stay))}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              If you pass when both ghosts have bolted, nobody takes the antes: yours and both ghosts&apos; ({GHOST_COUNT + 1}{" "}
              antes) roll into the next room as a carry, and the next room you win takes it. A carry left after the last room
              is lost.
            </p>

            <h2 id="night-call">The call</h2>
            <p>
              With your last choice you also seal a call: the number you think you wear. It costs {CALL_FEE} chips. Call it
              exactly and you are paid {CALL_EXACT} ({signed(CALL_EXACT - CALL_FEE)} net). Within {CALL_NEAR_RANGE} either
              side pays {CALL_NEAR} ({signed(CALL_NEAR - CALL_FEE)} net). Anything else costs the fee (
              {signed(-CALL_FEE)}). The guesses you seal in earlier rooms score nothing; they are shown at the flip as your
              trail.
            </p>

            <h2 id="night-flip">The flip</h2>
            <p>
              After the last room your note turns over. The table pays back the escrow plus everything the rooms and the call
              added or took: between 0 and {MAX_OWED} chips. Then every hidden value opens, your number, the ghosts&apos;
              numbers and coins, your choices and calls, with the key network&apos;s signatures. The contract recomputes the
              night from them in plain Solidity, and your browser does the same with the rules engine; both must reach the
              same amount.
            </p>

            <h2 id="night-shape">The same shape, every night</h2>
            <p>
              Every night played to the end is exactly one <code>enter</code> and {ROOM_COUNT} <code>act</code>{" "}
              transactions, whatever you choose. A pass still sends a transaction, and every transaction runs the same encrypted operations, so nothing
              about your choices shows on chain. A night left idle for {Math.round(EXPIRY_SECONDS / 60)} minutes can be
              finished by anyone: every missing choice counts as a pass and a missing call scores as a miss (−{CALL_FEE}), so walking away
              never costs less than playing on.
            </p>

            <h2 id="night-reading">Reading your own number</h2>
            <p>
              The gauge on the table is exact. For each of the {NUMBER_COUNT} numbers you might wear, the rules engine counts
              the hidden coin draws that would have made the ghosts behave exactly as you saw, and keeps only the numbers
              your results allow. Numbers are drawn uniformly, so those counts are your odds. It uses only what you were
              allowed to decrypt.
            </p>

            <div className="who">
              <h2 id="night-who">Who can read what</h2>
              <div className="table-wrap">
                <table className="data data--stack">
                  <thead>
                    <tr>
                      <th scope="col">Value</th>
                      <th scope="col">During the night</th>
                      <th scope="col">After the flip</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="who__key">
                      <th scope="row">Your number</th>
                      <td data-label="During the night" data-read="none">nobody, not even you</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Ghost numbers and who bolted</th>
                      <td data-label="During the night" data-read="some">you</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Ghost coins</th>
                      <td data-label="During the night" data-read="none">nobody</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Your choices and calls</th>
                      <td data-label="During the night" data-read="none">nobody (sealed in your browser)</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Room results</th>
                      <td data-label="During the night" data-read="some">you</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Your chip balance</th>
                      <td data-label="During the night" data-read="some">you</td>
                      <td data-label="After the flip" data-read="some">you</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <p className="prose-cta">
              <Link className="btn btn--gold" href="/night">
                Play a practice night
              </Link>
            </p>
          </section>

          <section className="prose" id="duel" aria-labelledby="duel-title">
            <header className="part-head">
              <p className="eyebrow">
                Part 2 of 2 · {DUEL.minSeats} to {DUEL.maxSeats} seats · {DUEL.lapCount} laps
              </p>
              <h2 className="rules-part" id="duel-title">
                The Duel
              </h2>
            </header>
            <p>
              The same idea, between people. Each seat&apos;s number is on every other seat&apos;s access list and not on its
              own: the same ciphertext opens in your opponent&apos;s browser and is refused in yours. You read the others&apos;
              numbers, they read yours, and you work out your own from what they do.
            </p>

            <h2 id="duel-seats">Seats and stakes</h2>
            <p>
              A table has {DUEL.minSeats} to {DUEL.maxSeats} seats. With {DUEL.minSeats} seats it is a <strong>Duel</strong>,
              staked in test chips: when you sit, {DUEL.escrow} chips move into escrow. That is every ante, every stay, the
              glance and the call ante added up ({antes} + {stays} + {DUEL.glanceCost} + {DUEL.callAnte}), so it is the most a
              table can cost. With {DUEL.minSeats + 1} or {DUEL.maxSeats} seats it is a <strong>party table</strong>, played for
              points: everyone starts on {DUEL.escrow} and no chips move. Any seat that can read your number could tell you
              outside the game, so only two-seat tables carry stakes.
            </p>
            <p>
              Every number, from 1 to {DUEL.numberCount}, is drawn when the last seat is taken, after every stake is locked.
            </p>

            <h2 id="duel-laps">Three laps</h2>
            <p>
              A table is {DUEL.lapCount} laps. At the start of each lap every seat pays the ante. Then every seat seals{" "}
              <strong>Stay</strong> or <strong>Pass</strong>, all at once. A stay pays the lap&apos;s stay on top.
            </p>

            <div className="table-wrap">
              <table className="data data--stack">
                <caption>The laps, in chips</caption>
                <thead>
                  <tr>
                    <th scope="col">Lap</th>
                    <th scope="col" className="num">
                      Ante
                    </th>
                    <th scope="col" className="num">
                      Stay
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {laps.map(({ lap, ante, stay }) => (
                    <tr key={lap}>
                      <th scope="row">Lap {lap + 1}</th>
                      <td className="num" data-label="Ante">
                          {ante}
                        </td>
                      <td className="num" data-label="Stay">
                          {stay}
                        </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p>
              <strong>The pot</strong> is every ante and stay paid in the lap, any glance bought in it, and any carry. The
              highest number among the seats that stayed takes it, so a seat that stays alone takes it outright.{" "}
              <strong>Ties</strong> on the highest number split the pot, and any chip left over goes to the lowest-numbered seat. If
              nobody stays, the whole pot <strong>carries</strong> into the next lap, and after the last lap into the call pot.
            </p>
            <p>
              When a lap closes, every seat sees who stayed and who passed, and nothing more: if two or more stayed, who won
              stays sealed until the flip. A seat that stays while looking at you is telling you something: most players stay
              when the numbers they can see are low.
            </p>

            <h2 id="duel-glance">Glance and Show</h2>
            <p>
              <strong>Glance</strong> costs {DUEL.glanceCost} chips, paid into the pot of the lap that is open. It tells you,
              and only you, one thing: is your number {DUEL.glanceLine + 1} or higher? You may glance once per table.
              Everyone sees that you glanced, not the answer.
            </p>
            <p>
              <strong>Show</strong> is free: it lets one other seat read its own number. You may show once per table. Everyone
              sees that you did it, and whom you showed, but not the number.
            </p>

            <h2 id="duel-call">The call</h2>
            <p>
              With your play in the last lap you also seal a call: the number you think you wear. Calls sealed in earlier laps
              count for nothing. After the last lap every seat puts {DUEL.callAnte} into the <strong>call pot</strong>, on top
              of any carry. The call closest to its caller&apos;s own number takes it; ties split it the same way as a lap. A
              seat that did not play in the last lap has no call and cannot win it.
            </p>

            <h2 id="duel-flip">The escrow and the flip</h2>
            <p>
              After the last lap the table settles. It resolves the call pot, works out what each seat is paid back and, at a
              Duel, pays it through the chip ledger: between 0 and {DUEL.minSeats * DUEL.escrow} chips. Every chip put in
              comes back out to someone, so at a Duel the two amounts paid back always add up to{" "}
              {DUEL.minSeats * DUEL.escrow}. If either
              player&apos;s escrow never moved, the game is void and both get back exactly what they put in. Then every hidden
              value opens with the key network&apos;s signatures, and the contract and your browser both replay the table.
            </p>

            <h2 id="duel-clock">The lap clock</h2>
            <p>
              Each lap has a clock of {Math.round(DUEL.lapSeconds / 60)} minutes. When every seat has played, the lap closes at
              once. When the clock runs out, anyone may close it: a seat that has not played counts as a pass, and in the last
              lap has no call. A play mined after that counts in the next lap, so play before the clock runs out. A table that
              has not filled in {Math.round(DUEL.fillSeconds / 60)} minutes may be cancelled by anyone (its opener may cancel it
              at any time), and every escrow that moved is refunded.
            </p>

            <div className="who">
              <h2 id="duel-who">Who can read what at a Duel</h2>
              <div className="table-wrap">
                <table className="data data--stack">
                  <thead>
                    <tr>
                      <th scope="col">Value</th>
                      <th scope="col">During the table</th>
                      <th scope="col">After the flip</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="who__key">
                      <th scope="row">Your number</th>
                      <td data-label="During the table" data-read="some">every other seat; you only if someone shows it to you</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">The other seats&apos; numbers</th>
                      <td data-label="During the table" data-read="some">you, and every seat but the one wearing it</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Each Stay or Pass</th>
                      <td data-label="During the table" data-read="none">nobody until its lap closes, then every seat</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Calls</th>
                      <td data-label="During the table" data-read="none">nobody (sealed in each browser)</td>
                      <td data-label="After the flip" data-read="all">everyone</td>
                    </tr>
                    <tr>
                      <th scope="row">Your glance</th>
                      <td data-label="During the table" data-read="some">you</td>
                      <td data-label="After the flip" data-read="all">follows from your number</td>
                    </tr>
                    <tr>
                      <th scope="row">Pots and who took them</th>
                      <td data-label="During the table" data-read="none">nobody</td>
                      <td data-label="After the flip" data-read="all">recomputed by the replay</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <p className="prose-cta">
              <Link className="btn btn--gold" href="/duel/practice">
                Practice a Duel
              </Link>{" "}
              <Link className="btn btn--ghost" href="/duel/split">
                Play both seats in one window
              </Link>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
