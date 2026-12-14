/**
 * Decryption as a player does it: one signed request per player for a set of contracts, then any number of
 * user decryptions, retried while the coprocessor is still computing. Used by scripts/play-duel.ts.
 */
import type { Signer } from "ethers";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

/** How long to keep asking the key network for a value the coprocessor has not finished computing. */
export const DECRYPT_TIMEOUT_MS = 5 * 60_000;

/** Decrypts handles of one contract as one player. */
export type Decryptor = (contract: string, handles: string[]) => Promise<Record<string, bigint | boolean>>;

/**
 * Returns a function that decrypts handles as `player`, signing the request once for the given contracts.
 * The key network decrypts a handle only if both the player and the contract are on its access list.
 */
export async function userDecryptor(
  hre: HardhatRuntimeEnvironment,
  player: Signer,
  contracts: string[],
): Promise<Decryptor> {
  const { fhevm } = hre;
  const { publicKey, privateKey } = fhevm.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip712 = fhevm.createEIP712(publicKey, contracts, start, days);
  const signature = await player.signTypedData(
    eip712.domain,
    { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
    eip712.message,
  );
  const user = await player.getAddress();

  return async (contract, handles) => {
    const pairs = handles.map((handle) => ({ handle, contractAddress: contract }));
    const clear = await fhevm.userDecrypt(pairs, privateKey, publicKey, signature, contracts, user, start, days);
    return clear as Record<string, bigint | boolean>;
  };
}

/** Whether an error is the key network refusing an account that is not on a handle's access list. */
export function isRefusal(error: unknown): boolean {
  return /not authorized|not allowed/i.test((error as Error).message ?? String(error));
}

/** Retries a decryption while the coprocessor is still computing its ciphertexts. Refusals are final. */
export async function retry<T>(step: string, attempt: () => Promise<T>, log: (line: string) => void): Promise<T> {
  const deadline = Date.now() + DECRYPT_TIMEOUT_MS;
  for (let wait = 2_000; ; wait = Math.min(wait * 2, 20_000)) {
    try {
      return await attempt();
    } catch (error) {
      if (isRefusal(error) || Date.now() + wait > deadline) throw error;
      const message = (error as Error).message ?? String(error);
      log(`  ${step}: not ready (${message.split("\n")[0].slice(0, 120)}), retrying in ${wait / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
