# Confidentiality design

What a public chain would leak in this game, what Everyone But You keeps encrypted, who may read each value and when, and what stays verifiable.

## The one-sentence version

Your number's access list is everyone but you. In the solo Night, the game deployed today, no account at all can read it until the night is over. In the two-seat Duel designed in RULES.md (not built yet) the same ciphertext would decrypt in your opponent's browser and be refused in yours.

## Why the game cannot exist on a transparent chain

| On a public chain | What happens to the game |
|---|---|
| Your number sits in contract storage | You read it. There is nothing left to work out. |
| The ghosts' coins sit in contract storage | You know in advance which ghost will bolt and which is bluffing. |
| Your STAY or PASS is a plain argument | The ghosts could react to it, and anyone watching learns your read. |
| Your call is a plain argument | Everyone can see whether you knew your own number. |

### Why commit-reveal and zero-knowledge proofs do not rescue it

- **Somebody must hold the secret.** Commit-reveal and zero-knowledge proofs prove statements about a value that the prover knows. Your number must be known to nobody while you play, including you and the operator. A value with no holder has to be created and computed on inside the contract, which is what fully homomorphic encryption (FHE) does.
- **Showing a value to everyone except one person needs a dealer.** Without FHE, the party that shows the ghosts your number also knows it, and could tell you. Here the access-control list is the dealer, and it is enforced by the protocol rather than by a server.
- **The ghosts compute on your secret.** A ghost decides whether to bolt from `max(your number, the other ghost's number)` against its nerve. That comparison runs on encrypted values that no participant can read, and only its one-bit outcome is shown to you.
- **Nobody can stall the reveal.** At the end of a night the contract itself marks every value publicly decryptable. No player holds a secret that they could refuse to open after losing.

## What is encrypted, who may decrypt it, and when it opens

| Value | Type | Who may decrypt it during play | Opened at the flip |
|---|---|---|---|
| Your number | `euint8` | **Nobody.** Not you, not the deployer, not the operator. In the planned Duel, the other seat only. | Yes |
| Ghost numbers | `euint8` | You | Yes |
| Bolt flags (did each ghost run?) | `ebool` | You | Recomputed from the opened values |
| Ghost coins (is the ghost skittish?) | `euint8` | Nobody | Yes |
| Your STAY or PASS | `ebool` | Nobody but the contract | Yes |
| Your call | `euint8` | Nobody but the contract | Yes |
| Room result (won, tied, lost, passed) | `euint8` | You | Recomputed from the opened values |
| Rolled-over pot (carry) | `euint8` | Nobody but the contract | Recomputed from the opened values |
| Whether your stake was funded | `ebool` | Nobody but the contract | Yes |
| Chips owed to you | `euint8` | Nobody but the contract | Yes |
| Your chip balance | `euint64` | You | Never |

"Nobody but the contract" means the contract is on the handle's access list so it can compute with the value; no account is.

## What is public, by design

Some things cannot be hidden on Ethereum, and the design makes them carry no information:

- **That you played, and when.** Every night is exactly one `enter` and three `act` transactions, whatever you choose. A PASS still sends a transaction.
- **The shape of each transaction.** Every `act` performs the same encrypted operations in the same order whatever the values are. Nothing branches, reverts or emits an event on an encrypted condition.
- **Gas used.** Because the operations are identical, gas does not depend on your number, your choice or the outcome.
- **The nerve of each ghost.** It is public on purpose: it is what lets you read the ghosts.
- **Chip movements between you and the ledger.** Transfers of the confidential token show the sender and the recipient, never the amount.

## How a night is verified

1. **Randomness comes from the protocol.** Your number, every ghost and every coin is an `FHE.randEuint8` draw with a power-of-two range (64 or 4), so it is exactly uniform. Each draw happens inside a transaction mined before the choice that depends on it and after your stake is locked: nobody can look first and decide whether to play, and a night cannot be re-rolled without paying for it. A simulated call (`eth_call`) returns only an encrypted handle, never a value.
2. **The values are opened with a proof.** When the night ends the contract marks all 21 values publicly decryptable. Anyone can fetch them from the key network together with its threshold signature.
3. **The proof is checked on chain.** `proveNight` verifies the key network's signatures with `FHE.checkSignatures`, replays the whole night in plain Solidity (`NightRules`) and accepts it only if the replay gives the same amount the encrypted settlement paid.
4. **Anyone can replay it in the browser.** The verify page fetches the same values and replays the night with the same rules engine that runs practice mode and the tests, room by room.

## The access list as a rule, honestly stated

The protocol lets any account that may decrypt a value add another account to its access list. So in the planned Duel the other seat could show you your own number at any time. The design turns this into a rule instead of hiding it:

- **Show** is a legal move in the Duel: it proves to the other seat what they are wearing.
- Stakes are allowed only at two-seat tables, because there the only account that could help you is the one you are playing against.
- In the solo Night no account is on your number's list, so nobody can show it to you.

## Trust assumptions

- **Encrypted computation is done by the protocol's coprocessors.** Correctness assumes an honest majority among them.
- **Decryption is done by the key network**, a threshold of signers (7 of 13 on Sepolia). Opened values are accepted only with their signatures.
- **Randomness is the protocol's encrypted generator.** The seed of each draw is public in the draw's event, but the value cannot be recomputed from it without the network's key.
- **The confidential USDT mock is operated by the protocol team** on Sepolia. Its owner can pause it and can appoint observers of token balances. None of this reaches the game's own hidden values, which live under the game contract's access list.
- **Decrypted values in your browser** are kept in memory only and are discarded when the page closes.
