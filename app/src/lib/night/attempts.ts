/**
 * The break-it panel's cheats, each tried for real against the deployed contracts and the key network.
 * Nothing here sends a transaction: contract calls are simulated (`eth_call`) and decryptions are real
 * requests that the access list refuses. Each attempt returns what was tried, who refused it and the
 * refusal exactly as it came back, plus the public facts that explain why.
 *
 * If a cheat ever succeeded the attempt says so ("breached") instead of hiding it.
 */
import { decodeFunctionData, getAddress, isAddress, type Address, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { deployed, NIGHT_GAS } from "../contracts.ts";
import { readAclFacts } from "../fhe/acl.ts";
import { aclAddress, decryptPrivate, DecryptRefusedError } from "../fhe/index.ts";
import { handleType, inputVerifierAbi, KMS_VERIFIER_ADDRESS, kmsVerifierAbi } from "../fhe/protocol.ts";
import { env } from "../env.ts";
import type { Guest } from "../guest.ts";
import { formatRevert, revertOf } from "../revert.ts";
import { isTransientError, withRetry } from "../retry.ts";
import { coinHandlesFromLogs } from "./coins.ts";
import {
  findNightTxs,
  openNight,
  readLastNightOf,
  readNightCount,
  readNightFacts,
  readNightInProgress,
  readNumberHandle,
  readRoomHandles,
  type NightFacts,
} from "./onchain.ts";
import { openedLabel, tamperedValue, tamperWord } from "./opened.ts";

/** One refused request: what was tried, who said no, and what they said. */
export interface Refusal {
  readonly tried: string;
  readonly by: string;
  /** The custom error as Solidity would write it, for a contract refusal. */
  readonly decoded: string | null;
  /** The revert data, or the refusal message exactly as it came back. */
  readonly raw: string;
}

/** A public fact read along the way. `ok` says whether it is what the design promises. */
export interface Observation {
  readonly label: string;
  readonly value: string;
  readonly ok?: boolean;
}

export type AttemptOutcome =
  /** Every request was refused, as designed. */
  | "refused"
  /** The attempt only reads public facts; nothing is refused. */
  | "observed"
  /** A cheat went through. Never expected; shown loudly if it happens. */
  | "breached"
  /** Nothing to try against yet (no night of the right kind). */
  | "unavailable";

export interface AttemptResult {
  readonly outcome: AttemptOutcome;
  /** One sentence for the reader. */
  readonly summary: string;
  readonly refusals: readonly Refusal[];
  readonly observations: readonly Observation[];
  /** Transactions the attempt read from. */
  readonly txs: readonly { readonly label: string; readonly hash: Hex }[];
}

function unavailable(summary: string): AttemptResult {
  return { outcome: "unavailable", summary, refusals: [], observations: [], txs: [] };
}

const yesNo = (value: boolean) => (value ? "true" : "false");

/** Retries the network, never a refusal. */
const READ_RETRY = { isTransient: (error: unknown) => revertOf(error) === null && isTransientError(error) };

/**
 * Runs a simulated call that is expected to revert. Returns the refusal, or null if the call went
 * through. Network failures are retried and then thrown: they are not refusals.
 */
async function simulatedRefusal(tried: string, by: string, run: () => Promise<unknown>): Promise<Refusal | null> {
  try {
    await withRetry(run, READ_RETRY);
    return null;
  } catch (error) {
    const revert = revertOf(error);
    if (revert === null) throw error;
    return { tried, by, decoded: formatRevert(revert), raw: revert.raw ?? "(the node returned no revert data)" };
  }
}

/** Asks the key network for handles as `guest`. Returns the refusal, or the values if it answered. */
async function decryptionRefusal(
  tried: string,
  guest: Guest,
  handle: Hex,
): Promise<{ readonly refusal: Refusal } | { readonly value: unknown }> {
  const night = deployed("night").address;
  try {
    const values = await withRetry(() => decryptPrivate(guest, [{ handle, contractAddress: night }]));
    return { value: values[handle] ?? values[handle.toLowerCase() as Hex] };
  } catch (error) {
    if (!(error instanceof DecryptRefusedError)) throw error;
    return { refusal: { tried, by: error.refusedBy, decoded: null, raw: error.networkMessage } };
  }
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

/** Nights the attempts can aim at, found with plain reads. */
export interface Targets {
  /** This guest's night in progress. */
  readonly live: bigint | null;
  /** A finished night to tamper with: this guest's last one if finished, else the most recent finished one. */
  readonly finished: bigint | null;
  /** The most recent night of another player with at least one move, to copy a sealed move from. */
  readonly other: bigint | null;
}

/** How many of the latest nights are read to find targets. */
const TARGET_SCAN = 24;

export async function findTargets(player: Address): Promise<Targets> {
  const [live, last, count] = await Promise.all([readNightInProgress(player), readLastNightOf(player), readNightCount()]);

  let finished: bigint | null = null;
  if (last !== 0n && last !== live) finished = last;

  let other: bigint | null = null;
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < TARGET_SCAN; id -= 1n) ids.push(id);
  for (let start = 0; start < ids.length && (finished === null || other === null); start += 6) {
    const batch = await Promise.all(ids.slice(start, start + 6).map((id) => readNightFacts(id)));
    for (const facts of batch) {
      if (finished === null && facts.finished) finished = facts.id;
      if (other === null && facts.acted > 0 && facts.player.toLowerCase() !== player.toLowerCase()) other = facts.id;
    }
  }
  return { live: live === 0n ? null : live, finished, other };
}

// ---------------------------------------------------------------------------
// 1. Read your own number during the night
// ---------------------------------------------------------------------------

export async function tryReadOwnNumber(guest: Guest, id: bigint): Promise<AttemptResult> {
  const facts = await readNightFacts(id);
  if (facts.player.toLowerCase() !== guest.address.toLowerCase()) {
    return unavailable(`Night #${id} is not this guest's night. Start one of your own to try this.`);
  }
  if (facts.finished) {
    return unavailable(`Night #${id} is over and its number is public now. Start a new night to try this.`);
  }
  const handle = await readNumberHandle(id);
  const acl = await readAclFacts(handle, [guest.address]);
  const allowed = acl.allowed[0]?.allowed ?? false;
  const observations: Observation[] = [
    { label: "Number handle", value: handle },
    { label: "Encrypted type", value: handleType(handle) ?? "unknown" },
    { label: `ACL persistAllowed(handle, you)`, value: yesNo(allowed), ok: !allowed },
  ];

  const answer = await decryptionRefusal("Decrypt my own number with my guest key", guest, handle);
  if ("value" in answer) {
    return {
      outcome: "breached",
      summary: `The key network decrypted the player's own number mid-night: ${String(answer.value)}. This must never happen.`,
      refusals: [],
      observations,
      txs: [],
    };
  }
  return {
    outcome: "refused",
    summary: `Refused. Your number is on no account's access list while night #${id} is played, yours included.`,
    refusals: [answer.refusal],
    observations,
    txs: [],
  };
}

// ---------------------------------------------------------------------------
// 2. Read a ghost's coin
// ---------------------------------------------------------------------------

/** The transaction that dealt `room`: the enter for room 0, the previous room's act otherwise. */
async function dealTx(id: bigint, room: number): Promise<Hex | null> {
  const txs = await findNightTxs(id);
  const tx = room === 0 ? txs.entered : txs.acted[room - 1];
  return tx?.hash ?? null;
}

export async function tryReadCoin(guest: Guest, id: bigint): Promise<AttemptResult> {
  const facts: NightFacts = await readNightFacts(id);
  if (facts.finished) {
    return unavailable(`Night #${id} is over and its coins are public now. Try this during a night.`);
  }
  const room = facts.dealt - 1;
  const night = deployed("night").address;
  const [handles, hash] = await Promise.all([readRoomHandles(id, room), dealTx(id, room)]);
  if (hash === null) return unavailable("The public endpoints would not search the blocks of this night's deal.");

  const receipt = await withRetry(() => publicClient.getTransactionReceipt({ hash }));
  const coins = coinHandlesFromLogs(receipt.logs, { acl: aclAddress, night, ghostB: handles.ghostB, boltA: handles.boltA });
  if (coins === null) {
    return unavailable("The coin handles could not be picked out of the deal's access-control log.");
  }

  const acl = await readAclFacts(coins.coinA, [guest.address, night]);
  const [you, contract] = acl.allowed;
  const observations: Observation[] = [
    { label: `Room ${room + 1}, ghost A's coin handle`, value: coins.coinA },
    { label: "Encrypted type", value: handleType(coins.coinA) ?? "unknown" },
    { label: "ACL persistAllowed(coin, you)", value: yesNo(you?.allowed ?? false), ok: you?.allowed === false },
    { label: "ACL persistAllowed(coin, Night)", value: yesNo(contract?.allowed ?? false), ok: contract?.allowed === true },
    { label: "ACL isAllowedForDecryption(coin)", value: yesNo(acl.isPublic), ok: !acl.isPublic },
  ];

  const answer = await decryptionRefusal("Decrypt ghost A's coin with my guest key", guest, coins.coinA);
  if ("value" in answer) {
    return {
      outcome: "breached",
      summary: `The key network decrypted a ghost's coin mid-night: ${String(answer.value)}. This must never happen.`,
      refusals: [],
      observations,
      txs: [{ label: "Deal", hash }],
    };
  }
  return {
    outcome: "refused",
    summary:
      "Refused. The coin's handle is public (the access-control contract logs every grant), but only the Night may compute on it, and nobody may decrypt it until the night ends.",
    refusals: [answer.refusal],
    observations,
    txs: [{ label: `Deal of room ${room + 1}`, hash }],
  };
}

// ---------------------------------------------------------------------------
// 3. Act in someone else's night
// ---------------------------------------------------------------------------

export async function tryActInOthersNight(guest: Guest, targetId: bigint): Promise<AttemptResult> {
  const target = await readNightFacts(targetId);
  if (target.player.toLowerCase() === guest.address.toLowerCase()) {
    return unavailable(`Night #${targetId} is this guest's own night. Pick another player's night.`);
  }
  const txs = await findNightTxs(targetId);
  const lastMove = [...txs.acted].reverse().find((tx) => tx !== null) ?? null;
  if (lastMove === null) {
    return unavailable(
      txs.complete
        ? `Night #${targetId} has no move yet to copy.`
        : "The public endpoints would not search the blocks of that night.",
    );
  }

  const night = deployed("night");
  const tx = await withRetry(() => publicClient.getTransaction({ hash: lastMove.hash }));
  const decoded = decodeFunctionData({ abi: night.abi, data: tx.input });
  if (decoded.functionName !== "act") return unavailable("The copied transaction is not a move.");
  const [stay, call, proof] = decoded.args;
  const own = await readNightInProgress(guest.address);

  const abi = [...night.abi, ...inputVerifierAbi] as const;
  const simulate = (inputProof: Hex) => () =>
    publicClient.simulateContract({
      account: guest.address,
      address: night.address,
      abi,
      functionName: "act",
      args: [stay, call, inputProof],
      gas: NIGHT_GAS.act,
    });

  const copied = await simulatedRefusal(
    `act(…) from my guest with ${shortAddress(target.player)}'s sealed move and its proof`,
    own === 0n ? "the Night contract" : "the input verifier, through the Night contract",
    simulate(proof),
  );
  const unproven = await simulatedRefusal(
    `act(…) from my guest with ${shortAddress(target.player)}'s sealed handles and no proof`,
    own === 0n ? "the Night contract" : "the FHE library, through the Night contract",
    simulate("0x"),
  );

  const observations: Observation[] = [
    { label: "Target night", value: `#${targetId}, played by ${target.player}` },
    { label: "act(...) parameters", value: "a sealed choice, a sealed call and a proof: there is no night id to name" },
    { label: "Your night in progress", value: own === 0n ? "none" : `#${own}` },
  ];
  const refusals = [copied, unproven].filter((refusal): refusal is Refusal => refusal !== null);
  if (refusals.length < 2) {
    return {
      outcome: "breached",
      summary: "A copied sealed move was accepted in a simulation. This must never happen.",
      refusals,
      observations,
      txs: [{ label: "Copied move", hash: lastMove.hash }],
    };
  }
  return {
    outcome: "refused",
    summary:
      own === 0n
        ? "Refused. act() always plays the sender's own night and this guest has none. Start a night and try again to see the proof check refuse the copied move too."
        : "Refused. act() only ever plays the sender's own night, and a sealed move is bound to the account that sealed it: its proof fails for anyone else, and its bare handles are not on your access list.",
    refusals,
    observations,
    txs: [{ label: "Copied move", hash: lastMove.hash }],
  };
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// 4. Prove a night with one cleartext changed
// ---------------------------------------------------------------------------

/** Where the KMS verifier lives: the protocol's Sepolia address, or wherever the local node put it. */
async function kmsVerifierAddress(): Promise<Address> {
  if (env.chainMode !== "local") return KMS_VERIFIER_ADDRESS[env.chainMode];
  const request = publicClient.request as (args: { method: string; params: readonly unknown[] }) => Promise<unknown>;
  const metadata = (await request({ method: "fhevm_relayer_metadata", params: [] })) as { KMSVerifierAddress?: string };
  if (typeof metadata.KMSVerifierAddress !== "string" || !isAddress(metadata.KMSVerifierAddress)) {
    throw new Error("The local node did not report its KMS verifier.");
  }
  return getAddress(metadata.KMSVerifierAddress);
}

export async function tryForgeProof(sender: Address, id: bigint, index: number): Promise<AttemptResult> {
  const opened = await openNight(id);
  const original = opened.words[index];
  if (original === undefined) throw new RangeError(`There is no opened value at position ${index}.`);
  const forgedValue = tamperedValue(index, original);
  const forged = tamperWord(opened.abiEncodedCleartexts, index, forgedValue);
  const night = deployed("night");
  const abi = [...night.abi, ...kmsVerifierAbi] as const;

  const observations: Observation[] = [
    { label: "Night", value: `#${id}${opened.facts.proven ? ", already proven" : ", not proven yet"}` },
    { label: "Changed value", value: `${openedLabel(index)}: ${original} → ${forgedValue}` },
    { label: "Key network proof", value: `${(opened.decryptionProof.length - 2) / 2} bytes, unchanged` },
  ];

  const refusals: Refusal[] = [];
  const viaNight = await simulatedRefusal(
    `proveNight(${id}, cleartexts with ${openedLabel(index)} changed, the real proof)`,
    "the Night contract",
    () =>
      publicClient.simulateContract({
        account: sender,
        address: night.address,
        abi,
        functionName: "proveNight",
        args: [id, forged, opened.decryptionProof],
        gas: NIGHT_GAS.prove,
      }),
  );
  if (viaNight !== null) refusals.push(viaNight);

  // A night proves once, so a proven night refuses before the signatures are checked. The same check
  // the contract runs is then put to the KMS verifier directly, with the forged values and the honest ones.
  const signaturesChecked = viaNight === null || viaNight.decoded === null || !viaNight.decoded.startsWith("NightAlreadyProven");
  if (!signaturesChecked) {
    const verifier = await kmsVerifierAddress();
    const check = (cleartexts: Hex) =>
      withRetry(
        () =>
          publicClient.simulateContract({
            account: sender,
            address: verifier,
            abi: kmsVerifierAbi,
            functionName: "verifyDecryptionEIP712KMSSignatures",
            args: [[...opened.handles], cleartexts, opened.decryptionProof],
          }),
        READ_RETRY,
      );
    try {
      const { result } = await check(forged);
      if (result) {
        return {
          outcome: "breached",
          summary: "The KMS verifier accepted signatures over a changed value. This must never happen.",
          refusals,
          observations,
          txs: [],
        };
      }
      refusals.push({
        tried: "verifyDecryptionEIP712KMSSignatures(handles, forged cleartexts, the real proof)",
        by: "the KMS verifier",
        decoded: "returned false",
        raw: "false",
      });
    } catch (error) {
      const revert = revertOf(error);
      if (revert === null) throw error;
      refusals.push({
        tried: "verifyDecryptionEIP712KMSSignatures(handles, forged cleartexts, the real proof)",
        by: "the KMS verifier",
        decoded: formatRevert(revert),
        raw: revert.raw ?? "(the node returned no revert data)",
      });
    }
    const honest = await check(opened.abiEncodedCleartexts).then(
      ({ result }) => yesNo(result),
      (error: unknown) => {
        const revert = revertOf(error);
        return revert === null ? "could not be checked" : formatRevert(revert);
      },
    );
    observations.push({ label: "Same check with the honest values", value: honest, ok: honest === "true" });
  }

  if (refusals.length === 0) {
    return {
      outcome: "breached",
      summary: "proveNight accepted a changed value in a simulation. This must never happen.",
      refusals,
      observations,
      txs: [],
    };
  }
  return {
    outcome: "refused",
    summary:
      "Refused. The key network signed the exact 21 values, so changing any one of them breaks every signature in the proof.",
    refusals,
    observations,
    txs: [],
  };
}

// ---------------------------------------------------------------------------
// 5. Read the access list of your number
// ---------------------------------------------------------------------------

export async function readNumberAcl(guest: Guest, id: bigint): Promise<AttemptResult> {
  const facts = await readNightFacts(id);
  const night = deployed("night").address;
  const handle = await readNumberHandle(id);
  const mine = facts.player.toLowerCase() === guest.address.toLowerCase();
  const accounts: Address[] = mine ? [facts.player, night] : [facts.player, guest.address, night];
  const acl = await readAclFacts(handle, accounts);
  const allowedFor = (account: Address) =>
    acl.allowed.find((entry) => entry.account.toLowerCase() === account.toLowerCase())?.allowed ?? false;

  const observations: Observation[] = [
    { label: "Night", value: `#${id}, ${facts.finished ? "finished" : `in room ${facts.acted + 1}`}` },
    { label: "Number handle", value: handle },
    { label: "ACL contract", value: acl.acl },
    {
      label: `persistAllowed(handle, ${mine ? "you, the player" : "the player"})`,
      value: yesNo(allowedFor(facts.player)),
      ok: !allowedFor(facts.player),
    },
  ];
  if (!mine) {
    observations.push({ label: "persistAllowed(handle, you)", value: yesNo(allowedFor(guest.address)), ok: !allowedFor(guest.address) });
  }
  observations.push(
    { label: "persistAllowed(handle, Night)", value: yesNo(allowedFor(night)), ok: allowedFor(night) },
    { label: "isAllowedForDecryption(handle)", value: yesNo(acl.isPublic), ok: acl.isPublic === facts.finished },
  );
  return {
    outcome: "observed",
    summary: facts.finished
      ? "The player was never on the list. The Night was, so it could compute; since the night ended the value is public, which is how the flip and the verify page read it."
      : "The player is not on the list; only the Night contract is, so it can compute with the number without anyone being able to read it.",
    refusals: [],
    observations,
    txs: [],
  };
}
