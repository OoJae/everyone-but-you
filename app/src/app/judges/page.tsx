import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ESCROW, ROOM_COUNT } from "@rules";
import { chain, isLocal } from "../../lib/chain.ts";
import { contracts, tokens } from "../../lib/contracts.ts";
import { env } from "../../lib/env.ts";
import { repoUrl } from "../../components/site/SiteFooter.tsx";

export const metadata: Metadata = {
  title: "For judges",
  description: "Where to see each judging criterion in the app and in the repository, the contract addresses, and a two-minute tour.",
};

interface Criterion {
  readonly name: string;
  readonly claim: string;
  readonly app: readonly { readonly label: string; readonly href: string; readonly note?: string }[];
  readonly repo: readonly { readonly path: string; readonly note?: string }[];
}

const CRITERIA: readonly Criterion[] = [
  {
    name: "Gameplay and UX",
    claim:
      "Understood in ten seconds: a number on your forehead. The skill is reading it from the ghosts, and the gauge makes the hidden state legible after every observation.",
    app: [
      { label: "Practice night", href: "/night", note: "instant, same engine as the chain" },
      { label: "First-night guide", href: "/night", note: "four coach marks, skippable, ? reopens them" },
      { label: "Rules in plain words", href: "/rules" },
      { label: "The Duel", href: "/duel", note: "2 to 4 seats; duel the house on Sepolia alone, or practice against its bot offline" },
    ],
    repo: [
      { path: "app/src/components/night/", note: "table, gauge, reads, flip, receipt" },
      { path: "app/src/lib/night/useNight.ts", note: "the night as a state machine; belief, odds, call values" },
      { path: "app/src/lib/night/practice.ts", note: "practice driver on the rules engine" },
      { path: "app/src/components/duel/", note: "the Duel's seat view, lap log and receipt" },
    ],
  },
  {
    name: "Confidentiality design",
    claim:
      "The game breaks if the state is public: your number is on nobody's access list until the flip, while you may decrypt the ghosts' numbers and bolt flags. The access list is the rulebook.",
    app: [
      { label: "“Chain sees” toggle", href: "/night", note: "press C at the table: every value becomes its ciphertext handle" },
      { label: "Look in the mirror", href: "/night", note: "the refusal, in one gesture" },
      { label: "Who can read what", href: "/rules" },
      { label: "Duel split screen", href: "/duel/split", note: "one ciphertext: decrypted for seat b, refused to seat a" },
      { label: "Ask for it", href: "/duel", note: "your own card at a live Duel table: the key network really refuses it" },
    ],
    repo: [
      { path: "contracts/contracts/Night.sol", note: "every FHE.allow, and what never gets one" },
      { path: "docs/CONFIDENTIALITY.md" },
      { path: "docs/THREAT-MODEL.md" },
      { path: "contracts/contracts/Duel.sol", note: "each number granted to every seat but its own" },
      { path: "docs/DUEL.md" },
    ],
  },
  {
    name: "Fairness",
    claim:
      "Every value is drawn on chain after the stake is locked and before the choice that depends on it. Every night opens completely and is replayed twice: by the contract in plain Solidity and by your browser.",
    app: [
      { label: "The receipt after the flip", href: "/night", note: "recomputed in your browser, compared with what was settled" },
      { label: "Verify a night", href: "/verify", note: "any night, from the chain alone; the receipt links to /verify/<id>" },
      { label: "Try to break it", href: "/break-it" },
      { label: "Verify a Duel table", href: "/verify/duel", note: "lap-by-lap replay and an access-list check per seat" },
      { label: "Stats from every night", href: "/stats", note: "every finished night replayed in the browser: drawn numbers with a chi-square test, bolt rate and calls against the solver" },
    ],
    repo: [
      { path: "docs/ARCHITECTURE.md", note: "order of draws, canonical opened values" },
      { path: "contracts/contracts/NightRules.sol", note: "the same rules on plain values, used by proveNight" },
      { path: "packages/rules/src/index.ts", note: "the rules engine, with its tests" },
      { path: "contracts/contracts/DuelRules.sol", note: "the Duel's rules on plain values, used by proveDuel" },
      { path: "packages/rules/src/duel.ts", note: "the Duel's rules engine" },
    ],
  },
  {
    name: "End to end on Sepolia",
    claim:
      "A guest key in the browser plays a real night: four transactions, private decryption of what the player may see, public decryption with the key network's proof at the end. Chips are ERC-7984 cUSDT in an encrypted ledger.",
    app: [
      { label: "Play on Sepolia", href: "/night?mode=chain", note: "no wallet, gas sponsored, chips from the faucet" },
      { label: "Open a duel", href: "/duel", note: "an invite link for a second browser, or both seats in the split screen" },
    ],
    repo: [
      { path: "app/src/lib/night/chain.ts", note: "the chain driver" },
      { path: "app/src/lib/duel/chain.ts", note: "the Duel's chain driver, one guest key per seat" },
      { path: "contracts/contracts/ChipLedger.sol", note: "encrypted balances backed by cUSDT" },
      { path: "contracts/deploy/" },
    ],
  },
  {
    name: "Demo quality",
    claim: "A judge can play and verify a night alone in about two minutes, and practice needs nothing at all.",
    app: [
      { label: "Home", href: "/" },
      { label: "Practice night", href: "/night" },
      { label: "Duel split screen", href: "/duel/split", note: "both seats of a duel, alone" },
    ],
    repo: [{ path: "README.md" }],
  },
  {
    name: "Code quality",
    claim:
      "The rules exist three times on purpose (encrypted, plain Solidity, TypeScript) and the tests compare them. Typed end to end, documented at the top of every file.",
    app: [{ label: "Rules, read from the engine", href: "/rules", note: "no number on that page is typed by hand" }],
    repo: [
      { path: "contracts/test/", note: "npx hardhat test" },
      { path: "packages/rules/test/" },
      { path: "app/src/components/night/night.test.ts", note: "the table agrees with the engine over hundreds of nights; npm test in app/" },
      { path: "app/src/lib/duel/", note: "the Duel's lap facts, opened values and replay, each with tests" },
      { path: "docs/" },
    ],
  },
];

/** The ways in, first on the page: each row is labelled with the address it opens. */
const START = [
  { href: "/verify/3", label: "A finished night, proven on chain", note: "Night #3, replayed from the chain" },
  { href: "/verify/duel/2", label: "A finished duel, proven on chain", note: "Duel table #2, replayed lap by lap" },
  { href: "/duel", label: "Duel the house", note: "a staked duel on Sepolia, alone: a server key takes the other seat" },
  { href: "/duel/split", label: "Play both seats of a duel", note: "two guest keys in one window, on Sepolia" },
] as const;

export default function JudgesPage() {
  const repo = repoUrl();
  const explorer = isLocal ? undefined : chain.blockExplorers?.default.url;
  const deployments = [
    { name: "Night", entry: contracts.night, role: "the game: encrypted number, rooms, settlement, proof" },
    { name: "Duel", entry: contracts.duel, role: "the second table: 2 to 4 seats, each number readable by every other seat" },
    { name: "ChipLedger", entry: contracts.chipLedger, role: "encrypted chip balances backed by cUSDT" },
    { name: "Faucet", entry: contracts.faucet, role: "test chips in one transaction" },
  ];

  return (
    <div className="page page--read page--judges">
      <div className="judges-top">
        <header className="page-head">
          <p className="eyebrow">For judges · {chain.name} · no wallet</p>
          <h1 className="page-head__title">
            Everyone <em>but you</em>, in two minutes
          </h1>
          <p className="page-head__lede">
            A solo game on encrypted state. You wear a number that no account can decrypt until the night is over, while
            you privately decrypt the ghosts&apos; numbers and read your own off their behavior. {ROOM_COUNT} rooms, at
            most {ESCROW} test chips, one <code>enter</code> and {ROOM_COUNT} <code>act</code> transactions.
          </p>
        </header>

        <nav className="judges-start" aria-labelledby="start-title">
          <p className="judges-start__title" id="start-title">
            Start here
          </p>
          <ul className="judges-start__links">
            {env.videoUrl !== undefined && (
              <li>
                <span className="judges-start__label">Video · 3 min</span>
                <a className="judges-start__link judges-start__link--video" href={env.videoUrl} target="_blank" rel="noreferrer">
                  Watch the 3-minute video
                </a>
                <span className="judges-start__arrow" aria-hidden="true">
                  ↗
                </span>
              </li>
            )}
            {START.map((item) => (
              <li key={item.href}>
                <span className="judges-start__label">{item.href}</span>
                <Link className="judges-start__link" href={item.href}>
                  {item.label}
                </Link>
                <span className="judges-start__note">{item.note}</span>
                <span className="judges-start__arrow" aria-hidden="true">
                  →
                </span>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <section className="judges-section steps" aria-labelledby="steps-title">
        <h2 className="section-title" id="steps-title">Play and verify a night alone</h2>
        <ol className="steps__list">
          <li>
            <span className="steps__n">1</span>
            <div>
              <strong>
                Open <Link className="link" href="/night?mode=chain">Play on Sepolia</Link>.
              </strong>{" "}
              A guest key is made in your browser and topped up with test ETH and chips. No wallet, no popups.
            </div>
          </li>
          <li>
            <span className="steps__n">2</span>
            <div>
              <strong>Play the {ROOM_COUNT} rooms.</strong> Watch who bolts, stay or pass, and name your number in the
              last room. Each move is one transaction of 10 to 30 seconds. Press <kbd>C</kbd> at any time to see the table
              as the chain sees it.
            </div>
          </li>
          <li>
            <span className="steps__n">3</span>
            <div>
              <strong>Flip and verify.</strong> Your note turns over and the receipt recomputes the night in your
              browser. Follow &ldquo;Verify on chain&rdquo; to <code>/verify/&lt;id&gt;</code> to replay it from the opened
              values and the key network&apos;s proof.
            </div>
          </li>
        </ol>
        <p className="steps__alt">
          No Sepolia at hand? <Link className="link" href="/night">Practice</Link> is the same game on the same rules
          engine, instantly.
        </p>
      </section>

      <section className="judges-section" aria-labelledby="duel-title">
        <h2 className="section-title" id="duel-title">Play and verify a duel alone</h2>
        <p>
          Open <Link className="link" href="/duel/split">the split screen</Link>: two guest keys in one window take both
          seats of a two-seat duel. The strip between them follows one ciphertext, seat a&apos;s number: the key network
          decrypts it for seat b and refuses it to seat a. Play three laps of STAY or PASS on each side, and name each
          number in the last lap. The table settles by itself, and the receipt links to{" "}
          <code>/verify/duel/&lt;id&gt;</code>, which replays it lap by lap and checks every number&apos;s access list.
          Without Sepolia, <Link className="link" href="/duel/practice">practice</Link> plays the same table against the
          house bot.
        </p>
        <p>
          Or press <strong>Duel the house</strong> on <Link className="link" href="/duel">/duel</Link>: you open a staked
          two-seat table and a server key takes the other seat, playing the solver&apos;s published bot. The contract
          treats it as any opponent: the house reads your number, the key network refuses it its own, and it settles and
          proves the table when the laps are done. <Link className="link" href="/verify/duel/5">Table #5</Link> was
          played that way on this site.
        </p>
      </section>

      <section className="judges-section" aria-labelledby="contracts-title">
        <h2 className="section-title" id="contracts-title">Contracts</h2>
        <div className="table-wrap">
          <table className="data data--contracts data--stack">
            <thead>
              <tr>
                <th scope="col">Contract</th>
                <th scope="col">Address on {chain.name}</th>
                <th scope="col">Role</th>
              </tr>
            </thead>
            <tbody>
              {deployments.map(({ name, entry, role }) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td className="wide" data-label={`Address on ${chain.name}`}>
                    <Address address={entry.address} explorer={explorer} envVar={entry.envVar} />
                  </td>
                  <td className="wide" data-label="Role">
                    {role}
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row">cUSDT</th>
                <td className="wide" data-label={`Address on ${chain.name}`}>
                  <Address address={tokens.cusdt} explorer={explorer} envVar="NEXT_PUBLIC_CUSDT_ADDRESS" />
                </td>
                <td className="wide" data-label="Role">
                  the confidential USDT mock (ERC-7984) the chips are backed by
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="judges-section" aria-labelledby="criteria-title">
        <h2 className="section-title" id="criteria-title">The six criteria, and where to look</h2>
        <div className="criteria">
          {CRITERIA.map((criterion) => (
            <article key={criterion.name} className="criterion">
              <div className="criterion__claim">
                <h3>{criterion.name}</h3>
                <p>{criterion.claim}</p>
              </div>
              <div className="criterion__cols">
                <div>
                  <p className="criterion__label">In the app</p>
                  <ul>
                    {criterion.app.map((item) => (
                      <li key={item.label}>
                        <Link className="link" href={item.href}>
                          {item.label}
                        </Link>
                        {item.note !== undefined && <span className="dim"> · {item.note}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="criterion__label">In the repository</p>
                  <ul>
                    {criterion.repo.map((item) => (
                      <li key={item.path}>
                        <RepoPath repo={repo} path={item.path} />
                        {item.note !== undefined && <span className="dim"> · {item.note}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function Address({ address, explorer, envVar }: { address: string | undefined; explorer: string | undefined; envVar: string }): ReactNode {
  if (address === undefined) {
    return (
      <span className="dim">
        not deployed yet <code className="tiny">{envVar}</code>
      </span>
    );
  }
  return explorer === undefined ? (
    <code className="addr">{address}</code>
  ) : (
    <a className="link addr" href={`${explorer}/address/${address}`} target="_blank" rel="noreferrer">
      <code>{address}</code>
    </a>
  );
}

function RepoPath({ repo, path }: { repo: string | null; path: string }) {
  if (repo === null) return <code>{path}</code>;
  const kind = path.endsWith("/") ? "tree" : "blob";
  return (
    <a className="link" href={`${repo}/${kind}/main/${path.replace(/\/$/, "")}`} target="_blank" rel="noreferrer">
      <code>{path}</code>
    </a>
  );
}
