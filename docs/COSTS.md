# Costs

Measured, not estimated. Two sources:

- **Mock:** `contracts/test/Costs.ts` in the local FHEVM mock, which reports gas, HCU (the protocol's unit of
  encrypted compute) and HCU depth (the longest chain of dependent encrypted operations). Each account's first
  table, so every storage slot is written for the first time.
- **Sepolia:** receipts of real transactions. The real host contracts charge more gas per encrypted operation
  than the mock, and Sepolia charges for every storage slot and account created.

Limits per transaction on Sepolia: 20,000,000 HCU and 5,000,000 HCU depth. Gas has no lower cap of its own: a
transaction is bounded by the block, which holds about 200,000,000 gas, and the `Duel` deploy used 35,613,239 in one
transaction. This project holds every gameplay call to its own budget of 6,000,000 gas, so a turn stays cheap.

## The Night

| Call | Mock gas | HCU | HCU depth | Sepolia gas |
|---|---:|---:|---:|---:|
| `Faucet.drip` (first chips for an account) | | | | 3,220,777 |
| `Night.enter` | 1,062,131 | 1,116,128 | 333,000 | 4,020,661 |
| `Night.act`, room 0 | 1,378,290 | 2,214,230 | 494,032 | 3,982,929 |
| `Night.act`, room 1 | 1,385,721 | 2,214,230 | 494,000 | 3,987,456 |
| `Night.act`, room 2 (score, pay, open 21 values) | 1,824,118 | 3,305,326 | 1,467,032 | 5,264,681 |
| `Night.expire`, room 0 | 1,325,741 | 1,553,064 | 885,032 | |
| `Night.expire`, room 1 | 1,159,790 | 1,343,064 | 885,032 | |
| `Night.expire`, room 2 | 993,815 | 1,133,064 | 885,032 | |
| `Night.proveNight` (13-signer key network on Sepolia) | 184,022 | 0 | 0 | 457,643 |

Sepolia figures are from night 1, played by `npm run play-night:sepolia` on December 14, 2026. A whole night
cost a guest about 0.00004 ETH at the fees of that day (about 0.001 gwei base fee).

## The Duel

| Call | Mock gas, 2 seats | HCU | HCU depth | Sepolia gas, 2 seats |
|---|---:|---:|---:|---:|
| `open` (escrows seat 0) | 449,607 | 495,064 | 333,000 | 1,786,040 |
| `sit`, fills the table and deals | 690,460 | 541,128 | 333,000 | 2,534,132 |
| `glance` | 138,981 | 52,000 | 52,000 | 441,459 |
| `play`, not closing | 250,176 | 31,000 | 31,000 | 663,905 to 783,326 |
| `play`, closes a lap | 929,666 | 2,110,162 | 685,064 | 2,135,797 to 2,250,073 |
| `settle` (pays both seats, opens 14 values) | 1,300,506 | 4,062,226 | 1,997,064 | 3,703,936 |
| `proveDuel` | 284,404 | 0 | 0 | 807,511 |

Sepolia figures are from Duel table 1, played by `npm run play-duel:sepolia` on December 14, 2026: 13 transactions
and 284 seconds for a whole two-seat table, proven. The heaviest 4-seat calls (a closing play, 5,147,230 HCU; `settle`,
5,068,166 HCU) are measured in the mock only; every call at 3 and 4 seats is in
[contracts/README.md](../contracts/README.md#duel-costs).

## Latency on Sepolia

| Step | Typical time |
|---|---|
| A transaction, click to confirmed | 12 to 25 s |
| Private decryption through the relayer (`@zama-fhe/relayer-sdk` 0.4.1) | 5 to 10 s |
| A whole Night in the browser, first click to the reveal | about 3.5 minutes |
| A whole two-seat Duel in one browser (split screen), first click to the reveal | about 4.5 minutes |

Why the browser uses relayer-sdk 0.4.1, and the gas lessons from Sepolia: [dev/SDK-NOTES.md](dev/SDK-NOTES.md).
