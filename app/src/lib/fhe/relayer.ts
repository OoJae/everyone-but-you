/**
 * The confidential layer on Sepolia, through @zama-fhe/relayer-sdk 0.4.1.
 *
 * Why this and not @zama-fhe/sdk: on December 14, 2026, private decryptions sent by @zama-fhe/sdk
 * 3.9.2 (a v1 `extraData` naming KMS context 7) stayed "queued" at the Sepolia relayer for minutes and
 * never completed, while the same handles, for the same guest key, decrypted in 5 to 9 seconds through
 * relayer-sdk 0.4.1 (`extraData` 0x00), the library the contracts' scripts and tests use. The game
 * cannot wait on a queue that does not move, so the browser uses the path that was measured working.
 *
 * The SDK's browser bundle is served from /public (relayer-sdk-js.umd.js plus its two WASM files and
 * its worker helper, which it loads from the site root) and loaded with a script tag on first use, so
 * a page that never touches a ciphertext never downloads it.
 *
 * Nothing is persisted: the transport key pair and the signed permits live in memory, per guest.
 */
import { getAddress, isAddress, toHex, type EIP1193Provider, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import type { Guest } from "../guest.ts";
import {
  DecryptRefusedError,
  type Cleartext,
  type Cleartexts,
  type FheBackend,
  type FheInput,
  type FheRequestOptions,
} from "./types.ts";

/** Ceiling for one relayer request (an input proof or a decryption, including its polling). */
const RELAYER_TIMEOUT_MS = 120_000;

/** How long a signed permit is valid. One silent signature per guest and contract set. */
const PERMIT_DAYS = 1;

const SCRIPT_SRC = "/relayer-sdk-js.umd.js";

// The subset of relayer-sdk 0.4.1's web API this module uses, as declared in its lib/web.d.ts.
type ClearValue = bigint | boolean | `0x${string}`;
interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
}
interface EncryptedInputBuilder {
  addBool(value: boolean): EncryptedInputBuilder;
  add8(value: bigint): EncryptedInputBuilder;
  add16(value: bigint): EncryptedInputBuilder;
  add32(value: bigint): EncryptedInputBuilder;
  add64(value: bigint): EncryptedInputBuilder;
  add128(value: bigint): EncryptedInputBuilder;
  add256(value: bigint): EncryptedInputBuilder;
  addAddress(value: string): EncryptedInputBuilder;
  encrypt(options?: RequestOptions): Promise<{ handles: Uint8Array[]; inputProof: Uint8Array }>;
}
interface Eip712 {
  domain: Record<string, unknown>;
  types: { UserDecryptRequestVerification: readonly { name: string; type: string }[] };
  message: Record<string, unknown>;
}
interface FhevmInstance {
  createEncryptedInput(contractAddress: string, userAddress: string): EncryptedInputBuilder;
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(publicKey: string, contractAddresses: string[], startTimestamp: number, durationDays: number): Eip712;
  userDecrypt(
    handles: { handle: string; contractAddress: string }[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contractAddresses: string[],
    userAddress: string,
    startTimestamp: number,
    durationDays: number,
    options?: RequestOptions,
  ): Promise<Readonly<Record<string, ClearValue>>>;
  publicDecrypt(
    handles: string[],
    options?: RequestOptions,
  ): Promise<{ clearValues: Readonly<Record<string, ClearValue>>; abiEncodedClearValues: Hex; decryptionProof: Hex }>;
}
interface RelayerSdk {
  initSDK(options?: { thread?: number }): Promise<boolean>;
  createInstance(config: Record<string, unknown>): Promise<FhevmInstance>;
  SepoliaConfig: Record<string, unknown>;
}

declare global {
  interface Window {
    relayerSDK?: RelayerSdk;
  }
}

let sdkLoad: Promise<RelayerSdk> | undefined;

/** Loads the bundle with a script tag and initialises its WASM, once per page. */
function loadSdk(): Promise<RelayerSdk> {
  sdkLoad ??= new Promise<RelayerSdk>((resolve, reject) => {
    if (window.relayerSDK !== undefined) return resolve(window.relayerSDK);
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () =>
      window.relayerSDK === undefined
        ? reject(new Error(`${SCRIPT_SRC} loaded but did not define the relayer SDK.`))
        : resolve(window.relayerSDK);
    script.onerror = () => reject(new Error(`Could not load ${SCRIPT_SRC}. Check the connection and reload.`));
    document.head.appendChild(script);
  }).then(async (sdk) => {
    await sdk.initSDK();
    return sdk;
  });
  // A failed load (a dropped connection) must not be remembered.
  sdkLoad.catch(() => (sdkLoad = undefined));
  return sdkLoad;
}

/**
 * The SDK reads the chain itself (ACL checks, KMS signers). Handing it our client instead of a URL
 * gives those reads the same failover as the rest of the app.
 */
const chainReads = {
  request: (args: { method: string; params?: unknown }) =>
    (publicClient.request as (a: { method: string; params?: unknown }) => Promise<unknown>)(args),
  on: () => undefined,
  removeListener: () => undefined,
} as unknown as EIP1193Provider;

let instanceLoad: Promise<FhevmInstance> | undefined;

/** One SDK instance for the page: it holds only public network parameters, never a guest's secrets. */
function loadInstance(): Promise<FhevmInstance> {
  instanceLoad ??= loadSdk().then((sdk) => sdk.createInstance({ ...sdk.SepoliaConfig, network: chainReads }));
  instanceLoad.catch(() => (instanceLoad = undefined));
  return instanceLoad;
}

function toCleartext(handle: string, value: ClearValue): Cleartext {
  if (typeof value === "bigint" || typeof value === "boolean") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && isAddress(value)) return getAddress(value);
  throw new Error(`The relayer SDK returned no usable cleartext for ${handle}.`);
}

/** Maps the SDK's answer onto the handles as the caller spelled them, whatever case the SDK used. */
function toCleartexts(requested: readonly Hex[], values: Readonly<Record<string, ClearValue>>): Cleartexts {
  const byLower = new Map<string, ClearValue>();
  for (const [handle, value] of Object.entries(values)) byLower.set(handle.toLowerCase(), value);
  const result: Record<Hex, Cleartext> = {};
  for (const handle of requested) {
    const value = byLower.get(handle.toLowerCase());
    if (value === undefined) throw new Error(`The relayer answered without a value for ${handle}.`);
    result[handle] = toCleartext(handle, value);
  }
  return result;
}

function requestOptions(options: FheRequestOptions | undefined): RequestOptions {
  return { signal: options?.signal, timeout: options?.timeoutMs ?? RELAYER_TIMEOUT_MS };
}

function addInput(builder: EncryptedInputBuilder, input: FheInput): void {
  switch (input.type) {
    case "ebool":
      builder.addBool(input.value);
      return;
    case "eaddress":
      builder.addAddress(input.value);
      return;
    case "euint8":
      builder.add8(input.value);
      return;
    case "euint16":
      builder.add16(input.value);
      return;
    case "euint32":
      builder.add32(input.value);
      return;
    case "euint64":
      builder.add64(input.value);
      return;
    case "euint128":
      builder.add128(input.value);
      return;
    case "euint256":
      builder.add256(input.value);
      return;
  }
}

const PRIVATE_REFUSAL = /is not authorized to user decrypt handle (0x[0-9a-fA-F]{64})/;
const PUBLIC_REFUSAL = /(0x[0-9a-fA-F]{64})[^]*not allowed for public decryption|not allowed for public decryption[^]*?(0x[0-9a-fA-F]{64})/;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Permit {
  readonly contracts: string[];
  readonly startTimestamp: number;
  readonly signature: string;
}

export function createRelayerBackend(guest: Guest): FheBackend {
  // The promise is memoised, not the value: two concurrent first calls must share one key pair, or a
  // permit gets signed for one public key while the request carries the other, and the gateway
  // rejects the request ("Transaction simulation failed").
  let keypair: Promise<{ publicKey: string; privateKey: string }> | undefined;
  const permits = new Map<string, Promise<Permit>>();

  function transportKeys(): Promise<{ publicKey: string; privateKey: string }> {
    keypair ??= loadInstance().then((instance) => instance.generateKeypair());
    keypair.catch(() => (keypair = undefined));
    return keypair;
  }

  /** A permit for exactly this set of contracts, signed silently by the guest key and kept in memory. */
  function permitFor(contracts: readonly string[]): Promise<Permit> {
    const sorted = [...new Set(contracts.map((address) => getAddress(address)))].sort();
    const key = sorted.join(",");
    // Any permit already signed for a superset of these contracts covers this request too.
    for (const [signedFor, permit] of permits) {
      const covered = new Set(signedFor.split(","));
      if (sorted.every((address) => covered.has(address))) return permit;
    }

    const created = (async () => {
      const [instance, keys] = await Promise.all([loadInstance(), transportKeys()]);
      const startTimestamp = Math.floor(Date.now() / 1000);
      const eip712 = instance.createEIP712(keys.publicKey, sorted, startTimestamp, PERMIT_DAYS);
      const signature = await guest.account.signTypedData({
        domain: eip712.domain,
        types: { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
        primaryType: "UserDecryptRequestVerification",
        message: eip712.message,
      } as Parameters<typeof guest.account.signTypedData>[0]);
      return { contracts: sorted, startTimestamp, signature: signature.slice(2) };
    })();
    permits.set(key, created);
    created.catch(() => permits.delete(key));
    return created;
  }

  return {
    async encryptInputs(contractAddress, inputs, options) {
      const instance = await loadInstance();
      const builder = instance.createEncryptedInput(contractAddress, guest.address);
      for (const input of inputs) addInput(builder, input);
      const { handles, inputProof } = await builder.encrypt(requestOptions(options));
      return { handles: handles.map((handle) => toHex(handle)), inputProof: toHex(inputProof) };
    },

    async decryptPrivate(refs, options) {
      if (refs.length === 0) return {};
      const [instance, keys, permit] = await Promise.all([
        loadInstance(),
        transportKeys(),
        permitFor(refs.map((ref) => ref.contractAddress)),
      ]);
      try {
        const values = await instance.userDecrypt(
          refs.map((ref) => ({ handle: ref.handle, contractAddress: ref.contractAddress })),
          keys.privateKey,
          keys.publicKey,
          permit.signature,
          permit.contracts,
          guest.address,
          permit.startTimestamp,
          PERMIT_DAYS,
          requestOptions(options),
        );
        return toCleartexts(
          refs.map((ref) => ref.handle),
          values,
        );
      } catch (error) {
        const refusal = PRIVATE_REFUSAL.exec(messageOf(error));
        if (refusal === null) throw error;
        // The SDK reads ACL.persistAllowed on Sepolia before it contacts the relayer, and refuses by
        // itself when the answer is no.
        throw new DecryptRefusedError({
          kind: "private",
          account: guest.address,
          handle: refusal[1] as Hex,
          networkMessage: messageOf(error),
          refusedBy: "the relayer SDK's read of the ACL contract on Sepolia, made before any relayer request",
          cause: error,
        });
      }
    },

    async decryptPublic(handles, options) {
      const instance = await loadInstance();
      try {
        const result = await instance.publicDecrypt([...handles], requestOptions(options));
        return {
          values: toCleartexts(handles, result.clearValues),
          abiEncodedCleartexts: result.abiEncodedClearValues,
          decryptionProof: result.decryptionProof,
        };
      } catch (error) {
        const refusal = PUBLIC_REFUSAL.exec(messageOf(error));
        if (refusal === null) throw error;
        throw new DecryptRefusedError({
          kind: "public",
          handle: (refusal[1] ?? refusal[2]) as Hex | undefined,
          networkMessage: messageOf(error),
          refusedBy: "the relayer SDK's read of the ACL contract on Sepolia, made before any relayer request",
          cause: error,
        });
      }
    },

    async warmUp(options) {
      await loadInstance();
      const contracts = options?.contractAddresses ?? [];
      if (contracts.length > 0) await permitFor(contracts);
    },

    dispose() {
      keypair = undefined;
      permits.clear();
    },
  };
}
