# Everyone But You

**Wear a number everyone can read except you, encrypted onchain. Work it out from how the ghosts react, then name it
before it flips.**

An onchain game on FHEVM, live on Sepolia. Your number's access list is everyone but you: the contract computes with it,
the ghosts at the table react to it, and no account (yours included) can decrypt it until the night is over. Then every
hidden value opens with the key network's signatures, the contract replays the night in plain Solidity, and your
browser replays it again.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

| | |
|---|---|
| **Play** (no wallet, about 3 minutes) | https://web-production-c6efb122.up.railway.app/night?mode=chain |
| **Verify a finished night** (no wallet) | https://web-production-c6efb122.up.railway.app/verify/2 |
| **For judges** | https://web-production-c6efb122.up.railway.app/judges |
| **Try to break it** | https://web-production-c6efb122.up.railway.app/break-it |
| **Practice** (offline rules engine, instant) | https://web-production-c6efb122.up.railway.app/night |

## Deployed on Sepolia

Source verified on Blockscout.

| Contract | Address |
|---|---|
| `Night` (the game) | [`0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A`](https://eth-sepolia.blockscout.com/address/0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A#code) |
| `ChipLedger` (encrypted chip balances, ERC-7984 backed) | [`0x2b9100Bb25b15802Fe904Bf539B4f69Bd8378a95`](https://eth-sepolia.blockscout.com/address/0x2b9100Bb25b15802Fe904Bf539B4f69Bd8378a95#code) |
| `Faucet` (test chips in one transaction) | [`0x86dA7F2cfFcd90B06140D65836E1a79f3cEcBDeC`](https://eth-sepolia.blockscout.com/address/0x86dA7F2cfFcd90B06140D65836E1a79f3cEcBDeC#code) |
| `Smoke` (the core rule on its own) | [`0x052e161c6a48660e07c5A2a508c116D789660419`](https://eth-sepolia.blockscout.com/address/0x052e161c6a48660e07c5A2a508c116D789660419#code) |
| cUSDT mock (official ERC-7984 wrapper) | [`0x4E7B06D78965594eB5EF5414c357ca21E1554491`](https://eth-sepolia.blockscout.com/address/0x4E7B06D78965594eB5EF5414c357ca21E1554491) |
| USDT mock (official, underlying) | [`0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0`](https://eth-sepolia.blockscout.com/address/0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0) |

Nights already played and proven on Sepolia, each with every transaction linked from its verify page:

| Night | Played by | Result | Replay |
|---|---|---|---|
| [#1](https://web-production-c6efb122.up.railway.app/verify/1) | `contracts/scripts/play-night.ts` | wore 20, paid back 13 of 20 | matches, proven |
| [#2](https://web-production-c6efb122.up.railway.app/verify/2) | a guest in a browser | wore 46, paid back 42 of 20 | matches, proven |
| [#3](https://web-production-c6efb122.up.railway.app/verify/3) | a fresh guest on the hosted site | wore 46, paid back 38 of 20 | matches, proven |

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
| Game on the Zama Protocol, deployed on Sepolia | Contracts above; nights #1 to #3 proven on chain |
| Only works because state is encrypted | The table above; `/break-it` makes five live attempts against the deployed contracts and shows each refusal |
| Onchain randomness | `FHE.randEuint8` for every hidden value, drawn after the stake (`contracts/contracts/Night.sol`) |
| Verifiable outcomes | `proveNight` on chain, `/verify/<id>` in any browser, both replaying the opened values |
| ERC-7984 confidential tokens | Chips are the official cUSDT mock, held in `ChipLedger` as encrypted balances; deposits use `confidentialTransferAndCall` |
| End to end on Sepolia | A guest plays from a fresh browser with no wallet: sponsor, faucet, enter, three sealed acts, flip, proof |
| Tested | 530 tests across contracts, rules engine, solver, independent checker and app (below) |
| Documented | `docs/` and a README in every package |

## Repository

| Path | What it is |
|---|---|
| [`contracts/`](contracts/) | Solidity (Hardhat, `@fhevm/solidity` 0.11, OpenZeppelin confidential contracts 0.5): `Night`, `NightRules`, `ChipLedger`, `Faucet`, `Smoke`, tests, deploy and play scripts |
| [`app/`](app/) | Next.js site: the table, practice mode, verify pages, break-it, lab, guest keys and the gas sponsor |
| [`packages/rules/`](packages/rules/) | The rules engine, one dependency-free TypeScript file shared by the contract tests, the app and the solver |
| [`packages/solver/`](packages/solver/) | The exact solver that froze the constants, and an independent checker |
| [`docs/`](docs/) | Rules, architecture, confidentiality design, threat model, SDK notes |

The rules exist three times on purpose (encrypted in `Night`, plain Solidity in `NightRules`, TypeScript in
`packages/rules`) and the tests hold all three to each other.

## Tests

| Suite | Tests | Command |
|---|---:|---|
| Contracts (FHEVM mock): unit, access list per room, differential against the engine, costs, deploy, play script | 276 | `cd contracts && npm test` |
| Rules engine | 128 | `cd packages/rules && npm test` |
| App: chain driver plumbing, sponsor limits, fee math, verify replay, practice driver | 81 | `cd app && npm test` |
| Solver (brute-force cross-checks) | 37 | `cd packages/solver && npm test` |
| Independent checker | 8 | `node --test "packages/solver/check/*.test.ts"` |

Plus `node packages/solver/check/diff.ts`: 300,000 nights and 75.5 million exhaustive rooms, engine against an
independent simulator, 0 mismatches, and all five deliberately broken variants caught.

## Costs on Sepolia

| Call | Gas |
|---|---:|
| `Faucet.drip` | 3,220,777 |
| `Night.enter` | 4,020,661 |
| `Night.act` (rooms 1 and 2) | 3,982,929 to 3,987,456 |
| `Night.act` (room 3: score, pay, open 21 values) | 5,264,681 |
| `Night.proveNight` | 457,643 |

A whole night cost a guest about 0.00004 ETH at December 2026 fees. Every call stays under 6,000,000 gas, 20M HCU and
5M HCU depth. HCU per call: [contracts/README.md](contracts/README.md#costs).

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
