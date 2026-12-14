# Everyone But You: contracts

The onchain half of Everyone But You, on FHEVM (Hardhat 2, `@fhevm/solidity` 0.11). The rules are in
[../docs/RULES.md](../docs/RULES.md), the design in [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), and the Duel's
spec in [../docs/DUEL.md](../docs/DUEL.md).

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

## What is here

| Contract                          | Role                                                                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts/Night.sol`             | The solo game. The player's number is on no account's access list until the night ends; the player decrypts the ghosts, the bolt flags and the room results.     |
| `contracts/NightRules.sol`        | The Night's rules as pure Solidity on plain values, and **the one block of constants** (antes, stays, nerves, coin range, call fee and payouts, escrow, expiry). |
| `contracts/ChipLedger.sol`        | Encrypted chip balances backed by confidential USDT (ERC-7984). Tables escrow from players and pay them.                                                         |
| `contracts/Faucet.sol`            | Test chips in one transaction, and the house bankroll of each table.                                                                                             |
| `contracts/Smoke.sol`             | The core claim in thirty lines: a number everyone can decrypt but its wearer.                                                                                    |
| `contracts/interfaces/INight.sol` | The Night's interface: functions, events, errors, views.                                                                                                         |
| `contracts/Duel.sol`              | The table game for 2 to 4 seats. Each seat may decrypt every number but its own. Escrow and payouts at two-seat tables only.                                     |
| `contracts/DuelRules.sol`         | The Duel's rules as pure Solidity on plain values, its constants, and `replay`, which `proveDuel` runs on the opened values.                                     |
| `contracts/interfaces/IDuel.sol`  | The Duel's interface: functions, events, errors, views.                                                                                                          |
| `contracts/test/`                 | Test-only harnesses: `NightRulesHarness` and `DuelRulesHarness` expose the plain rules; `PlantedNight` and `PlantedDuel` are the real games with planted draws.  |
| `contracts/mocks/`                | Local stand-ins for the two Sepolia tokens.                                                                                                                      |

## How the Night keeps its promises

- **Nobody sees the number.** `enter` draws it with `FHE.randEuint8(64)` and grants it to the contract only. The tests
  read the protocol's access list after every room: the player, a stranger, the ledger and the owner are refused it, and
  the player is refused the coins, the sealed moves and the running totals.
- **Same shape whatever the values.** Every room is resolved with `FHE.select` on the formulas of ARCHITECTURE.md;
  nothing branches, reverts or emits on an encrypted value. The tests compare the coprocessor operations and the log
  shapes of a stay and a pass, and of a funded and an unfunded entry, and require them to be identical.
- **Draw after the stake, before the choice.** `enter` escrows first, then draws; `act` seals the choice for room k,
  then draws room k + 1.
- **Anyone can check a finished night.** The flip makes 21 values publicly decryptable (`handlesToOpen`). `proveNight`
  checks the key network's signatures over them, replays the night with `NightRules`, and refuses the values unless the
  replay gives the opened `owed`.
- **Three implementations, one set of rules.** Encrypted in `Night`, plain in `NightRules`, TypeScript in
  `packages/rules`. The tests hold all three to each other.

## How the Duel keeps its promises

- **Everyone but you.** When the table fills, each number is granted to every other seat and to the contract, never to
  its own seat. The tests read the access list at 2, 3 and 4 seats: a seat may decrypt the others' numbers, its own
  glance bit and, once a lap closes, every STAY flag of that lap; it is refused its own number, the others' calls, the
  running `owed` and the funded bits.
- **Same shape whatever the values.** A lap is resolved with `FHE.select` only. The tests compare the coprocessor
  operations and log shapes of a STAY and a PASS, of a closing and a non-closing play, of a funded and an unfunded seat.
- **Anyone can check a finished table.** `settle` makes every value in `handlesToOpen` publicly decryptable in one call.
  `proveDuel` checks the key network's signatures, replays the table with `DuelRules`, and refuses the values unless the
  replay gives the opened `owed` for every seat.
- **Three implementations, one set of rules.** Encrypted in `Duel`, plain in `DuelRules`, TypeScript in
  `packages/rules/src/duel.ts`. `test/DuelDifferential.ts` holds all three to each other on random tables.

## Commands

```bash
npm install
npm run compile
npm test                       # every suite in the local FHEVM mock
TEST_SEED=123 npm test         # replay the randomized suites with another seed
npm run lint                   # solhint, eslint, prettier
npm run coverage
```

### Tests

| Suite                       | What it holds                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/Night.ts`             | Every function, event and revert of the Night; the access list room by room; uniform shape; settlement funded, unfunded and under-funded; a house that cannot pay in full; expiry in each room by a stranger; every row of the room table with planted draws.                                                     |
| `test/NightDifferential.ts` | 64 random nights on the real Night and 24 on planted edge cases, some expired in each room: the engine's replay of the opened values gives the opened `owed`, every room the player decrypted is the engine's, the ledger moved exactly that, `proveNight` accepts the real proof and refuses altered values.     |
| `test/NightRules.ts`        | `NightRules` against the engine: constants, every boundary combination (numbers at the nerves, ties, both bolted with a carry), 20,000 random rooms, all 4,096 calls, 4,200 random nights, every malformed reveal.                                                                                                |
| `test/Costs.ts`             | Gas and HCU of every state-changing function, the project's own 6,000,000-gas budget per call, and the 24 KB code size limit.                                                                                                                                                                                             |
| `test/PlayNight.ts`         | `scripts/play-night.ts` end to end in the mock, from an account without chips to a proven night, and resuming a night in progress.                                                                                                                                                                                |
| `test/Duel.ts`              | Every function, event and revert of the Duel; every state change; who may decrypt what at 2, 3 and 4 seats; same shape; refunds and payouts adding up; party tables; `proveDuel` against altered values; five planted tables with hand-computed results.                                                          |
| `test/DuelDifferential.ts`  | 30 random tables on the real Duel and 30 on planted numbers, at 2 to 4 seats, with missing plays, glances, short and never-funded seats: the opened `owed`, `DuelRules.replay` and the engine's `settleDuel` agree, lap by lap; the ledger moved exactly the engine's `payouts`; `proveDuel` accepts and refuses. |
| `test/DuelRules.ts`         | `DuelRules` alone: constants, every split, payouts, hand-computed tables, 3,000 random tables that keep the chips and the bounds, every malformed table.                                                                                                                                                          |
| `test/DuelCosts.ts`         | Gas and HCU of every Duel call at 2, 3 and 4 seats, a 5,000,000 gas budget per call, and the 24 KB code size limit.                                                                                                                                                                                               |
| `test/PlayDuel.ts`          | `scripts/play-duel.ts` end to end in the mock: two seats to a proven table, the derived second seat with its gas top-up, and resuming a table in progress.                                                                                                                                                        |
| `test/Deployment.ts`        | The deploy scripts, as `npx hardhat deploy` runs them.                                                                                                                                                                                                                                                            |
| Others                      | `ChipLedger`, `Faucet`, `Smoke`, the token mocks.                                                                                                                                                                                                                                                                 |

### Local node

```bash
npm run chain                          # a Hardhat node with the FHEVM mock on port 8545
npm run deploy:localhost               # tokens, Smoke, ChipLedger, Faucet, Night (registered and seeded), Duel (registered)
npm run play-night:localhost           # one whole night, logged step by step, then proven
npm run play-duel:localhost            # one whole two-seat Duel, logged step by step, then proven
npm run export-abi                     # ABIs and addresses into app/src/abi/
```

The FHEVM plugin requires port 8545. If something else holds IPv4 port 8545, serve the node on the IPv6 loopback
instead: `npm run chain -- --hostname ::1`, and prefix the other commands with `LOCALHOST_RPC_URL=http://[::1]:8545`.

### Sepolia

`.env` at the repository root holds `DEPLOYER_PRIVATE_KEY` and optionally `SEPOLIA_RPC_URL`; the deployer needs Sepolia
ETH (about 0.05 covers the deployment, the house bankroll and a few rehearsal nights). Fees are explicit and low: twice
the base fee plus a 0.05 gwei tip (`SEPOLIA_PRIORITY_FEE_GWEI`, `SEPOLIA_MAX_FEE_GWEI` override them).

```bash
npm run deploy:sepolia                 # ChipLedger, Faucet, Smoke, Night; registers the Night and seeds 1,000,000 chips
npm run play-night:sepolia             # one whole night on Sepolia with the deployer, then proveNight
npm run export-abi                     # write the Sepolia addresses into app/src/abi/
npm run verify:sepolia                 # verify every recorded deployment
npx hardhat night:seed --network sepolia --chips 250000   # top up the house bankroll later
```

`scripts/play-night.ts` plays with `PLAYER_PRIVATE_KEY` instead of the deployer when it is set, takes fixed choices from
`NIGHT_CHOICES=stay,pass,stay`, drips from the faucet when the player holds less than the escrow, and resumes a night
already in progress.

The Duel is deployed at `0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB` and registered with the ledger (deploy
[`0x0c0a3f55…8a8`](https://eth-sepolia.blockscout.com/tx/0x0c0a3f5523d384ef2fd9749171fb27b0e6ffb7091a4ff2e131248e96cf8c39a8)).
On a fresh network `npm run deploy:sepolia` deploys it (`deploy/05_duel.ts`) and registers it; contracts already
deployed are left as they are. Then:

```bash
npm run play-duel:sepolia              # one whole two-seat Duel on Sepolia, then proveDuel
npm run export-abi                     # write the Duel's Sepolia address into app/src/abi/
```

`scripts/play-duel.ts` plays seat 0 with the deployer (or `PLAYER_PRIVATE_KEY`). Seat 1 is a key derived from a
signature by seat 0, so a rerun finds the same account; seat 0 sends it gas when it runs low. Nothing secret is printed.

## Changing the constants

The solver freezes the Night's constants. Copy them into the single block at the top of `contracts/NightRules.sol` (and
the same values into `packages/rules/src/index.ts`); `Night` reads every constant from there, and `test/NightRules.ts`
and `test/Night.ts` fail if the two disagree. Every amount must stay below 256: the Night computes in 8 bits, and a test
checks `MAX_OWED`.

## Costs

Measured by `test/Costs.ts` in the local mock, on each account's first night (every storage slot written for the first
time). Sepolia's `proveNight` costs more: it recovers one signature per key-network signer.

| Call                                             |       Gas |       HCU | HCU depth |
| ------------------------------------------------ | --------: | --------: | --------: |
| `Night.enter`                                    | 1,062,131 | 1,116,128 |   333,000 |
| `Night.act`, room 0                              | 1,378,290 | 2,214,230 |   494,032 |
| `Night.act`, room 1                              | 1,385,721 | 2,214,230 |   494,000 |
| `Night.act`, room 2 (score, pay, open 21 values) | 1,824,118 | 3,305,326 | 1,467,032 |
| `Night.expire`, room 0                           | 1,325,741 | 1,553,064 |   885,032 |
| `Night.expire`, room 1                           | 1,159,790 | 1,343,064 |   885,032 |
| `Night.expire`, room 2                           |   993,815 | 1,133,064 |   885,032 |
| `Night.proveNight`                               |   184,022 |         0 |         0 |

Measured on Sepolia (December 14, 2026; night 1 of `0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A`, played by
`npm run play-night:sepolia`). The real host contracts charge more gas per encrypted operation than the mock, and
Sepolia charges for every storage slot and account created:

| Call                                             |       Gas |
| ------------------------------------------------ | --------: |
| `Faucet.drip` (first chips for an account)       | 3,220,777 |
| `Night.enter`                                    | 4,020,661 |
| `Night.act`, room 0                              | 3,982,929 |
| `Night.act`, room 1                              | 3,987,456 |
| `Night.act`, room 2 (score, pay, open 21 values) | 5,264,681 |
| `Night.proveNight` (13-signer key network)       |   457,643 |

At December 2026 fees (about 0.001 gwei base) a whole night costs a guest about 0.00004 ETH.

Limits per transaction: 20,000,000 HCU and 5,000,000 HCU depth on Sepolia. Gas is bounded only by the block, about
200,000,000 (the `Duel` deploy used 35,613,239 in one transaction); this project holds every gameplay transaction to
its own budget of 6,000,000 gas. `Night` is 16,004 bytes of code against the 24,576 byte limit.

## Duel costs

Measured by `test/DuelCosts.ts` in the local mock. Each cell is gas / HCU / HCU depth. Two-seat tables escrow and pay;
tables of 3 and 4 seats move no chips. A play that closes a lap resolves it; `closeLap` does the same for a lap whose
deadline passed. A closing play is the worst of the three laps (the HCU is the same in each).

| Call                                  | 2 seats                           | 3 seats                           | 4 seats                           |
| ------------------------------------- | --------------------------------- | --------------------------------- | --------------------------------- |
| `open`                                | 449,607 / 495,064 / 333,000       | 189,547 / 0 / 0                   | 189,547 / 0 / 0                   |
| `sit`, not the last seat              | -                                 | 98,563 / 0 / 0                    | 98,563 / 0 / 0                    |
| `sit`, fills the table and deals      | 690,460 / 541,128 / 333,000       | 570,811 / 69,064 / 23,000         | 791,972 / 92,064 / 23,000         |
| `glance`                              | 138,981 / 52,000 / 52,000         | 138,981 / 52,000 / 52,000         | 138,981 / 52,000 / 52,000         |
| `show`                                | 77,036 / 0 / 0                    | 77,036 / 0 / 0                    | 77,036 / 0 / 0                    |
| `play`, not closing                   | 250,176 / 31,000 / 31,000         | 252,437 / 31,000 / 31,000         | 254,722 / 31,000 / 31,000         |
| `play`, closes a lap                  | 929,666 / 2,110,162 / 685,064     | 1,358,472 / 3,922,196 / 1,184,032 | 1,840,301 / 5,147,230 / 1,327,032 |
| `closeLap`                            | 574,651 / 2,079,162 / 685,064     | 857,255 / 3,891,196 / 1,184,032   | 1,140,070 / 5,116,230 / 1,327,032 |
| `settle` (pays at 2 seats, opens all) | 1,300,506 / 4,062,226 / 1,997,064 | 1,217,246 / 3,828,132 / 1,077,032 | 1,639,397 / 5,068,166 / 1,339,032 |
| `proveDuel`                           | 284,404 / 0 / 0                   | 291,988 / 0 / 0                   | 330,582 / 0 / 0                   |
| `cancel` (refunds the funded seat)    | 257,287 / 598,064 / 436,032       | -                                 | -                                 |

Every call stays below 2,000,000 mock gas, 5,200,000 HCU and 2,000,000 HCU depth, against the 20,000,000 HCU and
5,000,000 HCU depth limits per transaction.

Measured on Sepolia (December 14, 2026; table 1 of the Duel, two seats, played by `npm run play-duel:sepolia`):

| Call                                  |   Sepolia gas |
| ------------------------------------- | ------------: |
| `open` (escrows seat 0)               |     1,786,040 |
| `sit`, fills the table and deals      |     2,534,132 |
| `glance`                              |       441,459 |
| `play`, not closing                   | 663,905 to 783,326 |
| `play`, closes a lap                  | 2,135,797 to 2,250,073 |
| `settle` (pays both seats, opens 14 values) | 3,703,936 |
| `proveDuel` (13-signer key network)   |       807,511 |

At two seats Sepolia charged 2.4 to 4.0 times the mock's gas. By the same ratios a 4-seat closing play or `settle` should
cost about 4.5 to 5.5 million gas, under the 6,000,000 budget; 3- and 4-seat tables have not been measured on Sepolia. `Duel` is 22,642 bytes of code against the 24,576 byte limit.

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
