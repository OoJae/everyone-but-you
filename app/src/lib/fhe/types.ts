/**
 * What the app needs from the confidential layer, independent of who provides it. Screens use the
 * helpers in ./index.ts; the two implementations (Sepolia through the SDK, a local Hardhat node
 * through its mock relayer) both satisfy `FheBackend`.
 */
import type { Address, Hex } from "viem";

export type FheUintType = "euint8" | "euint16" | "euint32" | "euint64" | "euint128" | "euint256";

/** One value to encrypt, tagged with the encrypted type the contract expects. */
export type FheInput =
  | { readonly type: FheUintType; readonly value: bigint }
  | { readonly type: "ebool"; readonly value: boolean }
  | { readonly type: "eaddress"; readonly value: Address };

/** Encrypted inputs ready to pass to a contract: one handle per input, in order, and one proof. */
export interface EncryptedInputs {
  readonly handles: readonly Hex[];
  readonly inputProof: Hex;
}

/** A decrypted value. Every unsigned width comes back as a bigint. */
export type Cleartext = bigint | boolean | Address;

/** A ciphertext handle and the contract that holds decryption rights over it. */
export interface HandleRef {
  readonly handle: Hex;
  readonly contractAddress: Address;
}

export type Cleartexts = Readonly<Record<Hex, Cleartext>>;

/** A public decryption with everything a contract needs to verify it. */
export interface PublicDecryption {
  readonly values: Cleartexts;
  /** The cleartexts ABI-encoded in handle order: the `cleartexts` argument of `FHE.checkSignatures`. */
  readonly abiEncodedCleartexts: Hex;
  /** The key network's signatures: the `decryptionProof` argument of `FHE.checkSignatures`. */
  readonly decryptionProof: Hex;
}

export interface FheRequestOptions {
  /** Cancels the request. */
  readonly signal?: AbortSignal;
  /** Upper bound for the whole request, in milliseconds. */
  readonly timeoutMs?: number;
}

export interface WarmUpOptions {
  /** Sign the permit covering these contracts now, so the first private decryption does not wait for it. */
  readonly contractAddresses?: readonly Address[];
  /** Download the network's encryption key now. Only worth it on a screen that will encrypt. */
  readonly encryption?: boolean;
}

export interface FheBackend {
  /** Encrypts values for one contract. The result is bound to that contract and to this guest. */
  encryptInputs(
    contractAddress: Address,
    inputs: readonly FheInput[],
    options?: FheRequestOptions,
  ): Promise<EncryptedInputs>;

  /**
   * Decrypts handles for this guest alone, in one request per contract. The permit is signed by the
   * guest key without any prompt.
   * @throws {DecryptRefusedError} when the access list does not include this guest.
   */
  decryptPrivate(refs: readonly HandleRef[], options?: FheRequestOptions): Promise<Cleartexts>;

  /**
   * Decrypts handles that a contract has made public, and returns the proof.
   * @throws {DecryptRefusedError} when a handle has not been made public.
   */
  decryptPublic(handles: readonly Hex[], options?: FheRequestOptions): Promise<PublicDecryption>;

  /** Does the slow one-time work ahead of the first real request. Safe to call more than once. */
  warmUp(options?: WarmUpOptions): Promise<void>;

  /** Releases workers and listeners. The backend must not be used afterwards. */
  dispose(): void;
}

export type DecryptKind = "private" | "public";

/**
 * A decryption was refused because the access list says no. This is the rule of the game doing its
 * job, not a fault: retrying cannot help until a contract grants access.
 */
export class DecryptRefusedError extends Error {
  readonly code = "DECRYPT_REFUSED";
  readonly kind: DecryptKind;
  /** The account that asked. Undefined for a public decryption, which has no requester. */
  readonly account: Address | undefined;
  readonly handle: Hex | undefined;
  /** The refusal exactly as the layer that issued it worded it. */
  readonly networkMessage: string;
  /** Which component said no, for display. */
  readonly refusedBy: string;

  constructor(details: {
    kind: DecryptKind;
    account?: Address;
    handle?: Hex;
    networkMessage: string;
    refusedBy: string;
    cause?: unknown;
  }) {
    super(
      details.kind === "private"
        ? `${details.account ?? "This account"} is not allowed to decrypt ${details.handle ?? "this value"}.`
        : `${details.handle ?? "This value"} has not been made public.`,
      { cause: details.cause },
    );
    this.name = "DecryptRefusedError";
    this.kind = details.kind;
    this.account = details.account;
    this.handle = details.handle;
    this.networkMessage = details.networkMessage;
    this.refusedBy = details.refusedBy;
  }
}
