/**
 * Protocol facts the app relies on directly, without going through the SDK. The addresses are
 * checked against the SDK's own chain presets by protocol.test.ts.
 */
import type { Address } from "viem";
import type { ChainMode } from "../envParse.ts";

/** The access-control contract: the single source of truth for who may decrypt which handle. */
export const ACL_ADDRESS: Readonly<Record<ChainMode, Address>> = {
  sepolia: "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D",
  local: "0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D",
};

/**
 * The KMS verifier: the contract that checks the key network's signatures on a public decryption.
 * `FHE.checkSignatures` calls it, so its errors are what a forged `proveNight` reverts with.
 *
 * The `local` entry is the SDK's Hardhat preset, which is not where @fhevm/hardhat-plugin 0.4.2 puts
 * it: that node compiles contracts against its own addresses and reports its verifier at the Sepolia
 * address in `fhevm_relayer_metadata`. Local code asks the node (see `kmsVerifierAddress` in
 * night/attempts.ts) rather than trusting this entry.
 */
export const KMS_VERIFIER_ADDRESS: Readonly<Record<ChainMode, Address>> = {
  sepolia: "0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A",
  local: "0x901F8942346f7AB3a01F6D7613119Bca447Bb030",
};

/** The KMS verifier's check and the errors it reverts with (@fhevm/host-contracts KMSVerifier.sol). */
export const kmsVerifierAbi = [
  {
    type: "function",
    name: "verifyDecryptionEIP712KMSSignatures",
    stateMutability: "nonpayable",
    inputs: [
      { name: "handlesList", type: "bytes32[]" },
      { name: "decryptedResult", type: "bytes" },
      { name: "decryptionProof", type: "bytes" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  { type: "error", name: "KMSInvalidSigner", inputs: [{ name: "invalidSigner", type: "address" }] },
  { type: "error", name: "KMSSignatureThresholdNotReached", inputs: [{ name: "numSignatures", type: "uint256" }] },
  { type: "error", name: "KMSZeroSignature", inputs: [] },
  { type: "error", name: "DeserializingDecryptionProofFail", inputs: [] },
  { type: "error", name: "EmptyDecryptionProof", inputs: [] },
  { type: "error", name: "InvalidKMSSignatures", inputs: [] },
] as const;

/**
 * Errors of the input verifier (@fhevm/host-contracts InputVerifier.sol). `FHE.fromExternal` calls it to
 * check an encrypted input's proof, which binds the input to one user and one contract: a sealed move
 * copied from someone else's transaction recovers a signer that is not a coprocessor and reverts here.
 */
export const inputVerifierAbi = [
  { type: "error", name: "DeserializingInputProofFail", inputs: [] },
  { type: "error", name: "EmptyInputProof", inputs: [] },
  { type: "error", name: "InvalidChainId", inputs: [] },
  { type: "error", name: "InvalidIndex", inputs: [] },
  { type: "error", name: "InvalidInputHandle", inputs: [] },
  { type: "error", name: "InvalidHandleVersion", inputs: [] },
  { type: "error", name: "InvalidSigner", inputs: [{ name: "signerRecovered", type: "address" }] },
  { type: "error", name: "SignatureThresholdNotReached", inputs: [{ name: "numSignatures", type: "uint256" }] },
  { type: "error", name: "ZeroSignature", inputs: [] },
  { type: "error", name: "SignaturesVerificationFailed", inputs: [] },
] as const;

/** The encrypted types, by the code a handle carries in its 31st byte (@fhevm/host-contracts FheType.sol). */
export const FHE_TYPES = ["ebool", "euint4", "euint8", "euint16", "euint32", "euint64", "euint128", "eaddress", "euint256"] as const;

export type FheTypeName = (typeof FHE_TYPES)[number];

/**
 * The encrypted type a handle was made for. A handle is 21 bytes of hash, an index byte, 8 bytes of
 * chain id, one byte of type and one of version, so the type is public. Null for anything else.
 */
export function handleType(handle: string): FheTypeName | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(handle)) return null;
  const code = Number.parseInt(handle.slice(62, 64), 16);
  return FHE_TYPES[code] ?? null;
}

/** The chain id a handle was made on (bytes 22 to 29). */
export function handleChainId(handle: string): bigint | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(handle)) return null;
  return BigInt(`0x${handle.slice(46, 62)}`);
}

/** A decryption permit names the contracts it covers, and the protocol caps the list. */
export const MAX_CONTRACTS_PER_PERMIT = 10;

export const aclAbi = [
  {
    type: "function",
    name: "persistAllowed",
    stateMutability: "view",
    inputs: [
      { name: "handle", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "isAllowedForDecryption",
    stateMutability: "view",
    inputs: [{ name: "handle", type: "bytes32" }],
    outputs: [{ name: "", type: "bool" }],
  },
  // Events from @fhevm/host-contracts ACLEvents.sol: every grant and every public mark is logged.
  {
    type: "event",
    name: "Allowed",
    anonymous: false,
    inputs: [
      { name: "caller", type: "address", indexed: true },
      { name: "account", type: "address", indexed: true },
      { name: "handle", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "AllowedForDecryption",
    anonymous: false,
    inputs: [
      { name: "caller", type: "address", indexed: true },
      { name: "handlesList", type: "bytes32[]", indexed: false },
    ],
  },
] as const;
