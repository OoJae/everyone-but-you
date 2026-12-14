# Everyone But You

**Wear a number everyone can read except you, encrypted onchain. Work it out from how the ghosts react, then name it
before it flips.**

An onchain game on FHEVM, live on Sepolia. Your number's access list is everyone but you: the contract computes with it,
the ghosts at the table react to it, and no account (yours included) can decrypt it until the night is over. Then every
hidden value opens with the key network's signatures, the contract replays the night in plain Solidity, and your
browser replays it again.

Two ways to play:

- **The Night** (solo, about 3 minutes): you against the house's ghosts. Nobody at all can read your number until the
  night is over; you work it out from which ghosts lose their nerve when they look at you.
- **The Duel** (two people, one person against the house seat, or one judge playing both seats in one window): each
  of you reads the other's number and never your own. The same ciphertext decrypts in your opponent's browser and is refused in yours.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

| | |
|---|---|
| **Play** (no wallet, about 3 minutes) | https://web-production-c6efb122.up.railway.app/night?mode=chain |
| **Verify a finished night** (no wallet) | https://web-production-c6efb122.up.railway.app/verify/2 |
| **For judges** | https://web-production-c6efb122.up.railway.app/judges |
| **Try to break it** | https://web-production-c6efb122.up.railway.app/break-it |
| **Practice** (offline rules engine, instant) | https://web-production-c6efb122.up.railway.app/night |
| **Duel the house** (no wallet, about 4 minutes, staked on chain) | https://web-production-c6efb122.up.railway.app/duel |
| **Duel, both seats in one window** (no wallet, about 4.5 minutes) | https://web-production-c6efb122.up.railway.app/duel/split |
| **Duel against the house bot** (offline, instant) | https://web-production-c6efb122.up.railway.app/duel/practice |
| **Verify a finished duel** (no wallet) | https://web-production-c6efb122.up.railway.app/verify/duel/2 |
| **Stats from every night** (replayed in your browser) | https://web-production-c6efb122.up.railway.app/stats |

## Deployed on Sepolia

Source verified on Blockscout.

| Contract | Address |
|---|---|
| `Night` (the solo game) | [`0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A`](https://eth-sepolia.blockscout.com/address/0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A#code) |
| `ChipLedger` (encrypted chip balances, ERC-7984 backed) | [`0x2b9100Bb25b15802Fe904Bf539B4f69Bd8378a95`](https://eth-sepolia.blockscout.com/address/0x2b9100Bb25b15802Fe904Bf539B4f69Bd8378a95#code) |
| `Faucet` (test chips in one transaction) | [`0x86dA7F2cfFcd90B06140D65836E1a79f3cEcBDeC`](https://eth-sepolia.blockscout.com/address/0x86dA7F2cfFcd90B06140D65836E1a79f3cEcBDeC#code) |
| `Duel` (2 to 4 seats; each reads every number but its own) | [`0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB`](https://eth-sepolia.blockscout.com/address/0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB#code) |
| `Smoke` (the core rule on its own) | [`0x052e161c6a48660e07c5A2a508c116D789660419`](https://eth-sepolia.blockscout.com/address/0x052e161c6a48660e07c5A2a508c116D789660419#code) |
| cUSDT mock (official ERC-7984 wrapper) | [`0x4E7B06D78965594eB5EF5414c357ca21E1554491`](https://eth-sepolia.blockscout.com/address/0x4E7B06D78965594eB5EF5414c357ca21E1554491) |
| USDT mock (official, underlying) | [`0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`](https://eth-sepolia.blockscout.com/address/0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0) |

Nights already played and proven on Sepolia, each with every transaction linked from its verify page:

| Night | Played by | Result | Replay |
|---|---|---|---|
| [#1](https://web-production-c6efb122.up.railway.app/verify/1) | `contracts/scripts/play-night.ts` | wore 20, paid back 13 (escrow 20) | matches, proven |
| [#2](https://web-production-c6efb122.up.railway.app/verify/2) | a guest in a browser | wore 46, paid back 42 (escrow 20) | matches, proven |
| [#3](https://web-production-c6efb122.up.railway.app/verify/3) | a fresh guest on the hosted site | wore 46, paid back 38 (escrow 20) | matches, proven |

Duels played and proven on Sepolia:

| Table | Played by | Result | Replay |
|---|---|---|---|
| [#1](https://web-production-c6efb122.up.railway.app/verify/duel/1) | `contracts/scripts/play-duel.ts` | wore 53 and 51, paid back 32 and 16 (escrow 24 each) | matches, proven [`0xd3125977…a42f`](https://eth-sepolia.blockscout.com/tx/0xd31259771cea45716bcab2cde7634952e1d641268c7980167ff024eab5fda42f) |
| [#2](https://web-production-c6efb122.up.railway.app/verify/duel/2) | both seats in one browser (`/duel/split`) | wore 34 and 2, paid back 28 and 20 (escrow 24 each) | matches, proven [`0xaeb4f888…21f5`](https://eth-sepolia.blockscout.com/tx/0xaeb4f888458a1b91c3ce559fbb2e4adcca67d989f849d6b8816f8ddb708b21f5) |
| [#3](https://web-production-c6efb122.up.railway.app/verify/duel/3) | a guest against the house seat (`app/scripts/house-check.ts`) | wore 60 and 1, paid back 34 and 14 (escrow 24 each) | matches, proven [`0x95f1eb58…e5ac`](https://eth-sepolia.blockscout.com/tx/0x95f1eb58a84ee7f3afdda59e2fa09c623b457876cc4bc75e03b98849f163e5ac) |
| [#4](https://web-production-c6efb122.up.railway.app/verify/duel/4) | a guest in a browser, **Duel the house** on `/duel` | wore 42 and 7, paid back 36 and 12 (escrow 24 each) | matches, proven [`0x3f04dbb8…b1d7`](https://eth-sepolia.blockscout.com/tx/0x3f04dbb899ebcb8e04c598c21cfd52f2833aa716b117f43a92d2f5467dfeb1d7) |
| [#5](https://web-production-c6efb122.up.railway.app/verify/duel/5) | a fresh guest on the hosted site against the house seat | wore 7 and 36, paid back 4 and 44 (escrow 24 each) | matches, proven [`0x03d139f6…9c62`](https://eth-sepolia.blockscout.com/tx/0x03d139f6ba78ebd0281195a36ac204a341afdd22a04451755e52998bbe8a9c62) |

## Play and verify one night

1. Open **Play**. The page makes a guest key in your browser; a sponsor sends it a little Sepolia ETH and the faucet
   gives it test chips (confidential USDT). No wallet, no popups.
2. **Take your seat.** The contract escrows 20 chips and draws your number, 1 to 64. Nobody may decrypt it.
3. In each of three rooms two ghosts sit down. You can read their numbers. Each ghost looks at the highest number it can
   see (yours, or the other ghost's, never its own); if that is at or above its nerve it bolts, unless its hidden coin
   makes it steady (1 chance in 4). You see who bolted, and the table tells you what that says about you.
4. **Stay** (put more in; the highest number standing takes the pot) or **Pass**. Your choice and your guess are
   encrypted in your browser and sealed on chain. You learn won, tied or lost, which bounds your number.
5. In the last room your guess is your **call**: exact pays 12, within 4 pays 4, against a fee of 6.
6. **Flip.** All 21 hidden values open with the key network's proof. The browser replays the night with the rules
   engine and compares it with what the contract paid; `proveNight` has the contract do the same check on chain.
7. Follow **Verify night #n from the chain** to see the same replay from public data only: who was on your number's
   access list (nobody), every transaction, every room.

Rules in full: [docs/RULES.md](docs/RULES.md), or `/rules` on the site.

## Play and verify one duel, alone

1. Open **Duel, both seats in one window** and press **Deal a duel**. Two guest keys live in this browser: guest a opens a
   two-seat table and escrows 24 chips, guest b sits and escrows 24, and that transaction draws both numbers.
2. The strip between the two panes shows seat 1's number as one handle on chain: **refused** on seat 1's side, decrypted
   on seat 2's. Each pane asks the key network only for what its own key may read.
3. Three laps. Every seat pays the ante (1, 1, 5) and seals **Stay** (pay 2, 2, 8 more) or **Pass**. Choices are
   readable by the contract alone until the lap closes, then every seat sees them. A lone stayer takes the pot; when
   two stay, the higher number takes it, sealed until the flip. Reading the other seat's stays while they look at your
   number is the whole game.
4. **Glance** (4 chips, once): one encrypted bit, only for you, says whether your number is 33 or higher. **Show** (once):
   hand the other seat its own number; everyone sees that you did, not the number.
5. With the last lap each seat names its number; the closest call takes the call pot. Then `settle` pays both seats and
   opens every hidden value, the browser replays the table, and **Verify on chain** proves it with `proveDuel`.

The full rules, the settlement formulas and the encrypted flow: [docs/DUEL.md](docs/DUEL.md). Three- and four-seat
party tables play for points: open one from `/duel` and send the invite link.

Alone, press **Duel the house** on `/duel` instead: a server key takes the other seat and plays the solver's
published bot. The contract treats it as any opponent: it reads your number, the key network refuses it its own,
and `/verify/duel/<id>` shows both. See [docs/DUEL.md](docs/DUEL.md#the-house-seat).

## Why it only works with encrypted state

| On a public chain | What happens to the game |
|---|---|
| Your number sits in contract storage | You read it. Nothing is left to work out. |
| The ghosts' coins sit in storage | You know in advance which ghost will bolt. |
| Your STAY or PASS is a plain argument | Everyone watching learns your read. |
| Your call is a plain argument | Everyone sees whether you knew your number. |

Commit-reveal cannot build it: a commitment needs someone who knows the value, and here nobody may, including you and
the operator. The ghosts compare your number with their nerve inside the contract, on ciphertexts, and only a one-bit
outcome is shown to you. Details: [docs/CONFIDENTIALITY.md](docs/CONFIDENTIALITY.md).

| Value | Who may decrypt it during play | Opened at the flip |
|---|---|---|
| Your number (`euint8`) | **Nobody**, not you, not the deployer | Yes |
| Ghost numbers (`euint8`) | You | Yes |
| Bolt flags (`ebool`) | You | Recomputed |
| Ghost coins (`euint8`) | Nobody | Yes |
| Your STAY or PASS (`ebool`) and call (`euint8`) | The contract only | Yes |
| Room result (`euint8`) | You | Recomputed |
| Chips owed (`euint8`), funded (`ebool`) | The contract only | Yes |
| Your chip balance (`euint64`) | You | Never |

## Fairness

- **Randomness:** every number, ghost and coin is `FHE.randEuint8` with a power-of-two range (64 or 4), so exactly
  uniform. Your number is drawn after your stake is locked; each room is drawn in the transaction that seals the
  previous choice. Nothing can be peeked at and re-rolled.
- **Same shape whatever you do:** every night is one `enter` and three `act` transactions, and every `act` runs the same
  encrypted operations. A pass sends a transaction too. Nothing branches, reverts or emits on an encrypted value; the
  tests compare the operation logs of a stay and a pass and require them to be identical.
- **No walking away for free:** a night idle for 10 minutes can be expired by anyone. Missing choices count as passes
  and the missing call scores as a miss, so abandoning a bad night never costs less than playing it out. (The solver
  found the exploit in an earlier draft and the independent checker confirmed it; see below.)
- **Verifiable outcome:** `proveNight` checks the key network's signatures over the 21 opened values with
  `FHE.checkSignatures`, replays the night in plain Solidity, and rejects the values unless the replay gives the amount
  the encrypted settlement paid.

What you trust: the protocol's coprocessors and its 7-of-13 key network. Known limits are in
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## A game worth playing: the numbers

The constants were frozen by an exact solver over every hidden state, not by hand
([packages/solver/RESULTS.md](packages/solver/RESULTS.md)):

| Strategy | Chips per night |
|---|---:|
| Optimal play (reads every ghost, calls the best number) | −0.38 |
| A simple reader | −0.91 |
| Uses what it sees but never reasons about why a ghost bolted | −3.30 |
| Always stay | −3.81 |
| Always pass | −15.31 |

Reading the ghosts is worth about 3.4 chips a night over always staying, and the house keeps a small edge only against
perfect play. An independent checker written from the rules text alone (`packages/solver/check/`) reproduces every
figure, agrees with the engine on 300,000 nights and 75 million exhaustive rooms with zero mismatches, and catches
every deliberately broken variant.

## Requirements and where they are met

| Requirement | Evidence |
|---|---|
| Game on the Zama Protocol, deployed on Sepolia | Contracts above; nights #1 to #3 and duels #1 to #5 proven on chain |
| Only works because state is encrypted | The table above; `/break-it` makes five live attempts against the deployed contracts and shows each refusal |
| Onchain randomness | `FHE.randEuint8` for every hidden value, drawn after the stake (`contracts/contracts/Night.sol`) |
| Verifiable outcomes | `proveNight` and `proveDuel` on chain, `/verify/<id>` and `/verify/duel/<id>` in any browser, all replaying the opened values; `/stats` replays every night and tests the draws for uniformity, with no verdict until the sample is large enough; every finished game's link unfurls into a card with its opened result |
| ERC-7984 confidential tokens | Chips are the official cUSDT mock, held in `ChipLedger` as encrypted balances; deposits use `confidentialTransferAndCall` |
| End to end on Sepolia | A guest plays from a fresh browser with no wallet: sponsor, faucet, enter, three sealed acts, flip, proof. A duel runs the same way with two guest keys in one window, or against the house seat (duel #5, on the hosted site) |
| Tested | 976 tests across contracts, rules engine, solver, independent checker and app (below) |
| Documented | `docs/` and a README in every package; [docs/RUBRIC.md](docs/RUBRIC.md) maps every criterion to code, tests and Sepolia transactions |

## Repository

| Path | What it is |
|---|---|
| [`contracts/`](contracts/) | Solidity (Hardhat, `@fhevm/solidity` 0.11, OpenZeppelin confidential contracts 0.5): `Night`, `NightRules`, `Duel`, `DuelRules`, `ChipLedger`, `Faucet`, `Smoke`, tests, deploy and play scripts |
| [`app/`](app/) | Next.js site: the scroll-driven landing page, the Night, the Duel (one seat, the house seat, split screen, practice against the bot), verify pages, stats, break-it, lab, the brand board, guest keys and the gas sponsor |
| [`packages/rules/`](packages/rules/) | The rules engines, dependency-free TypeScript shared by the contract tests, the app and the solver: `src/index.ts` (the Night) and `src/duel.ts` (the Duel) |
| [`packages/solver/`](packages/solver/) | The exact solver that froze the Night's constants, the Duel's equilibrium solver (`src/duel/`, `DUEL-RESULTS.md`), and an independent checker |
| [`docs/`](docs/) | Rules, the Duel's spec, architecture, confidentiality design, threat model, costs, the rubric map, SDK notes, and the brand guide ([BRAND.md](docs/BRAND.md); files to download at `/brand`) |

Each game's rules exist three times on purpose (encrypted in `Night` and `Duel`, plain Solidity in `NightRules` and
`DuelRules`, TypeScript in `packages/rules`) and the tests hold all three to each other.

## Tests

| Suite | Tests | Command |
|---|---:|---|
| Contracts (FHEVM mock): unit, access list per room and per seat, differential against the engines, costs, deploy, play scripts | 433 | `cd contracts && npm test` |
| Rules engines (the Night and the Duel) | 185 | `cd packages/rules && npm test` |
| App: chain drivers, sponsor limits, fee math, verify replays, practice drivers, stats, link previews and share text, the house seat | 279 | `cd app && npm test` |
| Solvers (brute-force cross-checks, the Duel's equilibrium) | 71 | `cd packages/solver && npm test` |
| Independent checker | 8 | `node --test "packages/solver/check/*.test.ts"` |

Plus `node packages/solver/check/diff.ts`: 300,000 nights and 75.5 million exhaustive rooms, engine against an
independent simulator, 0 mismatches, and all five deliberately broken variants caught. And `npm run duel` in
`packages/solver`: the Duel's 7 targets, met under the shipped constants.

## Costs on Sepolia

| Call | Gas |
|---|---:|
| `Faucet.drip` | 3,220,777 |
| `Night.enter` | 4,020,661 |
| `Night.act` (rooms 1 and 2) | 3,982,929 to 3,987,456 |
| `Night.act` (room 3: score, pay, open 21 values) | 5,264,681 |
| `Night.proveNight` | 457,643 |
| `Duel.open` / `sit` (the sit deals) | 1,786,040 / 2,534,132 |
| `Duel.play` (closing a lap) / `glance` | 2,135,797 to 2,250,073 / 441,459 |
| `Duel.settle` (two seats: pay both, open every value) | 3,703,936 |
| `Duel.proveDuel` | 807,511 |

A whole night cost a guest about 0.00004 ETH at December 2026 fees. Every gameplay call stays under this project's own
budget of 6,000,000 gas and the protocol's limits of 20M HCU and 5M HCU depth per transaction. HCU per call: [docs/COSTS.md](docs/COSTS.md).

## Run it yourself

```bash
# contracts, against the local FHEVM mock
cd contracts && npm install && npm test

# the site against Sepolia (addresses come from app/src/abi/addresses.ts)
cd app && npm install && npm run dev

# replay a night from public data only
open https://web-production-c6efb122.up.railway.app/verify/1
```

Deploying your own copy: [contracts/README.md](contracts/README.md#sepolia). Notes on the confidential layer, including
why the browser uses `@zama-fhe/relayer-sdk` 0.4.1: [docs/dev/SDK-NOTES.md](docs/dev/SDK-NOTES.md).

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
