# The Duel: solved, and the constants it needs

The solver plays the two-seat Duel of `docs/DUEL.md` exactly. A value sums over all 4,096 pairs of numbers and every history; nothing is sampled. The model is written from `docs/DUEL.md` alone. It does not import the engine (`packages/rules/src/duel.ts`). One separate test compares the two settlement rules at the end (see "Cross-check against the engine"). The solver's own tests check it against brute force on tiny Duels (see "Tests").

## Verdict

**The v1 constants are degenerate.** In equilibrium every seat stays in laps 0 and 1 whatever it sees. Always stay loses only 0.45 chips a match, and the glance is worth buying in every match. v1 meets 2 of the 7 targets.

**Recommended constants**, which meet all 7:

| Name | v1 | Recommended |
|---|---|---|
| `ANTE` | 1, 2, 4 | **1, 1, 5** |
| `STAY` | 1, 2, 4 | **2, 2, 8** |
| `GLANCE_COST` | 1 | **4** |
| `GLANCE_LINE` | 32 (raw) | 32 (raw) |
| `CALL_ANTE` | 1 | 1 |
| `ESCROW` | 16 | **24** |

In words: two cheap laps where staying costs twice the ante, then one big lap. The glance costs 4.

`ESCROW` = 1 + 1 + 5 + 2 + 2 + 8 + 4 + 1 = 24. `MAX_OWED` = `MAX_SEATS * ESCROW` = 96, which still fits a `euint8` (and a `uint8`). The bound line of `docs/DUEL.md` ("at most 64") becomes "at most 96".

The same values for `contracts/contracts/DuelRules.sol`:

```solidity
uint8 internal constant ANTE_0 = 1;
uint8 internal constant ANTE_1 = 1;
uint8 internal constant ANTE_2 = 5;
uint8 internal constant STAY_0 = 2;
uint8 internal constant STAY_1 = 2;
uint8 internal constant STAY_2 = 8;
uint8 internal constant GLANCE_COST = 4;
uint8 internal constant GLANCE_LINE = 32;
uint8 internal constant CALL_ANTE = 1;
// ESCROW = 24 and MAX_OWED = 96 follow from these.
```

And for `packages/rules/src/duel.ts`:

```ts
ante: [1, 1, 5], stay: [2, 2, 8],
glanceCost: 4, glanceLine: 32, callAnte: 1, escrow: 24,

export const DUEL_BOT = { stayAtOrBelow: [58, 61, 34] };  // raw; the bot calls 31
```

**The practice bot:** stay iff the number seen is at or below **58, 61, 34** (raw) in laps 0, 1 and 2, and call 31. Against the equilibrium the bot makes +0.042 chips a match. Reading it pays: a best response to the bot wins 1.015 chips a match, and the simple reader wins 0.445. The obvious plays do not pay: always stay loses 1.140 and always pass loses 4.852. An equilibrium player makes -0.042 against it, because the bot's fixed call of 31 does slightly better than the model's median call (finding 4).

## Findings first

**1. v1: the early laps are not decisions.** Under v1 the equilibrium is pure. It stays in laps 0 and 1 whatever it sees, and in lap 2 it stays iff the number seen is at most 43 (raw 42). The bot fit (63, 63, 42) breaks even against it. The best number-ignoring strategy is always stay, at -0.451.

**2. v1: the glance is underpriced.** At a cost of 1 it is worth 1.699 chips a match to a best responder. The responder glances in 100% of matches, and glancing at the start of lap 0 every time gets 1.698. At a cost of 4 the glance pays in 75% of matches. Glancing when it pays beats always glancing by 0.225 chips a match, and never glancing by 1.335.

**3. What the recommended set changes.** In laps 0 and 1 a STAY now puts in 2 chips on top of an ante of 1 (v1: 1 on 1, then 2 on 2). A PASS gives up only the ante. The choices in those laps become close, and the number seen moves them. Lap 2 holds most of the money (an ante of 5 and a stay of 8), so always stay is expensive. Under the recommended set the equilibrium stays in about 92% of early decisions, but its chance to stay changes by 99 points (lap 0) and 90 points (lap 1) with the number seen. The search found the set; this explanation fits its numbers but was not tested separately.

**4. The call is a model choice, and the targets do not rest on it.** The call is sent with lap 2, so it can use laps 0 and 1 only. The model calls the lower median of the seat's belief about its own number. That call is predictable: the opponent sees your number, knows the public history, and can work out your call. A best response that picks its own call to beat it wins 1.000 chips a match. Even a responder whose only change is to always call 31 wins 0.049, more than the 0.002 gap of the median. Mixed, strategic calls were not solved. As a check, every target was measured again with every call fixed at 31 for both seats (`--blind-calls`). All 7 are still met (see "With every call fixed at 31").

**5. The early laps are mostly STAY, and that is fine.** Forcing the equilibrium to stay whatever it sees in lap 0 costs it 0.003 chips a match. A best response then wins 0.234 against it. The early laps carry little money, but reading in them is not free to skip.

**6. Party tables: neither always stay nor always pass is dominant. But the two-seat bot is weak there.** At 3 and 4 seats, against players of the bot's thresholds and against the best thresholds against those, some threshold rule always beats both always stay and always pass. Always stay still scores +2.0 points a table (3 seats) and +7.3 (4 seats) against the two-seat bot thresholds. A bot meant for party tables should have its own thresholds per seat count. `DUEL_BOT` has a single array in the spec, so this is a spec question, not a solver change.

## Expected chips per match

`npm run duel`, under the recommended constants:

| Strategy | Chips a match against the equilibrium | A best response wins against it |
| --- | --- | --- |
| **equilibrium** | **0.000** | **0.002** |
| always stay | -1.044 | 1.799 |
| always pass | -6.267 | 7.178 |
| stay half the time at random | -3.329 | 3.891 |
| stay in lap 0, then do what the opponent did last | -1.699 | 7.477 |
| best strategy that ignores the number seen | -1.044 |  |
| ... and glances when it pays | -1.014 |  |
| simple reader: stay iff the number seen is 32 or less | -0.568 | 2.730 |
| bot: stay at or below 58, 61, 34 | +0.042 | 1.015 |

The strategies:

- **equilibrium**: the symmetric equilibrium below. "A best response wins against it" is its exploitability.
- **always stay**, **always pass**, **stay half the time at random**, **stay in lap 0, then do what the opponent did last**: as named.
- **best strategy that ignores the number seen**: the exact best response among all strategies whose choices depend only on the lap and the public history. It is always stay here. "... and glances when it pays" may also buy the glance and use its bit.
- **simple reader**: stay iff the number seen is at most 32 (raw 31), in every lap.
- **bot**: the practice bot.

All of these call the way the equilibrium does (the median of the belief, from the public history). The bot calls 31. Every best response calls the median too, except in "Outside the model".

## The equilibrium

CFR+ in self-play over every behavioural STAY rule: one STAY probability for each lap, each history of both seats' earlier choices and each number seen. It took 4,000 iterations, and a best response wins 0.002 chips a match against it. The call tables were settled at that checkpoint.

| Lap | Stays | Sees 1-16 | Sees 17-32 | Sees 33-48 | Sees 49-64 | Spread | Both stay | One stays | Nobody stays | Mixes | Close call |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 91.6% | 100.0% | 88.0% | 93.2% | 85.0% | 99.0% | 83.8% | 15.4% | 0.7% | 26.6% | 62.5% |
| 1 | 92.7% | 100.0% | 90.1% | 93.8% | 87.1% | 90.3% | 85.5% | 14.4% | 0.0% | 14.2% | 51.8% |
| 2 | 57.8% | 100.0% | 100.0% | 29.1% | 2.2% | 100.0% | 33.4% | 48.9% | 17.7% | 4.1% | 65.4% |

The numbers in the column titles are shown numbers (raw + 1). "Spread" is how far the chance to stay moves with the number seen (the highest minus the lowest). "Close call" is the share of decisions, weighted by how often they are reached, where the two choices' values for the rest of the match are less than that lap's ante apart.

What the rule looks like, in shown numbers:

- **Lap 0**: always stays on 1 to 27 and mixes on 28 to 36. It stays on 37 to 62 (at least 75% of the time on each) and passes on 63 and 64. Higher numbers win, so a pass on a high number would tell the opponent that its own number is high. Staying there hides that.
- **Lap 1** after both stayed: stays on everything but 63 and 64. After "I passed, you stayed" it mixes over most numbers.
- **Lap 2** after both stayed twice: stays iff the number seen is at most 36. After other histories it stays on the low numbers and mixes over a long tail.
- **Calls** (raw): 30 after both stayed twice, 37 after both passed twice, 34 or 35 after mixed histories.

## The glance

The glance is an option of a best responder. The equilibrium was solved without it and does not react to it.

| Player against the equilibrium | Chips a match | Glances in |
| --- | --- | --- |
| best response, never glances | 0.002 | 0% |
| best response, always glances at the start of lap 0 | 1.112 | 100% |
| best response, glances when it pays | 1.337 | 75.3% (lap 0: 51.6%, lap 1: 22.2%, lap 2: 1.5%) |
| best strategy that ignores the number seen, never glances | -1.044 | 0% |
| ... glances when it pays | -1.014 | 8.4% |

- **Its value**: 1.335 chips a match to a best responder (1.337 against 0.002), after its cost of 4.
- **How often it pays**: in 75.3% of matches. Most buy it at the start (51.6%); 22.2% buy it at the start of lap 1, after seeing lap 0.
- **Neither always nor never is dominant**: glancing when it pays beats always glancing by 0.225 chips a match, and never glancing by 1.335.

Under v1 (cost 1) the same table reads 0.000, 1.698 and 1.699, and the glance is bought in 100% of matches. Always glancing is then the best play.

## Show, qualitatively

A Show gives a seat its own number for free. At a two-seat table it only helps the seat that receives it. The game is zero-sum, so the shower loses what the receiver gains. A best responder that knows its own number from lap 0 wins 4.696 chips a match against the equilibrium. A receiver also knows each showdown's outcome and can call its number exactly. So a two-seat player should never show. A Show is public, so both seats know that the receiver knows.

The bot is not affected: its rule uses only the number it sees. At party tables a Show helps one seat against all the others, the shower included, so it is a way to choose who wins rather than to win. The solver does not model Show beyond the "knows its own number" bound above.

## The early laps

| The equilibrium, made to stay whatever it sees in | Chips a match against the equilibrium | A best response wins against it |
| --- | --- | --- |
| lap 0 | -0.003 | 0.234 |
| lap 1 | -0.008 | 0.095 |
| lap 0 and lap 1 | -0.013 | 0.108 |

Everything else about the equilibrium is unchanged, including its trained replies. Under v1 every entry is 0.000: always staying early is exactly the equilibrium there.

## Outside the model

- A best response that also picks its call to beat the opponent's predictable median call wins 1.000 chips a match (0.566 under v1).
- A best response that always calls 31 instead of the median wins 0.049. With the median it wins 0.002.
- A best response that knows its own number from lap 0, as after a Show, wins 4.696 (3.657 under v1).

## The practice bot

The bot plays history-free thresholds: stay iff the number seen is at or below T[lap], and call 31. The fit tries all 2^3 sequences of choices for each number seen, values each against the equilibrium, then tries every threshold triple. The best is 58, 61, 34 (raw).

| Strategy | Chips a match against the bot |
| --- | --- |
| equilibrium | -0.042 |
| always stay | -1.140 |
| always pass | -4.852 |
| simple reader: stay iff the number seen is 32 or less | +0.445 |
| best response to the bot | +1.015 |

The bot is beatable by reading it, but not trivially. The best response to it wins about one chip a match. The simple reader, which needs no model of the bot, wins 0.445. Both fixed plays lose.

The engine's placeholder is `DUEL_BOT.stayAtOrBelow = [31, 27, 23]`. Under the recommended constants it loses 1.008 chips a match against the equilibrium, and a best response to it wins 3.149. It passes far too often in the early laps, where the equilibrium stays about 92% of the time. Under other solver settings the fit moves by at most 2 (58 to 60, 61 to 62, and 34; see "Robustness"). 58, 61, 34 comes from the default settings.

## Party tables (points)

The other seats play history-free thresholds (stay iff the highest number they see is at or below T[lap]). Seat 0 plays any fixed sequence of choices for each highest number it sees, which covers always stay, always pass and every threshold rule. Each seat calls the lower middle of the numbers consistent with what the others did in laps 0 and 1. Exact over every tuple of numbers.

| Seats | Other seats stay at or below | Always stay | Always pass | Same thresholds | Best thresholds | Best value |
| --- | --- | --- | --- | --- | --- | --- |
| 3 | 58, 61, 34 | 2.011 | -3.577 | 0.000 | 45, 48, 63 | 2.913 |
| 3 | 45, 48, 63 | 0.139 | -6.769 | 0.000 | 36, 63, 50 | 2.101 |
| 4 | 58, 61, 34 | 7.300 | -2.590 | 0.000 | 48, 52, 63 | 8.289 |
| 4 | 48, 52, 63 | 0.578 | -6.724 | 0.000 | 40, 63, 53 | 2.554 |

At every table checked, a threshold rule beats both always stay and always pass, so neither is dominant. `npm run duel` exits non-zero if that ever fails. Iterated best responses among thresholds cycled at 3 seats, so no symmetric threshold profile was found to recommend for party bots. Under v1 the pattern is the same (always stay +0.834 and +3.584 against the v1 bot, still below the best threshold).

## Targets

| # | Target | Goal (as measured) | v1 | Recommended | Met |
| --- | --- | --- | --- | --- | --- |
| T1 | Reading matters | the best strategy that ignores the number it sees (it may read the history and glance) loses at least 0.5 chips a match | -0.398 | -1.014 | yes |
| T2a | Always stay costs | always stay loses at least 1 chip a match | -0.451 | -1.044 | yes |
| T2b | Always pass costs | always pass loses at least 1 chip a match | -6.614 | -6.267 | yes |
| T3 | The number seen matters in every lap | in every lap the equilibrium's chance to stay moves by at least 50 points with the number seen | 0.0% | 90.3% | yes |
| T4 | Decisions are real | in at least 25% of decisions the two choices are less than one ante apart | 43.2% | 59.9% | yes |
| T5a | The glance is situational: how often | the best responder glances in 10% to 90% of matches | 100.0% | 75.3% | yes |
| T5b | The glance is situational: neither always nor never | glancing when it pays beats both always glancing (lap 0) and never glancing by at least 0.05 chips a match | 0.001 | 0.225 | yes |

v1 meets 2 of 7 (T2b, T4). The recommended set meets 7 of 7.

Measurement notes:

- **T1** is measured on the exact best number-ignoring strategy, so every number-ignoring strategy loses at least that much.
- **T3** reads "depends on the number seen" as a spread of at least 50 points. The threshold is the solver's choice; the brief gave none. The smallest spread is lap 1's, 90.3%.
- **T4** is the average over the three laps of the "Close call" column. Each lap uses its own ante (1, 1 and 5).
- **T5a and T5b** turn "report the glance and whether always or never glancing is dominant" into numbers. The bounds are the solver's choice.

## With every call fixed at 31

`npm run duel -- --blind-calls` fixes every call at 31 for every seat: in the equilibrium, the reference strategies and every best response. It is a check that the verdict does not depend on the median-call model.

| Target | Measured | Met |
| --- | --- | --- |
| T1 | -1.013 | yes |
| T2a | -1.013 | yes |
| T2b | -6.362 | yes |
| T3 | 75.9% | yes |
| T4 | 68.3% | yes |
| T5a | 51.3% | yes |
| T5b | 0.499 | yes |

Exploitability 0.002. The bot fit there would be 59, 59, 35.

## Robustness

The same recommended constants under other solver settings: how often the call tables are refreshed (period), when to stop (tolerance, in chips a match), and the iteration cap.

| Solver setting | Exploitability | T1 | T2a | T2b | T3 | T4 | T5a | T5b | Bot |
|---|---|---|---|---|---|---|---|---|---|
| default: period 20, tolerance 0.01 | 0.0018 | -1.014 | -1.044 | -6.267 | 90.3% | 59.9% | 75.3% | 0.225 | 58, 61, 34 |
| period 10, tolerance 0.004 | 0.0036 | -1.035 | -1.035 | -6.346 | 87.5% | 63.3% | 63.2% | 0.206 | 60, 62, 34 |
| period 40, tolerance 0.004 | 0.0026 | -1.015 | -1.044 | -6.287 | 90.4% | 58.3% | 76.6% | 0.223 | 58, 61, 34 |
| period 7, tolerance 0.01 | 0.0070 | -1.032 | -1.038 | -6.343 | 88.9% | 62.7% | 63.3% | 0.219 | 58, 62, 34 |
| period 7, tolerance 0.002 | 0.0045 | -1.031 | -1.031 | -6.397 | 86.8% | 63.5% | 63.6% | 0.203 | 59, 62, 34 |
| period 20, tolerance 0.001 | 0.0018 | -1.014 | -1.044 | -6.267 | 90.3% | 59.9% | 75.3% | 0.225 | 58, 61, 34 |

All 7 targets are met in every row. The last row ran to its cap of 120,000 iterations without going below 0.0018, so it kept the same checkpoint as the default.

**Margins.** T2a is the thin one: always stay loses 1.031 to 1.044 against a goal of 1. Every value is exact for the equilibrium found, so a met target is met. But a later change to any rule or constant must be solved again (`npm run duel` exits non-zero if a target slips).

### The runner-up

ANTE 1, 1, 3; STAY 5, 2, 7; GLANCE_COST 4 (ESCROW 24) also meets all 7 with the median call:

| Calls | Exploitability | T1 | T2a | T2b | T3 | T4 | T5a | T5b | Bot |
|---|---|---|---|---|---|---|---|---|---|
| median | 0.0087 | -0.665 | -1.050 | -3.970 | 67.9% | 64.9% | 62.6% | 0.331 | 47, 60, 31 |
| fixed at 31 | 0.0023 | **-0.426** | **-0.729** | -4.818 | 58.2% | 73.9% | 48.0% | 0.356 | 38, 59, 36 |

It misses T1 and T2a once the calls are fixed, so its verdict depends on the call model. The recommended set does not. The recommended set is also closer to v1: its antes and stays change by 7 in total against 9 (both raise the glance cost by 3).

## How the constants were found

1. **v1 first.** v1 met 2 targets, and T2a and T5 were far off. Search 1 showed T2a to be the binding target.
2. **Search 1** (`npm run duel-search -- --workers 7`): every stay from 1 to 8 in each lap, with antes 1,1,1; 1,1,2; 1,2,2; 1,2,3; 1,2,4; 2,2,2; 1,1,3. Every glance cost from 1 to 8 at line 32, under an escrow cap of 24. That is 2,672 structures and 12,236 rule sets, in 919 s. Each structure is solved once, because the equilibrium does not depend on the glance; every glance cost is then priced against it. Only one structure met all seven: 1, 1, 3 / 5, 2, 7 with a glance of 4. Most of the near misses missed T2a: always stay lost 0.8 to 1.0.
3. **Search 2** (`npm run duel-search -- --antes "1,1,4;1,1,5;2,1,3;2,1,4;2,2,4" --costs 3,4,5 --workers 5 --top 30`): a bigger last lap. That is 1,328 structures and 3,278 rule sets, in 342 s. Five sets met all seven: 1, 1, 5 / 2, 2, 8 with a glance of 3 (escrow 23, but T5a at 90%, the edge of its band) or 4 (escrow 24); 1, 1, 4 / 2, 2, 8 with a glance of 4 or 5; and 1, 1, 5 / 2, 3, 8 with a glance of 3.
4. **Robustness.** The finalists were solved again under several solver settings with the final code. 1, 1, 5 / 2, 2, 8 with a glance of 4 met all seven in every setting (the table above). 1, 1, 4 / 2, 2, 8 did not: its T3 fell to 0.13 in one setting. 1, 1, 3 / 2, 5, 7 also failed T3 in some settings. 1, 1, 3 / 5, 2, 7 failed under fixed calls (the runner-up above).

Search 1 ran on an earlier build of the solver, before its last convergence fixes. Its numbers can differ from the final code in the second decimal (for the runner-up: exploitability 0.023 then, 0.009 now). Search 2 matches the final code to the precision printed.

## Method

**The model.** Two seats. Numbers are uniform raw 0 to 63 and independent. Each seat sees the other's number, never its own. There are three laps of simultaneous STAY or PASS, and after each lap both seats see both choices. Settlement follows "Settlement, exactly" of `docs/DUEL.md` with one change: a split pot is divided exactly in half instead of giving the odd chip to seat 0. That is the exact expectation for a player who sits in either seat with equal chance, and it keeps the game symmetric. The tests check it against the integer rule. The call goes in with the last lap, so it can use laps 0 and 1 only. The model's call is the lower median of the seat's belief about its own number. That belief comes from the opponent's choices under the opponent's strategy, plus the glance bit if the seat glanced.

**Strategies.** Every behavioural STAY rule: a STAY probability for each lap, each history of both seats' earlier choices and each number seen. That is 21 × 64 = 1,344 decisions a seat. It holds every per-lap threshold, every threshold that depends on what either seat did earlier, and every mixture of them.

**The equilibrium.** CFR+ (regret matching+ with linear averaging) in symmetric self-play: both seats share one strategy, updated from one seat's counterfactual values. The call depends on the strategy, so both seats' call tables are refreshed from the average strategy every 20 iterations. Freezing the call table does not work: each seat learns to steer the history so that the other's fixed call misses. On one structure only 40% of the calls still matched the medians afterwards, and a responder calling the median won 0.12 chips a match. The solver checks the exploitability every 2,000 iterations. It stops when a best response wins at most 0.01 chips a match, or after 40,000 iterations, and keeps the least exploitable checkpoint. The exploitability is the larger of two best responses: one calling the median of its own belief, one calling from the equilibrium's table.

**Best responses.** Exact, by backward induction over the responder's information sets: lap, history, number seen, and the glance bit once bought. Variants are: blind (choices may not depend on the number seen); with the glance (bought at the start of any lap when it pays, or always at lap 0); with the best call instead of the median; with a fixed call table; knowing its own number from lap 0; and with stays forced in given laps.

**The glance and Show are options, not part of the equilibrium.** The equilibrium is solved without them and does not react to them. A glance, or a Show, is valued as an option for a best responder against that fixed equilibrium.

**Party tables** are solved exactly against threshold players, by enumerating sorted tuples of the other seats' numbers with their multiplicities. Calls use interval inference, as described in "Party tables" above.

## Cross-check against the engine

`test/duel-engine.test.ts` imports the engine's `settleDuel` (`packages/rules/src/duel.ts`, read only) and compares it with the independent brute-force settlement (`test/duel-brute.ts`). It uses 4,000 random tables of 2 to 4 seats, with random stays, calls and glances. Every seat plays every lap, so a missing play is not covered. It runs under the engine's `DUEL` constants and under a rule set where every constant differs. Both pass, so the engine and the solver settle the same way. Nothing else in the solver imports the engine.

## Reproduce

Node 22.18 or later runs the TypeScript directly; nothing to install. From `packages/solver`:

| Command | What it does | Time measured here |
|---|---|---|
| `npm run duel` | every table above under the recommended constants; exit code 0 when every target is met and no party table has a dominant fixed play | 9 s (the solve under 1 s, the party tables the rest) |
| `npm run duel -- --v1` | the same under v1; exits 1 (2 of 7) | about 9 s |
| `npm run duel -- --blind-calls` | every call fixed at 31 | about 9 s |
| `npm run duel -- --rules '{"ante":[1,1,3],"stay":[5,2,7]}'` | any other constants (merged over the recommended set) | about 9 s |
| `npm run duel -- --json` / `--no-party` | as JSON / without the party tables | |
| `npm run duel -- --period 40 --tolerance 0.004 --max-iterations 60000` | other solver settings | the solve takes 1 to 13 s; the party tables add about 8 s |
| `npm run duel-search -- ...` | the searches above | 919 s and 342 s |
| `npm test` | all solver tests (Night and Duel) | 12 s |
| `npm install && npm run typecheck` | strict TypeScript over the solver, its tests and the rules engine | seconds (run here with the app's TypeScript and `@types/node`, without installing) |

## Tests

`packages/solver/test`: 71 tests, of which 34 are for the Duel (37 for the Night, unchanged).

- **Brute force** (`duel-brute.ts`) shares no code with the solver. It settles a table with the integer rule of `docs/DUEL.md` for any seat count (odd chip to the lowest seat in the split) and averages over seat order. It lists every pair of numbers and every history, and finds best responses by backward induction over explicit information sets, kept as lists of particles.
- `duel.test.ts` (32 tests):
  - settlement against the integer rule, with conservation and bounds;
  - on two tiny Duels (6 numbers and 3 laps; 5 numbers and 2 laps), the solver must match brute force to 1e-9 for:
    - the value of strategy pairs;
    - nine best-response variants: plain, blind, with the glance (when it pays, and always at lap 0), blind with the glance, the best call, knowing its own number, a forced lap-0 stay and a forced last-lap pass;
    - the best response to a fixed call table;
    - the CFR equilibrium's exploitability;
    - the bot fit, against an exhaustive search over thresholds;
    - the lap profile;
  - party tables at 3 and 4 seats against a brute force over all permutations.
- `duel-engine.test.ts` (2 tests): the engine cross-check above.

A mutation check: removing the glance cost from the solver's settlement fails 7 of these tests.

## Limits

- The call is modelled as the median of the belief, which is predictable and exploitable by up to 1.0 chips a match. Mixed, strategic calls were not solved. The targets were checked with every call fixed at 31 instead, and all hold.
- The glance and Show are not in the equilibrium. They are priced as options for a best responder against an equilibrium that does not react to them.
- "Close call" (T4) depends on how the equilibrium plays off its own path, which an approximate equilibrium pins down less well. It was 58% to 64% across solver settings.
- T2a has a margin of 0.03 to 0.04 chips a match.
- Party tables are checked against threshold players only, not solved.
