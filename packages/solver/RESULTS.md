# The Night: frozen constants (v1)

The solver plays the Night exactly: it sums over every night a strategy can produce, with the player's exact belief about their own number at every step. Nothing is sampled. Its own tests check it against brute-force enumeration on tiny Nights (see "Tests").

## The constants

| Name | Room 0 | Room 1 | Room 2 |
|---|---|---|---|
| `ANTE` | 1 | 1 | 8 |
| `STAY` | 1 | 1 | 2 |
| `NERVE` of ghost A | 24 | 32 | 40 |
| `NERVE` of ghost B | 56 | 56 | 56 |

`COIN_COUNT` = 4, `CALL_FEE` = 6, `CALL_EXACT` = 12, `CALL_NEAR` = 4, `CALL_NEAR_RANGE` = 4. `ESCROW` = 20, `MAX_OWED` = 54.

In words: two cheap rooms to read the ghosts, then one big room. Ghost A gets braver by 8 each room, ghost B always holds its nerve at 56. The call costs 6: call your number exactly and win 12, within 4 and win 4 back.

The same values for `contracts/contracts/NightRules.sol`:

```solidity
uint8 internal constant ANTE_0 = 1;
uint8 internal constant ANTE_1 = 1;
uint8 internal constant ANTE_2 = 8;
uint8 internal constant STAY_0 = 1;
uint8 internal constant STAY_1 = 1;
uint8 internal constant STAY_2 = 2;
uint8 internal constant NERVE_A_0 = 24;
uint8 internal constant NERVE_A_1 = 32;
uint8 internal constant NERVE_A_2 = 40;
uint8 internal constant NERVE_B_0 = 56;
uint8 internal constant NERVE_B_1 = 56;
uint8 internal constant NERVE_B_2 = 56;
uint8 internal constant COIN_COUNT = 4;
uint8 internal constant CALL_FEE = 6;
uint8 internal constant CALL_EXACT = 12;
uint8 internal constant CALL_NEAR = 4;
uint8 internal constant CALL_NEAR_RANGE = 4;
// ESCROW = 20 and MAX_OWED = 54 follow from these.
```

## Three findings first

**1. The house's edge can only come from the call.** Under these rules a blind STAY breaks even against random ghosts (it wins two antes and the stays one time in three against two holders, and loses its ante and stay otherwise), while a PASS always costs the ante. So the rooms always favour a player who reads. A sweep of 294 structures found no set where optimal play earns less than +0.77 chips a night from the rooms. The sweep used the same constants in every room, all four coin counts, nerves on multiples of 8 and four stake levels. Among those with bolts in at least 60% of rooms (target 6) the floor was +1.5. The call fee is the rake: under the frozen constants the rooms are worth +2.83 a night to the optimal player and the call -3.21.

**2. The earlier expiry rule let a player dodge that rake, so these constants were frozen for one small change to it, which is now the rule (RULES.md "Expiry").** The earlier draft said an expired night "scores as no call (delta 0, no fee)". A player who would PASS room 2 anyway can simply not send the third `act`. After 10 minutes anyone may expire the night, room 2 counts as a PASS (the same chips), and the call fee is never paid. The strongest player does this whenever it pays:

| Expiry rule | Optimal, always acting | Optimal, walking away when it pays | Target 1 |
|---|---|---|---|
| A missing call scores as a **miss** (`-CALL_FEE`), RULES.md now | -0.382 | -0.382 | met |
| A missing call scores **nothing** (the earlier draft) | -0.382 | **+1.581** | missed: the house loses |

No values fix this under the earlier rule. The best the search found keeps these rooms and charges a call fee of 9 (exact 20, near 1 within 4). That puts the walker at -0.080, but every player who acts in every room, which is every player of the app, loses 4.035 chips a night, and always stay loses 7.06. A partial search under the earlier rule (11 seeds, first step, stopped once the pattern was clear) agreed: every candidate with the walker at or below 0 had a call fee of 8 to 12, and players who always act lost 4.0 to 7.1 chips a night. So the change is needed: "a missing call scores as a miss". It is a few lines in four places: "Expiry" in `docs/RULES.md`, `scoreCall` (a null call) in `packages/rules/src/index.ts`, `expire` in `Night.sol`, and "Expiry" in `docs/ARCHITECTURE.md`. With it, walking away is never better than acting: it is a PASS plus a missed call, and a sent call is never worse than a miss. The integration pass made that change in all four places, and in `NightRules.sol` and `INight.sol`; the solver's default is now this rule, and `--expiry-none` weighs the earlier one.

**3. PRESS: DROP.** With PRESS available the optimal player presses in 62% of rooms and wins +6.09 chips a night. It is a dominant move, not a decision. Details below.

## Expected chips per night

With the expiry rule of RULES.md (`npm run solve`):

| Strategy | Chips a night | Room 0 | Room 1 | Room 2 | Call |
| --- | --- | --- | --- | --- | --- |
| **optimal** | **-0.382** | 0.386 | 0.443 | 1.999 | -3.210 |
| optimal, walking away when it pays | -0.382 | 0.386 | 0.443 | 1.999 | -3.210 |
| simple reader | -0.914 | 0.390 | 0.425 | 1.877 | -3.607 |
| best visible-only | -3.141 | 0.403 | 0.321 | 1.447 | -5.313 |
| visible, no inference | -3.303 | 0.383 | 0.288 | 1.339 | -5.313 |
| always stay | -3.814 | 0.217 | 0.108 | 1.173 | -5.312 |
| stay unless a ghost above 40 holds | -3.931 | 0.370 | 0.292 | 0.720 | -5.313 |
| always pass | -15.313 | -1.000 | -1.000 | -8.000 | -5.313 |

Under the earlier expiry rule (`npm run solve -- --expiry-none`) every row is the same except "optimal, walking away when it pays": +1.581 (rooms 0.388, 0.448, 1.853; call -1.108).

The strategies:

- **optimal**: the best choice at every spot under the exact belief, and the call the belief makes most valuable.
- **optimal, walking away when it pays**: the same, but stops acting and lets the night expire whenever that is worth more. Expiry is in the rules, so this is the strongest player the house faces.
- **simple reader**: keeps only what is certain (the range of numbers still possible), treats every number in it as equally likely, picks the choice that pays more in this room, and calls the middle of the range.
- **best visible-only**: sees which ghosts are still at the table and their numbers, but never reads why a ghost bolted or held and never uses a room result. It makes the best choice on average for each (room, holders, highest holder) and calls blind (shown 32). Because such a player's rooms do not affect one another, "best on average per table" is the exact optimum of that class.
- **visible, no inference**: the same information, but treats its own number as uniform and stays when that pays more.
- **always stay**, **always pass**, **stay unless a ghost above 40 holds**: as named, each with the blind call.

## Targets

| # | Target | Measured | Met |
| --- | --- | --- | --- |
| 1 | Optimal play (walking away when that pays) earns between -0.5 and 0 chips a night | -0.382 | yes |
| 2 | Optimal beats the best visible-only player by at least 1.5 chips a night | +2.759 | yes |
| 3 | Always stay earns -3 or worse | -3.814 | yes |
| 4a | In at least 30% of rooms the two choices are worth less than one ante apart | 43.6% | yes |
| 4b | The optimal choice differs from "stay unless a ghost above 40 holds" in at least 20% of rooms | 20.3% | yes |
| 5a | The optimal believer's call is exact in at least 8% of nights | 8.4% | yes |
| 5b | ... and within 4 in at least 50% | 52.9% | yes |
| 6 | At least one ghost bolts in at least 60% of rooms | 61.7% | yes |
| 1b | Optimal play that never lets a night expire also earns between -0.5 and 0 | -0.382 | yes |

Every target is met under the expiry rule of RULES.md. Under the earlier rule, target 1 is missed by 1.581 chips and everything else is unchanged. Target 1b is not in the brief: it was added (at the lowest priority) so that ordinary players, who always act, are held to the same band as the strongest one.

Measurement notes:

- Target 1 is measured on the walking player, the true optimum under the rules.
- Targets 4, 5 and 6 are measured along the optimal player's own nights.
- "Close" in 4a is a gap of less than that room's ante between the two choices' full values (this room and the rest of the night) under the belief at that moment.

The optimal player's rooms:

| Room | A ghost bolts | Stays | Won | Tied | Lost | Passed | Close call | Off the rule of thumb | Chips |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 69.8% | 79.5% | 44.3% | 0.9% | 34.3% | 20.5% | 40.1% | 21.4% | 0.386 |
| 1 | 62.4% | 64.7% | 41.9% | 1.0% | 21.8% | 35.3% | 32.7% | 20.6% | 0.443 |
| 2 | 52.8% | 54.6% | 39.2% | 1.0% | 14.5% | 45.4% | 58.2% | 19.0% | 1.999 |

### Margins, and the sets that nearly won

Targets 4b (20.3% against 20%), 5a (8.4% against 8%) and 6 (61.7% against 60%) are met with little room. Every value is exact, so a met target is met. But a later change to any rule or constant must be re-solved (`npm run solve` exits non-zero if a target slips).

Other verified sets that meet all nine, for reference (4 coins unless noted; call written fee/exact/near/range):

| Antes | Stays | Nerve A | Nerve B | Call | 1 | 2 | 3 | 4a | 4b | 5a | 5b | 6 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1, 1, 6 | 1, 1, 2 | 24, 32, 40 | 56, 56, 56 | 5/12/3/4 | -0.193 | 2.417 | -3.325 | 44.3% | 20.2% | 8.4% | 52.8% | 61.7% |
| 1, 1, 6 | 1, 1, 2 | 24, 24, 32 | 56, 56, 56 | 6/12/4/4 | -0.307 | 2.606 | -3.555 | 42.4% | 20.6% | 8.1% | 50.6% | 67.4% |
| 1, 1, 6 | 1, 1, 2 | 24, 24, 32 | 60, 56, 56 | 6/12/4/4 | -0.263 | 2.695 | -3.581 | 40.6% | 22.0% | 9.1% | 50.5% | 66.5% |
| 1, 1, 6 (16 coins) | 1, 1, 2 | 24, 24, 32 | 60, 56, 56 | 6/12/2/4 | -0.326 | 2.055 | -3.186 | 44.1% | 20.6% | 9.5% | 52.2% | 80.0% |

The frozen set was preferred for its round numbers (antes 1, 1, 8; nerves on multiples of 8 rising by the same step; `ESCROW` 20; a near call wins 4). It also keeps 4-sided coins, so the coin rule, `docs/ARCHITECTURE.md` and the independent checker need no change there, and it has wider margins on targets 2 and 3 than the cheaper sets.

## PRESS: DROP

`npm run press`, with PRESS played exactly as RULES.md describes it. Under the earlier expiry rule (`--expiry-none`) the verdict is the same (DROP, +6.09 acting and +7.02 walking). A press puts `2 * STAY` at risk and re-tests each holding ghost with its nerve lowered by `PRESS_DROP` and a fresh coin. Ghosts that bolt from the press leave their ante and stay; ghosts still holding match the press. The player sees which ghosts bolted.

| Chips a night | Without PRESS | With PRESS (drop 16) | With PRESS (drop 8) |
| --- | --- | --- | --- |
| optimal | -0.382 | **+6.092** | +3.758 |
| best visible-only | -3.141 | +2.685 | -0.574 |
| always stay | -3.814 | -3.814 | -3.814 |

| Test | Drop 16 | Drop 8 | Passes |
| --- | --- | --- | --- |
| The optimal player presses in at least 10% of rooms | 61.9% | 52.2% | yes |
| Real bluffs: at least a quarter of presses are made when a STAY would more likely lose | 59.0% of presses (36.5% of rooms) | 50.4% (26.3%) | yes |
| Every target met without PRESS is still met | loses 1 and 1b | loses 1 and 1b | **no** |

Verdict: **DROP**. PRESS is used constantly and mostly as a bluff, but that is because it is too strong, not because it is a close call. A lowered nerve makes a holding ghost bolt whenever it sees the other ghost's number, so a press usually clears the table whatever the player wears. The optimal player then wins 6 chips a night and the house loses. A smaller drop (8) still gives the player +3.76. Making PRESS fair would take a new structural rule (for example, the press bolt testing the player's number alone), which is outside this freeze. ESCROW with PRESS would have been 24. Nothing about PRESS is in the engine.

## How the constants were found

1. **Landscape**: the grid above, which showed that the call is the only rake. That made targets 1, 2, 3 and 5 questions about the call, and 4 and 6 questions about the rooms.
2. **Search** (`npm run search`): a hill climb over room structures, from up to 11 seeds in parallel on worker threads.
   - Each structure is solved once: the exact optimal player, the best visible-only player, always stay, and every belief the optimal player can hold at the call, with what each last-room spot is worth above walking away.
   - Every call in a menu (exact 4 to 48, near 0 to 8, range 1 to 4, fee 1 to 12) is then priced against those beliefs, with the walk-away gain.
   - One move changes one value: the coin count, one ante or stay, one nerve by 4, or one ghost's three nerves together.
   - The best structures are solved again with their own call, then verified exactly and ranked: most targets met, then the smallest weighted shortfall (earlier targets weigh more), then the simplest numbers.
   - Under the expiry rule now in RULES.md (then a proposal, run as `--expiry-miss`), the climb from the seed with antes 1, 1, 8 met every target by its second step. The run was stopped after five rounds (about 45 minutes) once that region was clear; the climbs from the other seeds were still short of one to three targets. Under the earlier rule, no seed came close (finding 2).
3. **Polish**: 36 structures around the winner, including rounder variants, each re-priced and verified exactly. The frozen set and the alternatives above come from this step.

## Reproduce

Node 22.18 or later runs the TypeScript directly; nothing to install except for `typecheck`. From `packages/solver`:

| Command | What it does | Time measured here |
|---|---|---|
| `npm run solve` | the tables above under the expiry rule of RULES.md; exit code 0 when every target is met | 21 s |
| `npm run solve -- --expiry-none` | the same under the earlier expiry rule; exits 1 (target 1) | 21 s |
| `npm run solve -- --json` | the same as JSON | 21 s |
| `npm run press` | the PRESS verdict (`--drop 8` for another drop) | 7 min |
| `npm run search -- --seeds 1,2,4,6,8,9,10,11` | the search as run; `--quick`, `--steps N`, `--top N`, `--workers N` narrow it | about 45 min for five rounds on 9 workers |
| `npm test` | the solver against brute force, and PRESS by hand | 3 min |
| `npm install && npm run typecheck` | strict TypeScript over the solver and the rules engine | seconds |

The times were measured on a 10-core Mac under heavy load from unrelated work (load average about 50), so expect them to be shorter.

## Tests

`packages/solver/test` (34 tests):

- **Brute force** (`brute.ts`) shares nothing with the solver but the rules engine. It lists every hidden world of a tiny Night: every own number, every ghost number and every coin value, not coin classes. It plays them by backward induction over the player's information sets.
- On three tiny rule sets (3 or 4 numbers, 2 or 3 rooms, 2- or 4-sided coins, one with a free call) the solver must match it to 1e-9 for:
  - the value of optimal play, walking play, always stay and always pass;
  - the chance of an exact and a close call;
  - per room: the bolt rate, the stay rate, the walk-away rate and the close-call rate.
- Under the expiry rule of RULES.md, walking away never pays, and brute force agrees; under the earlier rule the solver still matches brute force.
- The optimal player beats every other strategy; the best visible-only player beats every threshold rule.
- On the real Night, playing a night move by move with `decide` and `update` keeps the true number inside the belief.
- PRESS: hand-checked rooms (both ghosts bolt from the press, one still holds, a loss, a tie keeps the carry, a ghost that bolted at the deal is not re-tested). Also: a press that can bolt nobody is valued exactly as a STAY at double stakes, and a third choice never lowers the optimal value.

`packages/rules/test` (125 tests, `npm test` in `packages/rules`, about 50 s):

- every row of the room table in every room, for the frozen rules and for a rule set whose constants all differ;
- the room against the encrypted formulas of `docs/ARCHITECTURE.md` for every room, number, pair of ghosts, pair of coins and choice;
- the call table, carry, expiry at each room, the escrow and `MAX_OWED` bounds over 20,000 random nights, and range checks;
- `observe()`, and `belief()` against brute-force enumeration of whole nights. With 4-sided coins that covers every stage of a night; a larger frozen coin count would be checked on every stage that fits the enumeration budget, plus whole nights at 4 coins.
