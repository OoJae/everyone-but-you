# Judging criteria and where each is met

Each row names the code, the tests and a Sepolia transaction you can open. Explorer links go to Blockscout
(`https://eth-sepolia.blockscout.com/tx/<hash>`).

## Deployed contracts

| Contract | Address | Deploy transaction |
|---|---|---|
| `Night` | `0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A` | [`0xa8d3ba16…be89`](https://eth-sepolia.blockscout.com/tx/0xa8d3ba162868e7111dbc4e7531327b5bbdca62b1b61de9d7bdfab0531e55be89) |
| `ChipLedger` | `0x2b9100Bb25b15802Fe904Bf539B4f69Bd8378a95` | [`0xf1da39d5…cc31`](https://eth-sepolia.blockscout.com/tx/0xf1da39d5ff6b0091b23eb7f03edfaaf33393c4d4fa9fcda4dce7a2138048cc31) |
| `Faucet` | `0x86dA7F2cfFcd90B06140D65836E1a79f3cEcBDeC` | [`0x6e8854ba…016d`](https://eth-sepolia.blockscout.com/tx/0x6e8854ba2f859ab48e49dcc3b7049d48e3c402ba56c21ffb39717f38e632016d) |
| `Smoke` | `0x052e161c6a48660e07c5A2a508c116D789660419` | [`0x093c06f0…ab3d`](https://eth-sepolia.blockscout.com/tx/0x093c06f001637fd1cc034c4d9d9c507d5437bf21da75bcae57234b09c3a0ab3d) |
| `Duel` | `0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB` | [`0x0c0a3f55…39a8`](https://eth-sepolia.blockscout.com/tx/0x0c0a3f5523d384ef2fd9749171fb27b0e6ffb7091a4ff2e131248e96cf8c39a8) (registered as a ledger table in [`0xff2fa664…3730`](https://eth-sepolia.blockscout.com/tx/0xff2fa6640698ce9729053e10682ba7edd9df72a90ea58f2064afc0488cca3730)) |

All five are source-verified on Blockscout.

## Gameplay and UX

| What | Where |
|---|---|
| One person finishes a round in about 3 minutes, no wallet, no popups | `/night?mode=chain`; guest key in `app/src/lib/guest.ts`, gas sponsor `app/src/server/sponsor.ts` and `app/src/app/api/fund/` |
| The table explains every inference it lets you make | `app/src/lib/night/explain.ts`, the strip of 64 cells in `app/src/components/night/Gauge.tsx`; tests `explain.test.ts`, `night.test.ts` |
| Instant practice with the same rules engine | `/night`, `app/src/lib/night/practice.ts` |
| One person plays a staked duel on chain, alone | **Duel the house** on `/duel`: a server key takes the other seat and plays the solver's bot (`app/src/server/house.ts`); tables 3 to 5 below, table 5 on the hosted site |
| A choice that matters in every room | Solver targets 4a and 4b in `packages/solver/RESULTS.md` (43.6% of rooms are close calls) |

## Confidentiality design: the game breaks if the state is public

| What | Where |
|---|---|
| The number is on no account's access list during the night | `Night.enter` in `contracts/contracts/Night.sol` (`FHE.allowThis` only); ACL tests in `contracts/test/Night.ts`; the live ACL check on `/verify/<id>` |
| The wearer is refused, another account decrypts | `contracts/contracts/Smoke.sol`, `contracts/test/Smoke.ts`; the refusal shown in the app ("Look in the mirror") |
| Choices are encrypted inputs; every move has the same shape | `Night.act`; test "same shape whatever the values" in `contracts/test/Night.ts` compares the operation logs of a stay and a pass |
| Live attempts to cheat, each refused | `/break-it` (`app/src/lib/night/attempts.ts`) |
| What is hidden and what is public, value by value | [CONFIDENTIALITY.md](CONFIDENTIALITY.md), [THREAT-MODEL.md](THREAT-MODEL.md) |

## Fairness: onchain randomness and verifiable outcomes

| What | Where |
|---|---|
| Every hidden value is `FHE.randEuint8` with a power-of-two range, drawn after the stake | `Night._draw`, `Night.enter`, `Night._deal` |
| The outcome is proven on chain | `Night.proveNight`: `FHE.checkSignatures` plus a replay in `contracts/contracts/NightRules.sol`; tests in `contracts/test/Night.ts` and `NightRules.ts` |
| Anyone can replay a night in the browser | `/verify/<id>`, `app/src/app/verify/[id]/VerifyNight.tsx` |
| Three implementations of the rules held to each other | `contracts/test/NightDifferential.ts`; `node packages/solver/check/diff.ts` (300,000 nights, 75.5 million rooms, 0 mismatches) |
| Abandoning a night never pays | Expiry rule in [RULES.md](RULES.md); solver finding in `packages/solver/RESULTS.md` |

Nights played and proven on Sepolia:

| Night | Opened | Last move (settles and opens) | Proven |
|---|---|---|---|
| 1 | [`0x0f9c943f…8867`](https://eth-sepolia.blockscout.com/tx/0x0f9c943f01d9617eff8dba90742abb6124c862d35a1964ed3cefe3eb8edb8867) | [`0x850aa6ed…e71e`](https://eth-sepolia.blockscout.com/tx/0x850aa6ed5956293abbc6261a6623b64a9a5b4da864278f13aaa76f01bc96e71e) | [`0xf3940032…8327`](https://eth-sepolia.blockscout.com/tx/0xf3940032c91eaa8ab9b44f35339e0d450e3fbda4202c5a37da1cf88a09c08327) |
| 2 | [`0xa11bfe7d…eac6`](https://eth-sepolia.blockscout.com/tx/0xa11bfe7de11d009d55bdcbb873b7ee51c1d9c18524499a841bdee9ae2500eac6) | [`0x83d74b70…9dbf`](https://eth-sepolia.blockscout.com/tx/0x83d74b701d3daa8d4ae1846bf0601dfbda14cbf3fee3c03343e38ec058b99dbf) | [`0xac033dba…d083`](https://eth-sepolia.blockscout.com/tx/0xac033dba13c24783ffe13303481e464a8da7101c790b5d8ce87ac014c610d083) |
| 3 | [`0x65416573…eff9`](https://eth-sepolia.blockscout.com/tx/0x654165731f8e2e331a4dfee7622029bf2a2cc001eff1d60414bb353454edeff9) | [`0x34f614cf…16e3`](https://eth-sepolia.blockscout.com/tx/0x34f614cf7e6398a48fcdf1adb1ede7dbabcf9715b6e767c8fcd860c4af2816e3) | [`0xc6f8b8c0…dacfe`](https://eth-sepolia.blockscout.com/tx/0xc6f8b8c020583e05ce71f99c05460b9a8f40db7428ec2f918b8b0866926dacfe) |

## The Duel: the rule in its purest form

Two people, each wearing a number the other can read and they cannot ([DUEL.md](DUEL.md)).

| What | Where |
|---|---|
| Each number is granted to every other seat and never to its wearer | `Duel` (`_deal`), ACL tests per seat at 2, 3 and 4 seats in `contracts/test/Duel.ts`; the live per-seat ACL check on `/verify/duel/<id>` |
| One ciphertext, decrypted on one side and refused on the other | `/duel/split`: both seats in one browser, with seat 1's handle shown between them |
| Simultaneous sealed choices with no reveal transaction | STAY or PASS is readable by the contract only until the lap closes, then granted to every seat |
| Glance and Show, the honest uses of the access list | `glance()` grants one encrypted bit to its seat; `show(target)` is the only way a seat's own number reaches it |
| A game, not a coin flip | `packages/solver/DUEL-RESULTS.md`: the draft constants were degenerate (staying always was nearly optimal) and were replaced; with the shipped ones ignoring the number you see loses at least 1 chip a match |
| Rules held three ways | `contracts/test/DuelDifferential.ts` (encrypted `Duel`, `DuelRules.replay`, `packages/rules/src/duel.ts`) |
| No one can stall a table | `closeLap` after 10 minutes, `cancel` of an unfilled table after an hour, `settle` by anyone |

Tables played and proven on Sepolia:

| Table | How | Opened | Settled | Proven |
|---|---|---|---|---|
| 1 | `npm run play-duel:sepolia` | [`0x68325a87…104f`](https://eth-sepolia.blockscout.com/tx/0x68325a873a960b3a1723c824f7b08f1a1b8446e71f4cd0332118bdd22428104f) | [`0x24c3f080…8929`](https://eth-sepolia.blockscout.com/tx/0x24c3f080b148e00ec0fa447a066c7c3121a69fdb738eb1ef6de2874ff4c88929) | [`0xd3125977…a42f`](https://eth-sepolia.blockscout.com/tx/0xd31259771cea45716bcab2cde7634952e1d641268c7980167ff024eab5fda42f) |
| 2 | both seats in one browser (`/duel/split`), proven from `/verify/duel/2` | [`0x3f29ddff…cf34`](https://eth-sepolia.blockscout.com/tx/0x3f29ddffb0bd287f203d81a8f79ab28ae4835305df4e9a4cbeb0e630f598cf34) | [`0x9710be22…8c80`](https://eth-sepolia.blockscout.com/tx/0x9710be2268102ebe1de8355be6414f5b5240ca360d47b456bca7bb5bf2818c80) | [`0xaeb4f888…21f5`](https://eth-sepolia.blockscout.com/tx/0xaeb4f888458a1b91c3ce559fbb2e4adcca67d989f849d6b8816f8ddb708b21f5) |
| 3 | a guest against the house seat (`app/scripts/house-check.ts`), settled and proven by the house | [`0xeee5b410…d02a`](https://eth-sepolia.blockscout.com/tx/0xeee5b41001085abdabb58c2c1a851c0e1f424e0d66f9665f6b2efc78d6a1d02a) | [`0xbf65d794…f1b9`](https://eth-sepolia.blockscout.com/tx/0xbf65d7942c939147e5bde4c348884684f468105da2661c781cb68de1ef8df1b9) | [`0x95f1eb58…e5ac`](https://eth-sepolia.blockscout.com/tx/0x95f1eb58a84ee7f3afdda59e2fa09c623b457876cc4bc75e03b98849f163e5ac) |
| 4 | a guest in a browser, **Duel the house** on `/duel` | [`0x05f3c445…d589`](https://eth-sepolia.blockscout.com/tx/0x05f3c44532e0e4cd9772c5abffdc65e0962c79c741d9c056f16e3de203e0d589) | [`0xb3a90f0b…67b2`](https://eth-sepolia.blockscout.com/tx/0xb3a90f0b7720653c4cd466dd390731806b23f1d4bb7253afeef6bd01231267b2) | [`0x3f04dbb8…b1d7`](https://eth-sepolia.blockscout.com/tx/0x3f04dbb899ebcb8e04c598c21cfd52f2833aa716b117f43a92d2f5467dfeb1d7) |
| 5 | a fresh guest on the hosted site; the house was asked to sit from the table page | [`0x2388ae00…6c0b`](https://eth-sepolia.blockscout.com/tx/0x2388ae0043563398524152fd3f2a7a071a8c650a2e840c86437abbb9e5f16c0b) | [`0xbf350544…2027`](https://eth-sepolia.blockscout.com/tx/0xbf35054412008ee4d05af364cff6396b672b68a446112046f607a4994c352027) | [`0x03d139f6…9c62`](https://eth-sepolia.blockscout.com/tx/0x03d139f6ba78ebd0281195a36ac204a341afdd22a04451755e52998bbe8a9c62) |

## ERC-7984 confidential tokens

| What | Where |
|---|---|
| Chips are the official cUSDT mock (ERC-7984) at `0x4E7B06D78965594eB5EF5414c357ca21E1554491` | `contracts/config/tokens.ts` |
| Deposits arrive by `confidentialTransferAndCall`; balances stay encrypted | `ChipLedger.onConfidentialTransferReceived`, `ChipLedger.escrow`, `ChipLedger.pay`; `contracts/test/ChipLedger.ts` |
| A new player gets chips in one transaction | `Faucet.drip` (mints USDT, wraps it, deposits it); `contracts/test/Faucet.ts` |
| A payout is gated on an encrypted "escrow moved" bit | `Night._pay`; a funded and an unfunded night produce the same operations (`contracts/test/Night.ts`) |

## End to end on Sepolia

A fresh browser plays a whole night on the hosted site: sponsor top-up, faucet, `enter`, three sealed `act`s,
reveal, `proveNight` (night 3 above). The same night replays from public data on `/verify/3`. A duel runs the
same way with two guest keys in one window on `/duel/split` (duel 2 above), and one guest alone against the
house seat on `/duel` (duel 5 above, on the hosted site).

## Code quality

| Suite | Tests |
|---|---:|
| Contracts (`cd contracts && npm test`) | 433 |
| Rules engines, the Night and the Duel (`cd packages/rules && npm test`) | 185 |
| App (`cd app && npm test`) | 279 |
| Solvers (`cd packages/solver && npm test`) | 71 |
| Independent checker (`node --test "packages/solver/check/*.test.ts"`) | 8 |
| **Total** | **976** |

Measured gas and HCU per call: [COSTS.md](COSTS.md).
