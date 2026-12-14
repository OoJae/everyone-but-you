# Threat model

How a player, an observer or the operator could try to cheat Everyone But You, and what stops each attempt. Each line names the test or the code that covers it.

## A player trying to learn their own number

| Attempt | Why it fails |
|---|---|
| Decrypt the number through the relayer | The number's handle has no account on its access list during a night. The key network refuses. Shown live on the break-it page. |
| Simulate a transaction with `eth_call` to read a draw | A simulation returns an encrypted handle, never a value. |
| Read the ghosts' coins to know who is bluffing | Coins are granted to no account. |
| Ask a friend's account to decrypt it | In the Night no account is on the list, so there is nobody to ask. In the Duel the other seat could show you; that is a legal move (Show), stakes are limited to two seats for that reason, and the verify page checks the ACL for every grant of a seat's own number. A delegation of user decryption (`delegateForUserDecryption`) is not searched yet; see DUEL.md. |
| Grant themselves access through the protocol's ACL contract | Only an account already on the list may extend it, and none is. Covered by the access-control tests. |

## A player trying to win without risk

| Attempt | Why it fails |
|---|---|
| Look at the deal, then decide whether to play | The stake is escrowed in the same transaction, before the number and room 0 are drawn. |
| Re-roll a bad room | Each room is drawn in the transaction that seals the previous choice. Abandoning a night lets anyone expire it, and every missing choice counts as a PASS. |
| Walk away from room 2 to dodge the call fee | An expired night's missing call scores as a miss (`-CALL_FEE`), so walking away costs exactly a PASS and a missed call, never less than acting. Under the earlier draft rule (a missing call scored nothing) the exact solver found a walker earning +1.58 chips a night; this rule closes it. Covered by `expire` tests in `contracts/test/Night.ts` and the solver's walking-player tests. |
| Play with an empty balance | The ledger's escrow returns an encrypted "funded" bit; the payout is multiplied by it. An unfunded night plays out and pays nothing. Covered by the unfunded-path tests. |
| Replay an earlier encrypted choice | Input proofs are bound to the contract and the sender. Re-sending your own earlier ciphertext only repeats your own choice. |
| Pass someone else's ciphertext handle | `act` accepts only fresh encrypted inputs with their proof. |
| Act in someone else's night | `act` works only on the caller's own night in progress. |
| Prove a night with altered values | `proveNight` checks the key network's signatures over the exact handles in canonical order, then replays the night and reverts on any mismatch. Covered by the tampered-proof tests. |
| Find a strategy that beats the house | The constants were chosen with an exact solver so that perfect play, walking away included, has a small negative expected value (-0.382 chips a night). An independent checker reproduces it with its own method. See `packages/solver/RESULTS.md` and `packages/solver/check/`. |

## An observer trying to learn a player's secrets

| Leak path | Why it carries nothing |
|---|---|
| Which function was called | Every night is one `enter` and three `act` calls whatever the player chooses. |
| Gas used, events, reverts | Every `act` performs the same encrypted operations. Nothing branches, reverts or emits on an encrypted condition. |
| Token transfers | The confidential token hides amounts. Sender and recipient are public, and are always the same pair (player and ledger). |
| Decrypted values in the browser | Kept in memory only, discarded when the page closes. |

## The operator

| Concern | Position |
|---|---|
| The deployer reading a player's number | The deployer is on no access list. |
| The deployer choosing the outcome | All randomness is the protocol's encrypted generator, drawn inside the player's own transactions. The contract has no admin function that touches a night. |
| Gas sponsorship and the faucet being drained | The sponsor route and the faucet are rate-limited per address, per IP and per day. Both serve test tokens only. |
| The house seat | A server key that sits at a duel on request and plays the published bot (`app/src/server/house.ts`). The contract gives it what it gives any opponent: the other seat's number, never its own, which the verify page checks. Whoever runs that key learns the player's number, as any opponent does; that is the rule of the game, not a leak. |
| The confidential USDT mock | Operated by the protocol team on Sepolia, with pause and observer powers over token balances. It never sees the game's hidden values. |

## Known limits

- **Sybil accounts on testnet.** Test chips are free, so one person can play many nights from many keys. That cannot buy information about any single night, and with a negative-expectation optimum it cannot drain the house on average.
- **Chain reorganisations.** Access grants reach the key network once a block includes them. A decryption followed by a deep reorganisation is a theoretical concern on Sepolia and is not mitigated.
- **Trust in the protocol.** Correct encrypted computation assumes an honest majority of coprocessors, and decryption assumes the key network's threshold (7 of 13 on Sepolia). See [CONFIDENTIALITY.md](CONFIDENTIALITY.md).
- **An empty input proof in `Night.act`.** `FHE.fromExternal` with an empty proof skips input verification and only checks that the sender may use the handle. The Duel refuses such a play (`MissingInputProof`); the Night, deployed before this was found, does not. A player who sends one can only hurt their own night: a wrong-typed STAY reverts in the same `act`, and a wrong-typed call in room 0 or 1 could leave their own night unprovable on chain. It cannot touch another player's night or the payout the contract computed.
- **A late Duel play.** `play` and `glance` apply to the lap that is open when they are mined. A play mined just after someone else closed the lap on its clock counts in the next lap. The app warns when a lap's clock has run out.
