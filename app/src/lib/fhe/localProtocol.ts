/**
 * The wire format of the mock relayer that a Hardhat node exposes when it runs the FHEVM plugin.
 * Pure encoding and decoding, checked against @fhevm/mock-utils 0.4.2 and the plugin's
 * FhevmProviderExtender. Nothing here is used on Sepolia.
 *
 * A handle is 32 bytes. Byte 30 is the encrypted type, which is all the decoding below needs.
 */
import {
  concat,
  getAddress,
  keccak256,
  numberToHex,
  size,
  sliceHex,
  toHex,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import type { Cleartext, FheInput } from "./types.ts";

export const MOCK_METHODS = {
  metadata: "fhevm_relayer_metadata",
  inputProof: "fhevm_relayer_v1_input_proof",
  userDecrypt: "fhevm_relayer_v1_user_decrypt",
  publicDecrypt: "fhevm_relayer_v1_public_decrypt",
} as const;

/** The plugin signs and checks every payload with this fixed extra data. */
export const MOCK_EXTRA_DATA: Hex = "0x00";

/** Type ids shared by the protocol's `FheType` and the plugin's `FhevmType` for the types we use. */
const TYPE_IDS: Readonly<Record<FheInput["type"], number>> = {
  ebool: 0,
  euint8: 2,
  euint16: 3,
  euint32: 4,
  euint64: 5,
  euint128: 6,
  eaddress: 7,
  euint256: 8,
};

const BIT_WIDTHS: Readonly<Record<FheInput["type"], number>> = {
  ebool: 1,
  euint8: 8,
  euint16: 16,
  euint32: 32,
  euint64: 64,
  euint128: 128,
  eaddress: 160,
  euint256: 256,
};

const BOOL_TYPE_ID = TYPE_IDS.ebool;
const ADDRESS_TYPE_ID = TYPE_IDS.eaddress;
const WORD_BYTES = 32;
const SIGNATURE_BYTES = 65;

/** The EIP-712 struct a guest signs to authorise a private decryption. */
export const USER_DECRYPT_TYPES = {
  UserDecryptRequestVerification: [
    { name: "publicKey", type: "bytes" },
    { name: "contractAddresses", type: "address[]" },
    { name: "startTimestamp", type: "uint256" },
    { name: "durationDays", type: "uint256" },
    { name: "extraData", type: "bytes" },
  ],
} as const;

export interface MockInputProofResponse {
  /** Handles without the 0x prefix. */
  readonly handles: readonly string[];
  /** Coprocessor signatures, 65 bytes each. */
  readonly signatures: readonly string[];
}

function ensure0x(value: string): Hex {
  return (value.startsWith("0x") ? value : `0x${value}`) as Hex;
}

function strip0x(value: string): string {
  return value.startsWith("0x") ? value.slice(2) : value;
}

/** The numeric form of an input, range-checked against its encrypted type. */
export function inputToBigInt(input: FheInput): bigint {
  if (input.type === "ebool") return input.value ? 1n : 0n;
  if (input.type === "eaddress") return BigInt(getAddress(input.value));

  const max = (1n << BigInt(BIT_WIDTHS[input.type])) - 1n;
  if (input.value < 0n || input.value > max) {
    throw new RangeError(`${input.value} does not fit in ${input.type}.`);
  }
  return input.value;
}

/** Minimal big-endian hex with an even number of digits, as the plugin's parser expects. */
function toEvenHex(value: bigint): Hex {
  const digits = value.toString(16);
  return `0x${digits.length % 2 === 0 ? digits : `0${digits}`}`;
}

/**
 * The request for `fhevm_relayer_v1_input_proof`. The node derives the handles from the
 * "ciphertext" bytes and stores each cleartext in its mock coprocessor under the matching handle.
 * @param randomness One 32-byte value per input. It stands in for encryption noise, so that
 * encrypting the same value twice yields different handles.
 */
export function buildInputProofRequest(args: {
  inputs: readonly FheInput[];
  randomness: readonly Hex[];
  contractAddress: Address;
  userAddress: Address;
  aclAddress: Address;
  chainId: number;
}) {
  const { inputs, randomness } = args;
  if (inputs.length === 0) throw new RangeError("There is nothing to encrypt.");
  if (inputs.length > 255) throw new RangeError("At most 255 values fit in one input proof.");
  if (randomness.length !== inputs.length || randomness.some((r) => size(r) !== WORD_BYTES)) {
    throw new RangeError("Each input needs its own 32 bytes of randomness.");
  }

  const typeIds = inputs.map((input) => TYPE_IDS[input.type]);
  const values = inputs.map(inputToBigInt);
  const ciphertext = keccak256(
    concat(
      inputs.flatMap((_, i) => [
        numberToHex(typeIds[i] as number, { size: 1 }),
        toHex(values[i] as bigint, { size: WORD_BYTES }),
        randomness[i] as Hex,
      ]),
    ),
  );

  return {
    contractAddress: getAddress(args.contractAddress),
    userAddress: getAddress(args.userAddress),
    ciphertextWithInputVerification: ciphertext,
    contractChainId: numberToHex(args.chainId),
    extraData: MOCK_EXTRA_DATA,
    mockData: {
      clearTextValuesBigIntHex: values.map(toEvenHex),
      metadatas: inputs.map(() => ({ blockNumber: 0, index: 0, transactionHash: zeroHash })),
      fheTypes: typeIds,
      fhevmTypes: typeIds,
      aclContractAddress: getAddress(args.aclAddress),
      random32List: [...randomness],
    },
  };
}

/** `count(1) || signers(1) || handles || signatures || extraData`: what `FHE.fromExternal` verifies. */
export function assembleInputProof(response: MockInputProofResponse): { handles: Hex[]; inputProof: Hex } {
  const handles = response.handles.map(ensure0x);
  const signatures = response.signatures.map(ensure0x);
  if (handles.some((h) => size(h) !== WORD_BYTES)) throw new Error("The node returned a malformed handle.");
  if (signatures.some((s) => size(s) !== SIGNATURE_BYTES)) {
    throw new Error("The node returned a malformed coprocessor signature.");
  }
  return {
    handles,
    inputProof: concat([
      numberToHex(handles.length, { size: 1 }),
      numberToHex(signatures.length, { size: 1 }),
      ...handles,
      ...signatures,
      MOCK_EXTRA_DATA,
    ]),
  };
}

/** The encrypted type id carried in byte 30 of a handle. */
export function handleTypeId(handle: Hex): number {
  if (size(handle) !== WORD_BYTES) throw new RangeError(`${handle} is not a 32-byte handle.`);
  return Number(BigInt(sliceHex(handle, 30, 31)));
}

/** Interprets a decrypted number according to the type its handle declares. */
export function cleartextFor(handle: Hex, value: bigint): Cleartext {
  const typeId = handleTypeId(handle);
  if (typeId === BOOL_TYPE_ID) return value !== 0n;
  if (typeId === ADDRESS_TYPE_ID) return getAddress(toHex(value, { size: 20 }));
  return value;
}

/** The request for `fhevm_relayer_v1_user_decrypt`. Hex fields travel without their 0x prefix. */
export function buildUserDecryptRequest(args: {
  refs: readonly { handle: Hex; contractAddress: Address }[];
  contractAddresses: readonly Address[];
  userAddress: Address;
  publicKey: Hex;
  signature: Hex;
  startTimestamp: bigint;
  durationDays: bigint;
  chainId: number;
}) {
  return {
    handleContractPairs: args.refs.map((ref) => ({
      handle: ref.handle,
      contractAddress: getAddress(ref.contractAddress),
    })),
    requestValidity: {
      startTimestamp: args.startTimestamp.toString(),
      durationDays: args.durationDays.toString(),
    },
    contractsChainId: args.chainId.toString(),
    contractAddresses: args.contractAddresses.map((address) => getAddress(address)),
    userAddress: getAddress(args.userAddress),
    signature: strip0x(args.signature),
    publicKey: strip0x(args.publicKey),
    extraData: MOCK_EXTRA_DATA,
  };
}

/**
 * A cleartext as the mock coprocessor stores it: a value computed on chain is kept as `bigint.toString()`
 * (decimal, "30"), an input as 0x-prefixed hex ("0x1e"). The plugin itself reads both with
 * `ethers.toBigInt`, which is `BigInt` on the string; so does this.
 */
export function parseMockCleartext(raw: string): bigint {
  if (!/^(0x[0-9a-fA-F]+|\d+)$/.test(raw)) throw new Error(`The node returned "${raw}", which is not a number.`);
  return BigInt(raw);
}

/** Pairs the node's `decrypted_values` with the handles that were asked for, in order. */
export function parseUserDecryptResponse(
  handles: readonly Hex[],
  response: { payload: { decrypted_values: readonly string[] } },
): Record<Hex, Cleartext> {
  const values = response.payload.decrypted_values;
  if (values.length !== handles.length) {
    throw new Error(`Asked for ${handles.length} values and the node returned ${values.length}.`);
  }
  const result: Record<Hex, Cleartext> = {};
  handles.forEach((handle, i) => {
    const raw = values[i] as string;
    // The node answers "0x" for a handle its mock coprocessor has never seen.
    if (strip0x(raw) === "") throw new Error(`The node holds no cleartext for ${handle}.`);
    result[handle] = cleartextFor(handle, parseMockCleartext(raw));
  });
  return result;
}

/**
 * Turns the node's public decryption into what a contract verifies: the cleartexts are one 32-byte
 * word per handle, and the proof is `signers(1) || signatures || extraData`.
 */
export function parsePublicDecryptResponse(
  handles: readonly Hex[],
  response: { decrypted_value: string; signatures: readonly string[] },
): { values: Record<Hex, Cleartext>; abiEncodedCleartexts: Hex; decryptionProof: Hex } {
  const abiEncodedCleartexts = ensure0x(response.decrypted_value);
  if (size(abiEncodedCleartexts) !== handles.length * WORD_BYTES) {
    throw new Error("The node's cleartexts do not match the handles that were asked for.");
  }
  const signatures = response.signatures.map(ensure0x);
  if (signatures.length === 0 || signatures.some((s) => size(s) !== SIGNATURE_BYTES)) {
    throw new Error("The node returned no usable key-network signature.");
  }

  const values: Record<Hex, Cleartext> = {};
  handles.forEach((handle, i) => {
    const word = sliceHex(abiEncodedCleartexts, i * WORD_BYTES, (i + 1) * WORD_BYTES);
    values[handle] = cleartextFor(handle, BigInt(word));
  });

  return {
    values,
    abiEncodedCleartexts,
    decryptionProof: concat([numberToHex(signatures.length, { size: 1 }), ...signatures, MOCK_EXTRA_DATA]),
  };
}
