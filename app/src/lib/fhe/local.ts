/**
 * The confidential layer for local development: a Hardhat node started from contracts/ with the
 * FHEVM plugin. The plugin keeps every cleartext in a mock coprocessor inside the node process and
 * answers relayer requests over the node's own JSON-RPC endpoint.
 *
 * What is real here: the ACL. The node asks the onchain ACL contract before it decrypts anything,
 * so a guest who is not on a handle's access list is refused exactly as on Sepolia. What is not:
 * there is no encryption. Values travel in the clear between the page and the node.
 */
import { getAddress, parseAbi, toHex, type Address, type Hex } from "viem";
import { chain, publicClient } from "../chain.ts";
import type { Guest } from "../guest.ts";
import { errorText } from "../tx.ts";
import {
  assembleInputProof,
  buildInputProofRequest,
  buildUserDecryptRequest,
  MOCK_EXTRA_DATA,
  MOCK_METHODS,
  parsePublicDecryptResponse,
  parseUserDecryptResponse,
  USER_DECRYPT_TYPES,
  type MockInputProofResponse,
} from "./localProtocol.ts";
import { MAX_CONTRACTS_PER_PERMIT } from "./protocol.ts";
import { DecryptRefusedError, type FheBackend } from "./types.ts";

const REFUSED_BY = "the Hardhat node's mock relayer, after reading the ACL contract";

const kmsVerifierAbi = parseAbi([
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
]);

interface NodeSetup {
  readonly aclAddress: Address;
  /** Verifying contract of the decryption EIP-712 domain, as the node's KMS verifier reports it. */
  readonly decryptionAddress: Address;
}

let nodeSetup: Promise<NodeSetup> | undefined;

/** Calls one of the plugin's custom JSON-RPC methods, which viem's types do not know about. */
function mockRpc<T>(method: string, params: readonly unknown[]): Promise<T> {
  const request = publicClient.request as (args: { method: string; params: readonly unknown[] }) => Promise<T>;
  return request({ method, params });
}

function loadNodeSetup(): Promise<NodeSetup> {
  nodeSetup ??= (async () => {
    let metadata: { ACLAddress: string; KMSVerifierAddress: string };
    try {
      metadata = await mockRpc(MOCK_METHODS.metadata, []);
    } catch (error) {
      throw new Error(
        "The local node does not answer FHEVM requests. Start it from contracts/ with `npm run chain`: " +
          "a plain Hardhat or Anvil node will not do.",
        { cause: error },
      );
    }
    const domain = await publicClient.readContract({
      address: getAddress(metadata.KMSVerifierAddress),
      abi: kmsVerifierAbi,
      functionName: "eip712Domain",
    });
    return { aclAddress: getAddress(metadata.ACLAddress), decryptionAddress: domain[4] };
  })();
  // A node that was not running yet should be found on the next attempt.
  nodeSetup.catch(() => {
    nodeSetup = undefined;
  });
  return nodeSetup;
}

function randomWord(): Hex {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** The first handle named in a node message, if any. */
function handleIn(message: string): Hex | undefined {
  return /0x[0-9a-fA-F]{64}/.exec(message)?.[0] as Hex | undefined;
}

/** The node's own sentence, without the JSON-RPC wrapping viem adds around it. */
function nodeMessage(error: unknown, pattern: RegExp): string | undefined {
  return pattern.exec(errorText(error))?.[0];
}

export function createLocalBackend(guest: Guest): FheBackend {
  // The mock never encrypts its answer, so the transport key is only a value the permit commits to.
  const transportPublicKey = randomWord();

  return {
    async encryptInputs(contractAddress, inputs) {
      const { aclAddress } = await loadNodeSetup();
      const request = buildInputProofRequest({
        inputs,
        randomness: inputs.map(randomWord),
        contractAddress,
        userAddress: guest.address,
        aclAddress,
        chainId: chain.id,
      });
      const response = await mockRpc<MockInputProofResponse>(MOCK_METHODS.inputProof, [request]);
      return assembleInputProof(response);
    },

    async decryptPrivate(refs) {
      if (refs.length === 0) return {};
      const { decryptionAddress } = await loadNodeSetup();

      const contractAddresses = [...new Set(refs.map((ref) => getAddress(ref.contractAddress)))];
      if (contractAddresses.length > MAX_CONTRACTS_PER_PERMIT) {
        throw new RangeError(`One permit covers at most ${MAX_CONTRACTS_PER_PERMIT} contracts.`);
      }

      const startTimestamp = BigInt(Math.floor(Date.now() / 1000));
      const durationDays = 1n;
      const signature = await guest.account.signTypedData({
        domain: { name: "Decryption", version: "1", chainId: chain.id, verifyingContract: decryptionAddress },
        types: USER_DECRYPT_TYPES,
        primaryType: "UserDecryptRequestVerification",
        message: {
          publicKey: transportPublicKey,
          contractAddresses,
          startTimestamp,
          durationDays,
          extraData: MOCK_EXTRA_DATA,
        },
      });

      const request = buildUserDecryptRequest({
        refs,
        contractAddresses,
        userAddress: guest.address,
        publicKey: transportPublicKey,
        signature,
        startTimestamp,
        durationDays,
        chainId: chain.id,
      });

      try {
        const response = await mockRpc<{ payload: { decrypted_values: string[] } }>(
          MOCK_METHODS.userDecrypt,
          [request],
        );
        return parseUserDecryptResponse(
          refs.map((ref) => ref.handle),
          response,
        );
      } catch (error) {
        const refusal = nodeMessage(error, /[^\n"]*is not authorized to user decrypt handle[^\n"!]*!?/i);
        if (refusal === undefined) throw error;
        throw new DecryptRefusedError({
          kind: "private",
          account: guest.address,
          handle: handleIn(refusal),
          networkMessage: refusal.trim(),
          refusedBy: REFUSED_BY,
          cause: error,
        });
      }
    },

    async decryptPublic(handles) {
      if (handles.length === 0) return { values: {}, abiEncodedCleartexts: "0x", decryptionProof: "0x" };
      try {
        const response = await mockRpc<{ decrypted_value: string; signatures: string[] }>(
          MOCK_METHODS.publicDecrypt,
          [{ ciphertextHandles: [...handles], extraData: MOCK_EXTRA_DATA }],
        );
        return parsePublicDecryptResponse(handles, response);
      } catch (error) {
        const refusal = nodeMessage(error, /[^\n"]*is not allowed for public decryption[^\n"!]*!?/i);
        if (refusal === undefined) throw error;
        throw new DecryptRefusedError({
          kind: "public",
          handle: handleIn(refusal),
          networkMessage: refusal.trim(),
          refusedBy: REFUSED_BY,
          cause: error,
        });
      }
    },

    async warmUp() {
      await loadNodeSetup();
    },

    dispose() {},
  };
}
