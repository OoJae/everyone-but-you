# Independent check of the rules engine and the solver

A second implementation of the Night, written from `docs/RULES.md` alone. It is used to test the rules engine (`packages/rules`) and the solver's published figures (`packages/solver/RESULTS.md`). Nothing here imports the solver. The engine is imported only as the thing under test.

This project is not audited, endorsed or operated by Zama. Use at your own risk.

## How independent it is

- `spec-night.ts` was written from `docs/RULES.md` (and `docs/ARCHITECTURE.md` for which rooms an expired night has dealt) before reading any engine or solver source.
- `optimal.ts` was written without reading the solver's source. It uses its own method: a backward induction over a compact belief state, described at the top of the file.
- The only inputs taken from the solver are the figures in `RESULTS.md` and its descriptions of the named strategies, so the two could be compared.

## Run

Node 22.18 or later. Nothing to install. From the repository root:

| Command | What it does | Time here |
|---|---|---|
| `node packages/solver/check/diff.ts` | Differential test. 300,000 nights through the simulator and the engine's `settleNight` and `replayNight`, with an expired night's missing call scored as a miss (RULES.md "Expiry"). It compares every field, then `observe()` and `belief()`, then every room exhaustively, then the mutants. Exits 1 on any mismatch. | 8 to 32 s |
| `node packages/solver/check/diff.ts --expiry no-call` | The same against the earlier expiry rule (a missing call scored as nothing). The engine no longer implements it, so this now reports mismatches on expired nights by design. | 8 to 32 s |
| `node packages/solver/check/estimate.ts --nights 16000000` | Expected chips a night by simulation, with 95% intervals, compared with RESULTS.md. Also gives the exact figures and recomputes the nine targets. | 4 min on 8 workers |
| `node packages/solver/check/optimal.ts` | The exact optimum only: always acting, walking with a missing call scored as a miss, and walking under the rule as written. | 15 to 23 s |
| `node --test "packages/solver/check/*.test.ts"` | The checker's own tests: rows worked by hand, a 30,000-night differential run and the optimum against RESULTS.md. | 15 to 37 s |

Times were measured on a 10-core Mac. The ranges reflect how busy the machine was.

Node warns `MODULE_TYPELESS_PACKAGE_JSON` about the engine file, because `packages/rules/package.json` has no `"type"`. The warning is harmless; add `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` after `node` to silence it.

To type-check with a TypeScript and `@types/node` installed elsewhere: `tsc -p packages/solver/check/tsconfig.json`. If `@types/node` is not under `packages/solver`, add `--typeRoots <path>/node_modules/@types`.

## What is compared

`diff.ts`, per night:

- `owed`, `net` and `expired`;
- the call's delta, and whether a call was sent;
- for each room: `dealt`, `expired`, `choice`, `result`, `delta`, carry in, carry out, `boltA`, `boltB`, `holders` and `best`.

How the nights are built:

- Half the nights are fully uniform.
- The other half put the numbers on both sides of every nerve and at the ends of the range. They force ties between the player and a ghost and between the two ghosts, and they put calls at distance 0, 1, 3, 4, 5 and 6 from the number.
- The number of acts is 0 to 3, so a quarter of all nights expire at each room.
- Each expired night is also settled with the undealt rooms given as zeros, and again with the unused draws: `owed` must not change. `replayNight` must refuse both, since it takes only the rooms the contract dealt.

Every fourth night, `observe()` and `normalize(belief())` are compared with the simulator's own posterior, to 1e-12.

Exhaustive rooms cover every room, number, pair of ghost numbers and pair of coins, with both choices and carries of 0, 3 and 6. Each is run through the engine's `resolveRoom` and through ARCHITECTURE.md's encrypted formulas, transcribed literally.

Mutants: the engine is given one wrong constant, or the simulator the other expiry rule. Each mutant must be caught. This shows the comparison can fail.

## Results (December 2026, frozen constants v1)

### Differential test

0 mismatches:

- 25.2M per-night comparisons over 300,000 nights (owed reached both 0 and 54);
- 6.0M belief comparisons;
- 75.5M exhaustive rooms against the engine, and 75.5M against ARCHITECTURE.md's formulas.

All five mutants were caught.

### Expected chips a night

16,000,000 simulated nights per strategy, with 95% intervals. The exact column sums over every number, ghost pair and coin pair; the optimum's exact values come from `optimal.ts`.

| Strategy | Simulated | Exact | RESULTS.md | Inside? |
|---|---|---|---|---|
| always stay, blind call | -3.8091 ± 0.0079 | -3.8142 | -3.814 | yes |
| always pass, blind call | -15.3133 ± 0.0010 | -15.3125 | -15.313 | yes |
| simple reader, as RESULTS.md describes it | -0.9079 ± 0.0080 | | -0.914 | yes |
| optimal, always acting | -0.3760 ± 0.0079 | -0.3823 | -0.382 | yes |
| optimal, walking, under the expiry rule as written | +1.5849 ± 0.0070 | +1.5812 | +1.581 | yes |
| myopic reader (mine), always acting | -0.5150 ± 0.0078 | | | below the optimum, as it must be |
| myopic reader, walking, under the expiry rule as written | +1.4531 ± 0.0068 | | | the house loses even to this simple player |

A 40M-night run without the optimal players gave the same picture: always stay -3.8132 ± 0.0050, simple reader -0.9133 ± 0.0051, myopic reader -0.5190 ± 0.0049.

These match the published figures exactly:

- stay unless a holding ghost is above 40: -3.9306. This needs "above 40" on the shown scale (raw >= 40); raw > 40 gives -3.8213.
- best visible-only: -3.1412.
- visible, no inference: -3.3028.
- bolt rate per room: 69.84%, 62.40% and 52.84%.
- The nine targets, recomputed from `optimal.ts`: target 1 -0.382, target 2 +2.759, target 3 -3.814, 4a 43.6%, 4b 20.3%, 5a 8.4%, 5b 52.9%, target 6 61.7%, 1b -0.382.

## Findings

Both findings below were fixed by the integration pass (December 2026); they are kept here as the record of what this check found.

1. **The specification contradicted itself on expiry, and the engine followed the wrong side.**
   - RULES.md "Expiry" said a missing call scores nothing.
   - RULES.md "Frozen constants" said the constants were frozen for a missing call scoring as a miss.
   - The engine followed "Expiry", as did ARCHITECTURE.md "Expiry" and `INight.sol` `expire`.
   - Under that rule a player who walks away when it pays earns **+1.581 chips a night** (exact, reproduced independently). They walk away in 51.7% of nights, and the house loses.
   - Even the simple myopic walker here earns +1.45.
   - **Fixed:** RULES.md, ARCHITECTURE.md, the engine's `scoreCall`, `NightRules.replay` and `Night.expire` now all score a missing call as a miss (`-CALL_FEE`). `diff.ts` defaults to that rule and reports AGREE.
2. The engine accepted a reveal whose number of deals did not match its number of moves. `owed` was unaffected (checked on 299,286 expired nights), but the per-room breakdown could differ from the contract's `dealt` counter if a caller passed all three deal slots. **Fixed:** `replayNight` now requires exactly `min(moves + 1, 3)` deals; `settleNight` is unchanged.
3. The ambiguities a new reader of RULES.md meets are listed in the report to the lead.
