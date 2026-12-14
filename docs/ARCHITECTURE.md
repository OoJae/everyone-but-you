# Architecture

How Everyone But You is put together. The rules themselves are in [RULES.md](RULES.md); this file says where each rule lives and what each transaction does.

## Parts

| Part | Path | Role |
|---|---|---|
| `ChipLedger` | `contracts/contracts/ChipLedger.sol` | Encrypted chip balances backed by cUSDT (ERC-7984). Tables escrow from players and pay them through it. |
| `Faucet` | `contracts/contracts/Faucet.sol` | Gives a new player test chips in one transaction. |
| `NightRules` | `contracts/contracts/NightRules.sol` | The Night's rules as pure Solidity on plain values. Used to re-check an opened night on chain. |
| `Night` | `contracts/contracts/Night.sol` | The solo game on encrypted values. |
| `DuelRules` | `contracts/contracts/DuelRules.sol` | The Duel's rules and constants as pure Solidity on plain values. Used to re-check an opened table on chain. |
| `Duel` | `contracts/contracts/Duel.sol` | The table game for 2 to 4 seats on encrypted values, a second table on the same ledger. Spec: [DUEL.md](DUEL.md). On Sepolia at `0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB`. |
| Rules engine | `packages/rules/src/index.ts` | The same rules in TypeScript, in one dependency-free file. Used by tests, practice mode, the verify page and the solver. |
| Duel rules engine | `packages/rules/src/duel.ts` | The Duel's rules in TypeScript, in one dependency-free file. |
| App | `app/` | Next.js. Guest key in the browser, no wallet popups. |
| House seat | `app/src/server/house.ts`, `app/src/app/api/house/` | Server keys (`HOUSE_KEYS`) that take the empty seat of a two-seat duel on request and play it to the proof, with the solver's bot. They encrypt and decrypt through the relayer SDK's Node build (`app/src/server/fheNode.ts`). |

The rules exist three times on purpose: encrypted in `Night`, plain in `NightRules`, and in TypeScript. Tests compare all three, and every finished night is compared again on chain.

## The Night contract

### State per night

| Field | Type | Who can decrypt | Notes |
|---|---|---|---|
| `player` | `address` | public | |
| `room` | `uint8` | public | 0 to 2 while playing, 3 when finished |
| `lastActionAt` | `uint40` | public | for expiry |
| `funded` | `ebool` | contract | escrow actually moved |
| `number` | `euint8` | **contract only** | the player's number, raw 0 to 63 |
| `carry` | `euint8` | contract | chips rolled over |
| `owed` | `euint8` | contract | starts at `ESCROW`, moves with each room |
| per room: `ghostA`, `ghostB` | `euint8` | player | |
| per room: `coinA`, `coinB` | `euint8` | contract | 0 to 3 |
| per room: `boltA`, `boltB` | `ebool` | player | |
| per room: `stay`, `call` | `ebool`, `euint8` | contract | the player's sealed inputs |
| per room: `result` | `euint8` | player | 0 passed, 1 lost, 2 tied, 3 won |

The player's number is never granted to the player. In the Night it is granted to no account at all.

### Functions

| Function | Who | What it does |
|---|---|---|
| `enter()` | player | Escrows `ESCROW` chips through the ledger, draws the number, deals room 0. One live night per address. |
| `act(externalEbool stay, externalEuint8 call, bytes proof)` | player | Resolves the current room on the sealed choice, grants the result, then deals the next room. In room 2 it also scores the call, pays `owed` through the ledger and marks every hidden value publicly decryptable. |
| `expire(uint256 id)` | anyone, after 10 idle minutes | Finishes the night in one transaction (see "Expiry"). |
| `proveNight(uint256 id, bytes cleartexts, bytes proof)` | anyone | Checks the key network's signatures on the opened values, recomputes the night with `NightRules`, requires the result to equal the opened `owed`, records it. |
| `handlesToOpen(uint256 id)` | view | The handles of an opened night in canonical order. |

The exact interface, with events, errors and views, is `contracts/contracts/interfaces/INight.sol`.

Every `act` performs the same operations whatever the encrypted values are, and every night is one `enter` and three `act` calls. Nothing about a choice or an outcome shows in the shape of a transaction.

### Order of draws

A value is always drawn in a transaction that is mined before the player makes the choice that depends on it, and after the stake is locked:

1. `enter` locks the escrow, then draws the number and room 0.
2. `act` for room k seals the choice for room k, then draws room k+1.

So nobody can look first and decide whether to play, and a night cannot be re-rolled without paying for it.

### Canonical order of opened values

`handlesToOpen` returns 21 handles, and `cleartexts` in `proveNight` decodes in the same order:

1. `number`
2. `ghostA`, `ghostB` for rooms 0, 1, 2 (six values, room by room: A0, B0, A1, B1, A2, B2)
3. `coinA`, `coinB` for rooms 0, 1, 2 (six values, same order)
4. `stay` for rooms 0, 1, 2 (three values)
5. `call` for rooms 0, 1, 2 (three values)
6. `funded`
7. `owed`

Values for rooms that were never dealt or never acted in open as zero. Each is a zero under a handle of its own (`x AND 0`, chained), not a trivial encryption of zero: trivial zeros share one handle, and a public decryption returns one cleartext per distinct handle, so the 21 handles must be distinct. The public counters `dealt` and `acted` in `nightInfo` say how many values are real, so a verifier replays only the first `dealt` deals and the first `acted` moves. When `acted` is less than 3 the call scores as a miss.

### Expiry

`expire` finishes the night in one transaction. The current room counts as a PASS (`owed -= ANTE[k]`), every room not yet dealt counts as a PASS against nobody (`owed -= ANTE[j]`), the missing call scores as a miss (`owed -= CALL_FEE`), and the night is paid and opened as usual. It is one encrypted subtraction of `NightRules.expiryCost(k)`. No further rooms are dealt. This matches `settleNight` in the rules engine and `NightRules.replay`.

### One room in encrypted operations

With `N` the player's number and plain constants for room k:

- `holdA = not boltA`, `holdB = not boltB`
- `lost = (holdA and gA > N) or (holdB and gB > N)`
- `won = (boltA or N > gA) and (boltB or N > gB)`
- `tied = not won and not lost`
- `gain = carry + 2 * ANTE + (holdA ? STAY : 0) + (holdB ? STAY : 0)`
- `owed += (stay and won) ? gain : 0`
- `owed -= stay ? (lost ? ANTE + STAY : 0) : ANTE`
- `carry = stay ? (tied ? carry : 0) : ((boltA and boltB) ? carry + 3 * ANTE : 0)`
- `result = stay ? (won ? 3 : tied ? 2 : 1) : 0`

Dealing a room: two 64-way draws, two 4-way draws, and for each ghost `bolt = (max(N, other) >= NERVE) and (coin != 0)`.

Everything is a `select`; no branch, revert or event depends on an encrypted value.

### Budget

Measured in the local FHEVM mock by `contracts/test/Costs.ts` (gas / HCU / HCU depth). Sepolia gas is close for the FHE calls; `proveNight` costs more there because the key network has 13 signers instead of 1.

| Transaction | Gas | HCU | HCU depth |
|---|--:|--:|--:|
| `enter` | 1,062,131 | 1,116,128 | 333,000 |
| `act`, room 0 | 1,378,290 | 2,214,230 | 494,032 |
| `act`, room 1 | 1,385,733 | 2,214,230 | 494,000 |
| `act`, room 2 (score, pay, open 21 values) | 1,824,118 | 3,305,326 | 1,467,032 |
| `expire`, room 0 to 2 | 1.0M to 1.33M | 1.13M to 1.55M | 885,032 |
| `proveNight` | about 184,000 | 0 | 0 |

Limits per transaction on Sepolia: 20M HCU and 5M HCU depth; gas is bounded only by the block, about 200M. Every call is far below them and under this project's own budget of 6M gas. The app sends every action with a fixed gas limit (`NIGHT_GAS` in `app/src/lib/contracts.ts`). Code sizes: `Night` 16,004 bytes of the 24,576-byte limit.

## The Duel contract

The rules, the constants, the canonical order of opened values and the exact settlement are in [DUEL.md](DUEL.md); the
interface is `contracts/contracts/interfaces/IDuel.sol`. This section says how the encrypted flow is put together.

1. **Seating.** `open(seats)` takes seat 0 and `sit(id)` the others. At a two-seat table each seat escrows `ESCROW`
   chips through the ledger as it sits, and its `funded` bit is kept encrypted. Party tables of 3 and 4 seats move no
   chips. Until the table fills, the opener may `cancel` at any time and anyone may once the fill deadline passes; a
   two-seat table then refunds each seat what it actually escrowed.
2. **Dealing.** The last `sit` draws every number with `FHE.randEuint8(64)` and grants each one to the contract and to
   every seat but its own. No seat can see a number before its stake is locked, and nobody sits after the deal.
3. **Laps.** In each of the three laps every seat sends one sealed STAY flag and, in lap 2, a sealed call; a call sent
   in laps 0 and 1 is ignored. `glance` buys an encrypted bit (is my raw number 32 or more?) granted to that seat only.
   `show(target)` grants another seat its own number; everyone sees that it happened, not the number. The last play of
   a lap closes it; after `LAP_SECONDS` anyone may close it with `closeLap`, and a seat that did not play counts as a
   PASS.
4. **Closing a lap.** For each seat, with plain antes and stakes: `paid = stay ? STAY : 0`, `owed -= ANTE + paid` (plus
   `GLANCE_COST` for a seat that glanced in this lap), `best = max(best, stay ? N : 0)`. The winners are the stayers
   whose number equals `best`; the pot is split between them with the remainder to the lowest seat, and a lap nobody
   stays in carries its pot into the next one. Then every STAY flag of the lap is granted to every seat. Splitting by
   1, 2, 3 or 4 winners is a `select` over `shr`, `div` and `rem`, so nothing depends on how many won.
5. **Settling.** `settle` scores the lap-2 calls (`|call - N|`, the nearest wins the call pot), pays two-seat tables
   (`allFunded ? owed : funded ? ESCROW : 0`, one encrypted `pay` per seat), and makes every value in `handlesToOpen`
   publicly decryptable in one access-list call.
6. **Proving.** `proveDuel` checks the key network's signatures over the opened values, replays the table with
   `DuelRules.replay`, and records the result only when the replay gives the opened `owed` for every seat.

Every handle in `handlesToOpen` is distinct, because a public decryption returns one cleartext per handle: a play
without an input proof is refused (`MissingInputProof`; with an empty proof the protocol would take any handle the seat
may use, of any type), a sealed input used twice at one table is refused (`SealedMoveReused`), and a funded bit equal to
an earlier seat's (two accounts that never held chips get the same handle from the ledger) is replaced by a fresh copy
of the same value.

Every call performs the same operations whatever the encrypted values are. The tests compare a STAY with a PASS in a
closing play, a non-closing play and `settle`, and a funded seat with an unfunded one. Costs at 2, 3 and 4 seats are in
`contracts/README.md`; the worst call, a closing play at 4 seats, is about 1.84M mock gas, 5.15M HCU and 1.33M HCU
depth.

## The app and its two drivers

The Night screens talk to a small interface, `NightDriver`, and never to the chain directly:

```ts
interface NightDriver {
  enter(): Promise<RoomView>;                       // ghost numbers and bolt flags for room 0
  act(stay: boolean, call: number): Promise<ActView>; // this room's result, then the next room or the flip
  flip(): Promise<RevealedNight>;                   // every opened value
}
```

- `PracticeDriver` runs the rules engine in the browser with local randomness. It is instant and needs no chain.
- `ChainDriver` sends `enter` and `act` with the guest key, decrypts what the player is entitled to in one request per step, and at the end fetches the opened values with the key network's proof.

Both feed the same screens, so practice mode is the real game minus the chain, and the verify page replays an opened night through the same engine.
