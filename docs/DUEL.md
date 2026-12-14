# The Duel and the party table

Status: **v1 spec.** The interface (`contracts/contracts/interfaces/IDuel.sol`) and the rules below are fixed.
The constants may be changed only by the solver's verdict (`packages/solver/DUEL-RESULTS.md`), in all three
places at once (see "Where the rules live").

The Night is untouched by everything here: the Duel is a separate contract registered as a second table on
the same `ChipLedger`.

## The rule

Two to four people sit at a table. Each seat's number is on **every other seat's** access list and not on
its own. The same ciphertext decrypts in your opponent's browser and is refused in yours. You read the
others' numbers, they read yours, and you work out your own from what they do.

- **Duel:** two seats, staked in chips (cUSDT) through the `ChipLedger`.
- **Party table:** three or four seats, played for points. No chips move. (Any seat that can read your
  number could tell you outside the game; with stakes on the line that only matters when a third account
  can read it, so stakes exist only at two-seat tables. See "What the access list cannot stop".)

## Constants

These are the solver's values (`packages/solver/DUEL-RESULTS.md`). The first draft (antes and stays 1, 2, 4,
glance 1, escrow 16) was degenerate: in equilibrium both seats stayed in the first two laps whatever they saw,
always staying lost only 0.45 chips a match, and the glance was worth buying every time. Under these values a
player who ignores the number they see loses at least 1 chip a match, always staying loses 1.04 and always
passing 6.27, and the glance is a real decision: it pays in three matches out of four, and buying it only then
beats always buying it by 0.23 chips a match.

| Name | Value | Meaning |
|---|---|---|
| `NUMBER_COUNT` | 64 | Numbers are 1 to 64, stored raw as 0 to 63 (raw + 1 is shown), like the Night |
| `LAP_COUNT` | 3 | Laps per table |
| `MIN_SEATS`, `MAX_SEATS` | 2, 4 | |
| `ANTE` | 1, 1, 5 | Paid by every seat at the start of each lap |
| `STAY` | 2, 2, 8 | Paid by a seat that stays in that lap |
| `GLANCE_COST` | 4 | Paid once, into the pot of the lap that is open |
| `GLANCE_LINE` | 32 (raw) | Glance tells you whether raw >= 32, shown as "33 or higher" |
| `CALL_ANTE` | 1 | Paid by every seat into the call pot after the last lap |
| `ESCROW` | 24 | `sum(ANTE) + sum(STAY) + GLANCE_COST + CALL_ANTE`: the most a seat can put in |
| `LAP_SECONDS` | 600 | After this, anyone may close the open lap |
| `FILL_SECONDS` | 3600 | After this, anyone may cancel a table that is not full |
| `MISSING_CALL` | 255 | The distance given to a seat that sent no call in the last lap |

## A table, step by step

1. **Open.** `open(seats)` with `seats` in 2..4. The opener takes seat 0. On a two-seat table the
   contract escrows `ESCROW` chips from the opener (`ChipLedger.escrow`, which returns an encrypted
   `funded` bit). The table is `Filling` until every seat is taken. Share the invite link
   (`/duel/<id>` on the site).
2. **Sit.** `sit(id)` takes the next seat (escrow again on a two-seat table). An address may be in only
   one table that is not finished (`Filling`, `Playing` or `Settling`), and never twice at one table.
3. **Deal.** The `sit` that fills the table draws every seat's number (`FHE.randEuint8(64)`, raw 0..63)
   **after every stake is locked**, grants each number to every other seat and to the contract, and to
   nobody else. Lap 0 opens; its clock is `LAP_SECONDS`.
4. **Laps.** In each of the three laps every seat sends one `play(stay, call, proof)`: a sealed STAY or PASS
   (`ebool`) and a sealed call (`euint8`, masked to 0..63). The call counts only in the last lap (lap 2);
   in laps 0 and 1 it is ignored and the app sends 0, so every `play` looks the same. A seat's choice is
   readable by the contract only, until the lap closes. `proof` may not be empty (`MissingInputProof`): with
   an empty proof the protocol skips input verification and would take any handle the seat may use, of any
   type, such as another seat's number.
5. **Lap close.** The `play` that completes the lap closes it, or anyone may call `closeLap(id)` once the
   lap clock has run out; a seat that did not play counts as PASS (and, in lap 2, as no call). Closing a lap
   resolves its pot (below) and grants every seat's STAY or PASS for that lap to every seat. Seats learn
   what the others did, and nothing else: the result of a lap where two or more stayed stays sealed until
   the flip. `play` and `glance` name no lap: each counts in the lap that is open when it is mined. Once the
   lap clock has run out, a pending play can be overtaken by someone's `closeLap` and count in the next lap:
   a STAY at that lap's stake, and in lap 2 with the call it carries (0 before lap 2), after which the seat's
   real lap-2 play is refused (`AlreadyPlayed`). An opponent who watches pending transactions can do this on
   purpose. A late glance's cost likewise goes into the next lap's pot. Play before the lap clock runs out.
6. **Glance** (public move, once per seat per table, while a lap is open). `glance()` puts `GLANCE_COST` into
   the open lap's pot and grants the seat one encrypted bit: is my raw number >= `GLANCE_LINE`?
7. **Show** (public move, once per seat per table, while a lap is open). `show(target)` grants seat
   `target` its own number. Everyone sees that it happened (event `Shown`), not what the number is.
8. **Settle.** Once all three laps are closed the table is `Settling`, and anyone may call `settle(id)`. It
   resolves the call pot, computes what each seat is owed, pays (two-seat tables only), and makes every
   hidden value publicly decryptable. The table is `Settled`.
9. **Prove.** Anyone may call `proveDuel(id, cleartexts, proof)` with the key network's signed cleartexts of
   `handlesToOpen(id)`. The contract checks the signatures (`FHE.checkSignatures`), replays the table in
   plain Solidity (`DuelRules`) and reverts unless every seat's replayed `owed` equals the opened one.
10. **Cancel.** A table still `Filling` can be cancelled by its opener at any time, or by anyone once
    `FILL_SECONDS` have passed since it opened. Two-seat tables refund each seated player's escrow
    (exactly what moved: `select(funded, ESCROW, 0)`).

## Settlement, exactly

All amounts are whole chips (points at a party table). `n[i]` is seat i's raw number. Every seat starts with
`owed[i] = ESCROW`, and `carry = 0`.

**Lap k** (k = 0, 1, 2), when it closes:

```
pot = carry
for each seat i that glanced while lap k was open: owed[i] -= GLANCE_COST; pot += GLANCE_COST
for each seat i:                                    owed[i] -= ANTE[k];     pot += ANTE[k]
s[i] = (seat i played in lap k) and (its choice was STAY)
for each seat i with s[i]:                          owed[i] -= STAY[k];     pot += STAY[k]
best = the highest n[i] among seats with s[i]       (none if nobody stayed)
W = { i : s[i] and n[i] == best }                   (empty if nobody stayed)
if W is empty: carry = pot                          (the pot rolls into the next lap, or the call pot)
else:          split(pot, W); carry = 0
```

So one seat staying takes the pot outright; two or more staying go to the highest number among them.

**Call pot**, at `settle`:

```
pot = carry
for each seat i: owed[i] -= CALL_ANTE; pot += CALL_ANTE
d[i] = |call[i] - n[i]| if seat i played in lap 2, else MISSING_CALL
best = the lowest d[i]
W = { i : d[i] == best }                            (never empty)
split(pot, W)
```

**split(pot, W):** each seat in W gets `floor(pot / |W|)`; the remainder `pot - |W| * floor(pot / |W|)` goes
to the lowest-numbered seat in W. Every chip put in comes back out: `sum(owed) == seats * ESCROW`, always.

**Payout** (two-seat tables): `allFunded = funded[0] and funded[1]`. Seat i is paid
`allFunded ? owed[i] : (funded[i] ? ESCROW : 0)`. If either escrow did not move, both players get back
exactly what they put in and the game result is void. Party tables pay nothing.

Bounds: `0 <= owed[i] <= seats * ESCROW` (at most 96), so every amount fits in a `euint8`.

## Encrypted values

| Value | Type | Who may decrypt during play | Opened at settle |
|---|---|---|---|
| Seat i's number | `euint8` | Every other seat (and seat i only after a Show) | Yes |
| Seat i's STAY or PASS in lap k | `ebool` | The contract until lap k closes, then every seat | Yes, if seat i played in lap k |
| Seat i's call | `euint8` | The contract only | Yes, if seat i played in lap 2 |
| Seat i's glance bit | `ebool` | Seat i | No (it is `n[i] >= GLANCE_LINE`) |
| Carry, pots, winners | `euint8`, `ebool` | The contract only | Recomputed by the replay |
| `owed[i]` | `euint8` | The contract only | Yes |
| `funded[i]` (two-seat tables) | `ebool` | The contract only | Yes |

`handlesToOpen(id)` returns, in this order: every seat's number (seat order); then for lap 0, 1, 2 and each
seat in order, the STAY handle **only if that seat played in that lap** (`actedMasks`); then the call handle
of each seat that played in lap 2; then every seat's `owed`; then, on two-seat tables, every seat's `funded`.
Only values that exist are opened, and every play carries fresh, proven inputs, so every handle in the list is
distinct. A verifier fills the gaps from the public masks: a seat that did not play passed, and sent no call.

Public by design: who opened, sat, played, glanced and showed, and when; the lap masks; gas; the seat count.

## Same shape whatever you choose

- Every `play` performs the same encrypted operations whatever the STAY bit and the call are. A PASS is a
  transaction too.
- The `play` that completes a lap also resolves it; which transaction that is was already public.
- Nothing branches, reverts or emits on an encrypted value. Branches depend only on public facts (seat
  count, masks, lap).

## Where the rules live

The same rules exist three times and tests hold them to each other:

1. Encrypted, in `contracts/contracts/Duel.sol`.
2. Plain Solidity, in `contracts/contracts/DuelRules.sol` (constants and `replay`), which `Duel` uses in
   `proveDuel` and returns from `rules()`.
3. TypeScript, in `packages/rules/src/duel.ts` (imported by the app as `@rules/duel`).

## The TypeScript engine (`packages/rules/src/duel.ts`)

Dependency-free, like `index.ts`. Fixed exports:

```ts
export const DUEL = {
  numberCount: 64, lapCount: 3, minSeats: 2, maxSeats: 4,
  ante: [1, 1, 5], stay: [2, 2, 8],
  glanceCost: 4, glanceLine: 32, callAnte: 1, escrow: 24,
  lapSeconds: 600, fillSeconds: 3600, missingCall: 255,
} as const;
export interface DuelRules {
  numberCount: number; lapCount: number; minSeats: number; maxSeats: number;
  ante: readonly number[]; stay: readonly number[];
  glanceCost: number; glanceLine: number; callAnte: number; escrow: number;
  lapSeconds: number; fillSeconds: number; missingCall: number;
}

export interface DuelTable {
  seats: number;                      // 2..4
  numbers: readonly number[];         // raw 0..63, one per seat
  plays: readonly (readonly (DuelPlay | null)[])[];  // [lap][seat]; null = did not play
  glanceLap: readonly (number | null)[];             // per seat: the lap it glanced in, or null
}
export interface DuelPlay { stay: boolean; call: number }  // call raw 0..63; ignored before lap 2

export interface LapOutcome {
  lap: number; pot: number; stayed: boolean[]; winners: number[]; shares: number[]; carryOut: number;
}
export interface CallOutcome { pot: number; distances: number[]; winners: number[]; shares: number[] }
export interface DuelSettlement {
  laps: LapOutcome[]; call: CallOutcome; owed: number[];   // owed per seat
}
export function settleDuel(table: DuelTable, rules?: DuelRules): DuelSettlement;
export function split(pot: number, winners: readonly number[], seats: number): number[]; // per-seat shares
export function payouts(owed: readonly number[], funded: readonly boolean[], rules?: DuelRules): number[];
export function drawDuel(seats: number, draw: (range: number) => number): number[];
export function glanceBit(number: number, rules?: DuelRules): boolean;
/** A seat's knowledge of its own number (raw 0..63) from its glance and from a Show: a 64-entry mask. */
export function ownCandidates(glance: boolean | null, shown: number | null, rules?: DuelRules): boolean[];
/** The practice bot: parameters from packages/solver/DUEL-RESULTS.md. */
export const DUEL_BOT: { stayAtOrBelow: readonly number[] };  // per lap: stay iff the highest number the bot sees is <= this (raw)
export function botPlay(lap: number, seen: readonly number[], rules?: DuelRules): DuelPlay;
```

`settleDuel` throws a `RangeError` on malformed input (wrong lengths, numbers or calls out of range, a glance
lap out of range). It must agree with `DuelRules.replay` on every input.

## Inference, for the player

You never see your own number, but you see everyone else's, and they see yours. A seat that stays while
looking at you is telling you something: most players stay when the numbers they can see are low. The table
shows, for each lap, who stayed and who passed while looking at you, your glance bound if you bought one,
and your number if someone showed it to you.

## The house seat

A player alone can duel the house on Sepolia (**Duel the house** on `/duel`). The house is an ordinary seat
held by a server key (`app/src/server/house.ts`), with no contract change and no privilege:

- It sits at a two-seat staked table the player opened, escrowing 24 chips from the faucet like any guest. Its
  sit deals both numbers.
- The contract grants it the player's number, as it grants any opponent, and never its own. The key network
  decrypts the player's number for it and refuses its own, exactly as for a person.
- It plays the solver's published bot (`botPlay` in `packages/rules/src/duel.ts`): it stays when the
  highest number it sees is at or below 58, 61 and 34 (shown 59, 62 and 35) in laps 1, 2 and 3, and always
  calls the middle. Its plays are encrypted like everyone's, so the player learns them only when each lap closes.
- It settles the table and proves it with `proveDuel` when the laps are done. If it ever stops answering, the
  lap clock and `closeLap` count its missing play as a pass, and `settle` is open to anyone.

The house has nothing a human opponent lacks: whoever runs its key learns the player's number, as the
player's opponent always does, and never its own. Table 3 was a guest against the house: opened [`0xeee5b410…d02a`](https://eth-sepolia.blockscout.com/tx/0xeee5b41001085abdabb58c2c1a851c0e1f424e0d66f9665f6b2efc78d6a1d02a), the
house sat and dealt [`0x2eb7b6ca…88d8`](https://eth-sepolia.blockscout.com/tx/0x2eb7b6cabb4d176ad5d669a445f0d9e63f2d8985c0e4486abe2cea05157e88d8), settled [`0xbf65d794…f1b9`](https://eth-sepolia.blockscout.com/tx/0xbf65d7942c939147e5bde4c348884684f468105da2661c781cb68de1ef8df1b9), proven [`0x95f1eb58…e5ac`](https://eth-sepolia.blockscout.com/tx/0x95f1eb58a84ee7f3afdda59e2fa09c623b457876cc4bc75e03b98849f163e5ac). On `/verify/duel/3` the access check shows each
seat on the other's number and never on its own. Tables 4 and 5 were played from a browser the same way, table 5
on the hosted site: opened [`0x2388ae00…6c0b`](https://eth-sepolia.blockscout.com/tx/0x2388ae0043563398524152fd3f2a7a071a8c650a2e840c86437abbb9e5f16c0b), settled [`0xbf350544…2027`](https://eth-sepolia.blockscout.com/tx/0xbf35054412008ee4d05af364cff6396b672b68a446112046f607a4994c352027), proven by the house [`0x03d139f6…9c62`](https://eth-sepolia.blockscout.com/tx/0x03d139f6ba78ebd0281195a36ac204a341afdd22a04451755e52998bbe8a9c62).

## What the access list cannot stop

The protocol lets any account that may decrypt a value pass it on. At a Duel table the only account that can
read your number is your opponent, who has every reason not to help you. Show makes the one honest way of
doing it a public move. Passing it on outside the game, straight through the protocol's ACL contract, is a
public transaction too, in one of two forms:

- **A grant** (`allow`) puts a seat on its own number's access list. The verify page checks the list for every
  seat's own number and flags any grant that was not a Show.
- **A delegation** (`delegateForUserDecryption`) lets the delegate decrypt, until it expires, everything the
  delegator may decrypt at the Duel, with no grant on the handle at all. It shows as a
  `DelegatedForUserDecryption` event from the ACL with another seat as the delegator and the seat as the
  delegate, and it may have been made before the table opened. `isHandleDelegatedForUserDecryption` reports
  it only while it lasts, so a verifier has to search the events. The verify page does not search for
  delegations yet.

Telling someone their number out of band cannot be detected, which is why three- and four-seat tables play for
points only.
