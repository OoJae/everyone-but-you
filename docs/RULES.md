# Everyone But You: rules specification

This file is the single source of truth for the game rules. The TypeScript rules engine (`packages/rules`), the solver (`packages/solver`), the contracts and the app all implement exactly what is written here. If code and this file disagree, one of them is a bug.

Status: **the Night is frozen (v1).** The constants below were chosen by the solver in `packages/solver`; see "Frozen constants" at the end. The Duel below is a design for a later release; it is not built or deployed.

## Conventions

- A **number** is shown to players as 1 to 64. On chain and in the engine it is stored **raw** as 0 to 63 (raw = shown - 1). All formulas below use raw values unless they say "shown".
- A **nerve** is a public constant on the shown scale. "The seen number beats the nerve" means `shown > nerve`, which is `raw >= nerve`.
- A **chip** is one cUSDT. All amounts are whole chips.
- Every random value is an independent uniform draw with a power-of-two range: numbers from 64 values, coins from 4 values.

## The Night (solo)

One player against the house's ghosts. Three rooms, numbered 0, 1, 2.

### Constants

| Name | Room 0 | Room 1 | Room 2 |
|---|---|---|---|
| `ANTE` | 1 | 1 | 8 |
| `STAY` | 1 | 1 | 2 |
| `NERVE` of ghost A | 24 | 32 | 40 |
| `NERVE` of ghost B | 56 | 56 | 56 |

- `COIN_COUNT` = 4, `CALL_FEE` = 6, `CALL_EXACT` = 12, `CALL_NEAR` = 4, `CALL_NEAR_RANGE` = 4.
- `ESCROW` = sum of `ANTE` + sum of `STAY` + `CALL_FEE` = 10 + 4 + 6 = 20. It is the most a night can cost.
- A ghost is **skittish** when its coin is not 0 (3 chances in 4) and **steady** when its coin is 0.

### Enter

1. `ESCROW` chips move from the player's balance to the table.
2. The contract draws the player's number `N`. No account can decrypt it during the night.
3. The contract deals room 0 (see "Deal").

### Deal (start of each room k)

1. Draw ghost numbers `gA`, `gB` (64 values each) and coins `cA`, `cB` (4 values each).
2. Each ghost looks at the highest number it can see, which never includes its own:
   - `seenA = max(N, gB)`, `seenB = max(N, gA)`.
3. A ghost **bolts** when what it sees beats its nerve and it is skittish:
   - `boltA = (seenA >= NERVE[k].A) and (cA != 0)`
   - `boltB = (seenB >= NERVE[k].B) and (cB != 0)`
4. The player may decrypt `gA`, `gB`, `boltA`, `boltB`. The player may not decrypt `N` or the coins.

A ghost that does not bolt **holds**. Let `h` be the number of ghosts that hold (0, 1 or 2) and `best` the highest number among the ghosts that hold.

### Act (the player's choice in room k)

The player submits one sealed choice, `STAY` or `PASS`, and one sealed call `c` (a number, raw 0 to 63). The call counts only in room 2.

Let `carry` be the chips rolled over from earlier rooms (0 at the start of the night). The room changes the player's result by `delta` chips:

| Choice | Situation | `delta` | `carry` after |
|---|---|---|---|
| PASS | both ghosts bolted | `-ANTE[k]` | `carry + 3 * ANTE[k]` |
| PASS | at least one ghost holds | `-ANTE[k]` | 0 |
| STAY | no ghost holds, or `N > best` (**won**) | `+2 * ANTE[k] + h * STAY[k] + carry` | 0 |
| STAY | `N == best` (**tied**) | 0 | unchanged |
| STAY | `N < best` (**lost**) | `-(ANTE[k] + STAY[k])` | 0 |

After the choice the player may decrypt the room result: passed, lost, tied or won. Nothing else about `N` is told.

Then, for rooms 0 and 1, the contract deals the next room. Any carry left after room 2 is lost.

### The call (room 2 only)

With the third choice the player's call `c` is scored against `N`:

| Case | `delta` |
|---|---|
| `c == N` | `CALL_EXACT - CALL_FEE` = +6 |
| `0 < |c - N| <= CALL_NEAR_RANGE` | `CALL_NEAR - CALL_FEE` = -2 |
| otherwise | `-CALL_FEE` = -6 |

The calls sent with rooms 0 and 1 score nothing. They are kept sealed and shown at the flip as the player's trail.

### Settlement and the flip

- `owed = ESCROW + (sum of the three room deltas) + (call delta)`. It is always between 0 and `MAX_OWED` = `ESCROW` + 2 * (sum of `ANTE` + sum of `STAY`) + `CALL_EXACT` - `CALL_FEE` = 54.
- `owed` chips are credited to the player's balance, but only if the escrow was actually funded (an unfunded night pays 0).
- Then everything opens: `N`, the six ghost numbers, the six coins, the three choices, the three calls and `owed`. Anyone can recompute the night from these values.

### Fixed shape

Every night that is played to the end is exactly one `enter` and three `act` transactions, whatever the player chooses. A pass still sends a transaction. Nobody is eliminated early. A night that is abandoned ends by expiry instead (below).

### Expiry

If a night has been idle for 10 minutes, anyone may expire it. Every missing choice is a PASS (the current room against its ghosts, and a room never dealt is a PASS against nobody: `-ANTE[k]`), a missing call scores as a miss (`delta` = `-CALL_FEE`), and the night is settled and opened. No further rooms are dealt.

So walking away is never cheaper than playing on: an expired night costs exactly what passing every remaining room and missing the call would.

### PRESS (evaluated, not part of v1)

The solver evaluated one optional third choice, PRESS, under the frozen constants. Its verdict is **DROP**: the optimal player would press in 62% of rooms and win 6.09 chips a night, so PRESS is a dominant move, not a decision, and the house would lose (see `packages/solver/RESULTS.md`). It is not in the rules engine or the contract. What was evaluated:

- `PRESS` costs `2 * STAY[k]` instead of `STAY[k]`.
- Each ghost that held is tested again with its nerve lowered by `PRESS_DROP` = 16 and a second, independent coin: it bolts when `seen >= NERVE - PRESS_DROP` and that coin is not 0.
- The room then resolves as a STAY against the ghosts still holding. Ghosts that bolted from the press leave their ante and their stay in the pot.
- With PRESS, `ESCROW` would be 10 + 8 + 6 = 24.

## The Duel (designed, not built)

Two seats. Each seat's number is on the other seat's access list and not on its own.

- Each seat escrows 15. Three laps with antes 1, 2, 4.
- Each lap both seats seal STAY (pay 1, 2, 4) or PASS at the same time, then each sees what the other did.
- One stays: that seat takes the lap pot. Both pass: the antes roll into the next lap. Both stay: the lap pot is sealed until the flip and goes to the higher number.
- Public moves, once each per match: **Glance** (pay 1 into the next pot; learn privately whether your number is 33 or higher) and **Show** (prove to the other seat what they are wearing).
- With lap 3 each seat seals a call and puts 1 in a call pot; the closer call takes it.
- Then the flip and full reveal. A missing action after the lap clock is a PASS and anyone may close the lap.

## Frozen constants

The constants in "The Night (solo)" above were frozen by the solver in `packages/solver` (v1). The solver computes every value below exactly, over every night a strategy can produce; nothing is sampled. The full report, the search and the PRESS verdict are in `packages/solver/RESULTS.md`.

They assume the expiry rule above: **a missing call scores as a miss (`-CALL_FEE`)**. An earlier draft scored a missing call as nothing; under it a player could dodge the call fee by not sending the third `act` whenever room 2 is a PASS, and the strongest player earned +1.581 chips a night, so the house lost. With the rule as it now stands, walking away never pays. No set of values fixed this under the earlier rule without costing every ordinary player about 4 chips a night (see RESULTS.md).

The same values live in two more places, and tests fail if any of the three differ: `packages/rules/src/index.ts` (the TypeScript engine) and the constants block of `contracts/contracts/NightRules.sol` (the Solidity copy, which `Night` reads; `Night.rules()` returns them on chain).

Expected chips per night:

| Strategy | Chips a night |
|---|---|
| optimal (walking away never pays) | **-0.382** |
| simple reader (keeps only what is certain) | -0.914 |
| best visible-only (sees who holds, never reads why) | -3.141 |
| visible, no inference | -3.303 |
| always stay, blind call | -3.814 |
| stay unless a ghost above 40 holds, blind call | -3.931 |
| always pass, blind call | -15.313 |

The targets, in priority order:

| # | Target | Measured | Met |
|---|---|---|---|
| 1 | Optimal play (walking away when that pays) earns between -0.5 and 0 | -0.382 | yes |
| 2 | Optimal beats the best visible-only player by at least 1.5 | +2.759 | yes |
| 3 | Always stay earns -3 or worse | -3.814 | yes |
| 4a | In at least 30% of rooms the two choices differ by less than one ante | 43.6% | yes |
| 4b | The optimal choice differs from "stay unless a ghost above 40 holds" in at least 20% of rooms | 20.3% | yes |
| 5a | The optimal believer's call is exact in at least 8% of nights | 8.4% | yes |
| 5b | ... and within 4 in at least 50% | 52.9% | yes |
| 6 | At least one ghost bolts in at least 60% of rooms | 61.7% | yes |
| 1b | Optimal play that never lets a night expire also earns between -0.5 and 0 | -0.382 | yes |

Reproduce (Node 22.18 or later, no install needed):

```
cd packages/solver
npm run solve                    # this table, about 20 s; exits 0 when every target is met
npm run solve -- --expiry-none   # the same under the earlier expiry rule: target 1 fails
npm run press                    # the PRESS verdict, about 7 minutes
npm test                         # the solver against brute force on tiny Nights
```
