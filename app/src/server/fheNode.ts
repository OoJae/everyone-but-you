/**
 * The confidential layer on the server, for the house seat: relayer-sdk 0.4.1's Node build, the same
 * library and version the browser loads from /public (see src/lib/fhe/relayer.ts for why that one).
 *
 * Server only. A key handed to `createNodeBackend` signs its decryption permits here and never leaves
 * the process; nothing decrypted is persisted.
 */
import { getAddress, isAddress, toHex, type EIP1193Provider, type Hex } from "viem";
import { publicClient } from "../lib/chain.ts";
import type { Guest } from "../lib/guest.ts";
import {
  DecryptRefusedError,
  type Cleartext,
  type Cleartexts,
  type FheBackend,
  type FheInput,
  type FheRequestOptions,
} from "../lib/fhe/types.ts";

/** Ceiling for one relayer request (an input proof or a decryption, including its polling). */
const RELAYER_TIMEOUT_MS = 180_000;
const PERMIT_DAYS = 1;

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
interface NodeSdk {
  createInstance(config: Record<string, unknown>): Promise<FhevmInstance>;
  SepoliaConfig: Record<string, unknown>;
}

/** The SDK reads the chain itself (ACL checks, KMS signers): give it the app's failover client. */
const chainReads = {
  request: (args: { method: string; params?: unknown }) =>
    (publicClient.request as (a: { method: string; params?: unknown }) => Promise<unknown>)(args),
  on: () => undefined,
  removeListener: () => undefined,
} as unknown as EIP1193Provider;

let instanceLoad: Promise<FhevmInstance> | undefined;

/** One instance per process: it holds only public network parameters. */
function loadInstance(): Promise<FhevmInstance> {
  instanceLoad ??= (import("@zama-fhe/relayer-sdk/node") as unknown as Promise<NodeSdk>).then((sdk) =>
    sdk.createInstance({ ...sdk.SepoliaConfig, network: chainReads }),
  );
  instanceLoad.catch(() => (instanceLoad = undefined));
  return instanceLoad;
}

function toCleartext(handle: string, value: ClearValue): Cleartext {
  if (typeof value === "bigint" || typeof value === "boolean") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && isAddress(value)) return getAddress(value);
  throw new Error(`The relayer SDK returned no usable cleartext for ${handle}.`);
}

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Permit {
  readonly contracts: string[];
  readonly startTimestamp: number;
  readonly signature: string;
}

/** A backend for one server-held key. Same contract as the browser's `createRelayerBackend`. */
export function createNodeBackend(guest: Guest): FheBackend {
  let keypair: Promise<{ publicKey: string; privateKey: string }> | undefined;
  const permits = new Map<string, Promise<Permit>>();

  function transportKeys(): Promise<{ publicKey: string; privateKey: string }> {
    keypair ??= loadInstance().then((instance) => instance.generateKeypair());
    keypair.catch(() => (keypair = undefined));
    return keypair;
  }

  function permitFor(contracts: readonly string[]): Promise<Permit> {
    const sorted = [...new Set(contracts.map((address) => getAddress(address)))].sort();
    const key = sorted.join(",");
    for (const [signedFor, permit] of permits) {
      const covered = new Set(signedFor.split(","));
      if (sorted.every((address) => covered.has(address))) return permit;
    }
    const created = (async () => {
      const [instance, keys] = await Promise.all([loadInstance(), transportKeys()]);
      // A permit is good for PERMIT_DAYS: renew it well before that on a long-lived server.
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
    // Forget the permit after half its life so the next request signs a fresh one.
    setTimeout(() => permits.delete(key), (PERMIT_DAYS * 86_400_000) / 2).unref?.();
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
      const result = await instance.publicDecrypt([...handles], requestOptions(options));
      return {
        values: toCleartexts(handles, result.clearValues),
        abiEncodedCleartexts: result.abiEncodedClearValues,
        decryptionProof: result.decryptionProof,
      };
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
