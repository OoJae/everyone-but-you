import type { Signer } from "ethers";
import { ethers, fhevm } from "hardhat";

/**
 * The slice of the protocol's ACL contract the tests talk to directly. `allow` is open to any account
 * already on a handle's list, which is the re-grant property the game turns into a rule.
 */
const ACL_ABI = [
  "function allow(bytes32 handle, address account)",
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
  "error SenderNotAllowed(address sender)",
];

/** The protocol's ACL contract, as configured in the given FHEVM contract. */
export async function aclOf(fhevmContract: string, runner?: Signer) {
  const { ACLAddress } = await fhevm.getCoprocessorConfig(fhevmContract);
  return new ethers.Contract(ACLAddress, ACL_ABI, runner ?? ethers.provider);
}
