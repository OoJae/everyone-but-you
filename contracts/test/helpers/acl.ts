import type { Signer } from "ethers";
import { ethers, fhevm } from "hardhat";

/**
 * The slice of the protocol's ACL contract the tests talk to directly. `allow` is open to any account
 * already on a handle's list, which is the re-grant property the game turns into a rule. A delegation
 * for user decryption is the other way to pass a value on: the delegate decrypts what the delegator may,
 * with no grant on the handle itself.
 */
const ACL_ABI = [
  "function allow(bytes32 handle, address account)",
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
  "function delegateForUserDecryption(address delegate, address contractAddress, uint64 expirationDate)",
  "function isHandleDelegatedForUserDecryption(address delegator, address delegate, address contractAddress, bytes32 handle) view returns (bool)",
  "event DelegatedForUserDecryption(address indexed delegator, address indexed delegate, address contractAddress, uint64 delegationCounter, uint64 oldExpirationDate, uint64 newExpirationDate)",
  "error SenderNotAllowed(address sender)",
];

/** The protocol's ACL contract, as configured in the given FHEVM contract. */
export async function aclOf(fhevmContract: string, runner?: Signer) {
  const { ACLAddress } = await fhevm.getCoprocessorConfig(fhevmContract);
  return new ethers.Contract(ACLAddress, ACL_ABI, runner ?? ethers.provider);
}
