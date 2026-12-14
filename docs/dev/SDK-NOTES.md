# Notes on the confidential layer, for developers

How the app talks to the encrypted side of the protocol, how to run everything against a local node, and
the protocol details that bit us. The code is in `app/src/lib/fhe/` (encryption, decryption, access-list
reads) and `app/src/lib/night/` (the chain driver, the verify replay, the break-it attempts).

## Two backends behind one interface

Screens call `encryptInputs`, `decryptPrivate`, `decryptPublic` and `canDecrypt` from
`app/src/lib/fhe/index.ts`. Which implementation answers depends on `NEXT_PUBLIC_CHAIN`:

| | Sepolia (`sepolia`, default) | Local node (`local`) |
|---|---|---|
| Module | `fhe/relayer.ts` | `fhe/local.ts`, `fhe/localProtocol.ts` |
| Library | `@zama-fhe/relayer-sdk` 0.4.1, its browser bundle served from `app/public/` and loaded on first use; one key pair and in-memory permits per guest key | none: the Hardhat plugin's mock relayer over the node's own JSON-RPC (`fhevm_relayer_v1_*`) |
| Encryption | real (WASM, in a worker) | none: values travel in the clear to the node |
| Access list | the onchain ACL, read by the SDK before any relayer request, then by the key network | the onchain ACL, read by the node before it answers |
| Decryption proof | the key network's signatures | the node's mock KMS signer |

Both backends refuse a decryption the access list does not allow with the same typed error,
`DecryptRefusedError`, which carries the refusal exactly as the layer that issued it worded it and says
who refused (`refusedBy`). Nothing decrypted is ever persisted: every SDK instance uses in-memory storage,
and the chain driver keeps decrypted values in the driver object only.

## Why the browser uses relayer-sdk 0.4.1, not @zama-fhe/sdk 3.9.2

Measured on Sepolia on 14 December 2026, with the Night at `0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A`:

- Private decryptions sent by `@zama-fhe/sdk` 3.9.2 carry a v1 `extraData` (`0x01` followed by KMS context
  7). The relayer accepted them (HTTP 202) and answered `{"status":"queued"}` to every poll for over four
  minutes; none completed.
- The same four handles, for the same guest key, decrypted in 5.3 s through `@zama-fhe/relayer-sdk` 0.4.1
  (`extraData` `0x00`), the library the contracts' scripts and tests use. A 30-day permit over two contracts
  also worked (8.5 s), so neither the permit length nor the contract list was the cause.

So `fhe/relayer.ts` runs encryption, private decryption and public decryption on relayer-sdk 0.4.1. Its UMD
bundle loads `tfhe_bg.wasm`, `kms_lib_bg.wasm` and `workerHelpers.js` from the site root, which is why
those four files sit in `app/public/` (copied unchanged from `@zama-fhe/relayer-sdk/bundle`, license in
`app/public/relayer-sdk-LICENSE.txt`). A guest night through this path, in a real browser, is night 2 on the
contract above: every room decrypted in about 5 s, and the flip was proven on chain.

One trap found on the way: the transport key pair must be created once per guest and shared. Two
concurrent first calls that each generated a pair produced a permit signed for one public key and a request
carrying the other, which the gateway rejects as `Transaction simulation failed: execution reverted`. The
module memoises the promise of the key pair, not the value.

## Sepolia gas and the sponsor

Sepolia charges for creating an account: a first ETH transfer to a fresh guest key used 207,391 gas, against
21,000 to an existing account. The sponsor therefore estimates each transfer's gas (plus 20%) instead of
sending a fixed 21,000, which failed for every new guest. Measured gas for the Night's calls is in
`app/src/lib/contracts.ts` (`NIGHT_GAS`): enter 4.0M, each act 4.0M, the last act 5.3M, proveNight 0.46M,
faucet drip 3.2M. A whole guest night cost about 0.00004 ETH at December 2026 fees.

## Local mode

**Status: works end to end**, checked on 14 December 2026 with `@fhevm/hardhat-plugin` 0.4.2:

- `npm run local:smoke` walks the Smoke contract: draw, the wearer refused, the reader decrypts, publish,
  public decryption with proof, proof checked on chain, a forged cleartext rejected.
- `npm run local:night` deploys the tokens, ChipLedger, Faucet and Night from the compiled artifacts,
  registers and seeds the table, and plays complete nights through the same `ChainDriver` the `/night`
  screen uses: enter (faucet drip, escrow, deal), three acts, a reload in the middle of a night (a fresh
  driver resumes it from `roomHandles`), the flip with the proof checked by `proveNight`, an expired night
  opened, replayed and proven, every break-it attempt refused as designed, and the verify replay matching
  what the contract opened. It ends with the gas each transaction used.

### Running it

```sh
# 1. A node with the FHEVM mock (contracts/, after `npm run compile`):
cd contracts && npm run chain                 # http://127.0.0.1:8545
# If 8545 is taken: npx hardhat node --network hardhat --no-deploy --port 8555

# 2. The checks (app/):
cd app
npm run local:smoke
npm run local:night
# With another port: NEXT_PUBLIC_LOCAL_RPC_URL=http://127.0.0.1:8555 npm run local:night

# 3. The app in a browser against the node:
npm run local:deploy        # prints the NEXT_PUBLIC_* lines; put them in app/.env.local
npm run dev
```

In local mode the gas sponsor (`/api/fund`) pays from Hardhat test account #0 without any key to set.
Step 3 was not exercised in a browser; the modules it runs are the ones steps 1 and 2 drive from Node.

### What local mode does not show

- Encryption, the relayer's latency, and the key network's real signatures. Timings and the size of a
  decryption proof are Sepolia's alone; use `/lab` on Sepolia for those.
- The exact refusal text a player sees on Sepolia (below).

## Protocol details that matter

**Refusal wording.** On Sepolia the SDK reads `ACL.persistAllowed(handle, user)` itself before it sends a
user-decryption request, and refuses with `User <address> is not authorized to decrypt handle <handle>!`
(from `@fhevm/sdk`'s ACL gate, surfaced as the SDK's `NotEntitledError`). So the refusal shown on `/night`
("Look in the mirror") and `/break-it` comes from that read of the same onchain list the key network checks,
and no request reaches the relayer. The local node words it `User <address> is not authorized to user
decrypt handle <handle>!`. Sending a refused request to the Sepolia relayer directly, bypassing the SDK, was
not built.

**Mock cleartexts come in two formats.** The mock coprocessor stores a value computed on chain as
`bigint.toString()` (decimal, `"30"`) and an encrypted input as `0x` hex. The plugin reads both with
`ethers.toBigInt`. Reading them as hex turned a drawn 30 into 48; `parseMockCleartext` in
`localProtocol.ts` now reads them the way the plugin does, and a unit test pins it.

**Where the local KMS verifier lives.** `@fhevm/solidity` 0.11.1's `ZamaConfig` and the SDK's Hardhat
preset both say `0x901F8942346f7AB3a01F6D7613119Bca447Bb030` for chain 31337, which has no code on a node
started by `@fhevm/hardhat-plugin` 0.4.2. That node compiles contracts against its own addresses and
reports the verifier at `0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A` in `fhevm_relayer_metadata`. The ACL
(`0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D`) agrees everywhere. Code that calls the verifier directly
(the break-it panel's forged-proof attempt) asks the node in local mode.

**A public decryption returns one cleartext per distinct handle.** Two handles that are equal (a trivial
encryption of zero, a sealed input replayed in a later room) collapse into one value, so the 21 opened
values of a night would no longer line up with `handlesToOpen`. The Night refuses a replayed sealed move
(`SealedMoveReused`) and gives every unopened value of an expired night its own handle for this reason.

**Input proofs are bound to one account and one contract.** A sealed move copied from another player's
`act` transaction fails in the input verifier with `InvalidSigner(<recovered address>)`: the coprocessors
signed the handles together with the original sender, so the digest recovered for anyone else names a
signer that does not exist. The same handles sent with an empty proof fail in the FHE library with
`SenderNotAllowedToUseHandle(handle, sender)`. Both are shown on `/break-it`.

**Coins are findable, not readable.** No view or event returns a room's coin handles, but the ACL logs
every grant, and `_deal` grants the Night its six new values in a fixed order. `night/coins.ts` picks the
coins out of the deal transaction's ACL log; the access list still refuses to let anyone but the Night use
them. This is what the break-it panel's second attempt demonstrates.

**A proven night refuses before the signatures are checked.** `proveNight` reverts with
`NightAlreadyProven` first, so to show the signature check itself on a proven night the break-it panel also
calls `KMSVerifier.verifyDecryptionEIP712KMSSignatures` directly (as `FHE.checkSignatures` does) with the
changed values, and with the honest ones as a control.

## Measured gas (local node, host contracts deployed)

| Transaction | Gas used | Limit the app sends |
|---|---|---|
| `enter` (escrow, number, room 0) | 1,062,131 | 2,500,000 |
| `act`, rooms 0 and 1 | 1,385,709 | 4,500,000 |
| `act`, room 2 (score, pay, open 21 values) | 1,804,242 | 7,000,000 |
| `proveNight` (one KMS signer locally) | 183,585 | 1,500,000 |

Re-measure on Sepolia once the Night is deployed; the limits are in `app/src/lib/contracts.ts`.
