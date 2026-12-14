/**
 * The confidential layer as screens use it: encrypt inputs, decrypt privately, decrypt publicly
 * with a proof, and ask the ACL who may read what.
 *
 * Call these instead of the SDK's own hooks. They work the same on Sepolia and on a local node,
 * they never persist a decrypted value, and they turn a refused decryption into one typed error.
 * The implementation is loaded on first use, so a page that never touches a ciphertext never
 * downloads the SDK.
 */
import type { Address, Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { isLocal, publicClient } from "../chain.ts";
import { env } from "../env.ts";
import { guestFromKey, type Guest } from "../guest.ts";
import { ACL_ADDRESS, aclAbi } from "./protocol.ts";
import type {
  Cleartexts,
  EncryptedInputs,
  FheBackend,
  FheInput,
  FheRequestOptions,
  HandleRef,
  PublicDecryption,
  WarmUpOptions,
} from "./types.ts";

export { DecryptRefusedError } from "./types.ts";
export type {
  Cleartext,
  Cleartexts,
  EncryptedInputs,
  FheInput,
  FheRequestOptions,
  FheUintType,
  HandleRef,
  PublicDecryption,
  WarmUpOptions,
} from "./types.ts";

/** One backend per guest address, so a replaced guest key never reuses the old key's permits. */
const backends = new Map<Address, Promise<FheBackend>>();

function backendFor(guest: Guest): Promise<FheBackend> {
  const existing = backends.get(guest.address);
  if (existing !== undefined) return existing;

  const created = isLocal
    ? import("./local.ts").then((module) => module.createLocalBackend(guest))
    : import("./relayer.ts").then((module) => module.createRelayerBackend(guest));
  backends.set(guest.address, created);
  // A failed load (a dropped connection while fetching the chunk) must not be remembered.
  created.catch(() => backends.delete(guest.address));
  return created;
}

/**
 * Puts a ready backend in place for one address, ahead of the default. The server uses it for the
 * house seat, whose encryption runs on the SDK's Node build instead of the browser bundle.
 */
export function setBackendFor(address: Address, backend: FheBackend): void {
  backends.set(address, Promise.resolve(backend));
}

/** Encrypts values that `guest` will send to `contractAddress`. Both are bound into the proof. */
export async function encryptInputs(
  guest: Guest,
  contractAddress: Address,
  inputs: readonly FheInput[],
  options?: FheRequestOptions,
): Promise<EncryptedInputs> {
  return (await backendFor(guest)).encryptInputs(contractAddress, inputs, options);
}

/**
 * Decrypts several handles for `guest` in one go. The guest key signs the permit silently.
 * @throws {DecryptRefusedError} when the guest is not on a handle's access list.
 */
export async function decryptPrivate(
  guest: Guest,
  refs: readonly HandleRef[],
  options?: FheRequestOptions,
): Promise<Cleartexts> {
  return (await backendFor(guest)).decryptPrivate(refs, options);
}

/**
 * Decrypts handles a contract has made public and returns the proof a contract can verify. Any
 * guest can ask; the answer does not depend on who does.
 * @throws {DecryptRefusedError} when a handle has not been made public.
 */
export async function decryptPublic(
  guest: Guest,
  handles: readonly Hex[],
  options?: FheRequestOptions,
): Promise<PublicDecryption> {
  return (await backendFor(guest)).decryptPublic(handles, options);
}

let reader: Guest | undefined;

/**
 * A throwaway key for public decryptions on pages that have no player, such as the verify page. It
 * lives in memory only, holds nothing and never signs a transaction: a public decryption has no
 * requester, so the answer is the same whoever asks.
 */
export function publicReader(): Guest {
  reader ??= guestFromKey("b", generatePrivateKey());
  return reader;
}

/** Starts the slow one-time setup early. Call it when a screen that will decrypt or encrypt opens. */
export async function warmUpFhe(guest: Guest, options?: WarmUpOptions): Promise<void> {
  return (await backendFor(guest)).warmUp(options);
}

/** Releases a guest's backend, for instance after its key was replaced. */
export async function disposeFhe(guest: Guest): Promise<void> {
  const backend = backends.get(guest.address);
  if (backend === undefined) return;
  backends.delete(guest.address);
  (await backend.catch(() => undefined))?.dispose();
}

/** The ACL contract of the network the app is on. */
export const aclAddress: Address = ACL_ADDRESS[env.chainMode];

/**
 * Whether the ACL lists `account` for `handle`: the same onchain fact the key network checks
 * before it decrypts for that account. A plain read; nothing is signed or decrypted.
 */
export function canDecrypt(handle: Hex, account: Address): Promise<boolean> {
  return publicClient.readContract({
    address: aclAddress,
    abi: aclAbi,
    functionName: "persistAllowed",
    args: [handle, account],
  });
}

/** Whether a contract has marked `handle` as decryptable by anyone. */
export function isPublic(handle: Hex): Promise<boolean> {
  return publicClient.readContract({
    address: aclAddress,
    abi: aclAbi,
    functionName: "isAllowedForDecryption",
    args: [handle],
  });
}
