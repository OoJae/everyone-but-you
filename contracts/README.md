# Everyone But You: contracts

The onchain half of Everyone But You, on FHEVM (Hardhat 2, `@fhevm/solidity` 0.11). The rules are in
[../docs/RULES.md](../docs/RULES.md) and the design in [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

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
| `contracts/test/`                 | Test-only harnesses: `NightRulesHarness` exposes `NightRules`; `PlantedNight` is the real Night with draws a test may plant.                                     |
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

| Suite                       | What it holds                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/Night.ts`             | Every function, event and revert of the Night; the access list room by room; uniform shape; settlement funded, unfunded and under-funded; a house that cannot pay in full; expiry in each room by a stranger; every row of the room table with planted draws.                                                 |
| `test/NightDifferential.ts` | 64 random nights on the real Night and 24 on planted edge cases, some expired in each room: the engine's replay of the opened values gives the opened `owed`, every room the player decrypted is the engine's, the ledger moved exactly that, `proveNight` accepts the real proof and refuses altered values. |
| `test/NightRules.ts`        | `NightRules` against the engine: constants, every boundary combination (numbers at the nerves, ties, both bolted with a carry), 20,000 random rooms, all 4,096 calls, 4,200 random nights, every malformed reveal.                                                                                            |
| `test/Costs.ts`             | Gas and HCU of every state-changing function, a 6,000,000 gas ceiling per transaction, and the 24 KB code size limit.                                                                                                                                                                                         |
| `test/PlayNight.ts`         | `scripts/play-night.ts` end to end in the mock, from an account without chips to a proven night, and resuming a night in progress.                                                                                                                                                                            |
| `test/Deployment.ts`        | The deploy scripts, as `npx hardhat deploy` runs them.                                                                                                                                                                                                                                                        |
| Others                      | `ChipLedger`, `Faucet`, `Smoke`, the token mocks.                                                                                                                                                                                                                                                             |

### Local node

```bash
npm run chain                          # a Hardhat node with the FHEVM mock on port 8545
npm run deploy:localhost               # tokens, Smoke, ChipLedger, Faucet, Night (registered and seeded)
npm run play-night:localhost           # one whole night, logged step by step, then proven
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

Limits per transaction: 20,000,000 HCU and 5,000,000 HCU depth on Sepolia; this project keeps every transaction under
6,000,000 gas (16,777,216 is the cap). `Night` is 16,004 bytes of code against the 24,576 byte limit.

## License

BSD-3-Clause-Clear. See [LICENSE](LICENSE).
