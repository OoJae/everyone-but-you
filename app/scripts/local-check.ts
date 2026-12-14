/**
 * End-to-end check of local mode, without a browser. It drives the same modules the app's screens
 * use (guest accounts, the gas sponsor, sendTx, the confidential helpers) against a Hardhat node
 * started from contracts/ and walks the whole Smoke flow:
 *
 *   draw -> wearer refused -> reader decrypts -> publish -> public decrypt -> prove onchain
 *
 * Run it from app/ with the node up:
 *
 *   NEXT_PUBLIC_CHAIN=local node scripts/local-check.ts
 *
 * Set NEXT_PUBLIC_LOCAL_RPC_URL when the node is not on port 8545, and NEXT_PUBLIC_SMOKE_ADDRESS to
 * use an existing deployment. Without an address the script deploys Smoke itself from the compiled
 * artifact in contracts/artifacts (run `npm run compile` there first).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWalletClient, formatEther, type Address, type Hex } from "viem";
import { generatePrivateKey, mnemonicToAccount } from "viem/accounts";
import { chain, createTransport, isLocal, publicClient, rpcUrls } from "../src/lib/chain.ts";
import { contracts, SMOKE_GAS } from "../src/lib/contracts.ts";
import {
  canDecrypt,
  decryptPrivate,
  decryptPublic,
  DecryptRefusedError,
  encryptInputs,
  isPublic,
} from "../src/lib/fhe/index.ts";
import { guestFromKey } from "../src/lib/guest.ts";
import { sendTx } from "../src/lib/tx.ts";
import { fundGuest } from "../src/server/sponsor.ts";

const SMOKE_ARTIFACT = new URL("../../contracts/artifacts/contracts/Smoke.sol/Smoke.json", import.meta.url);
const smokeAbi = contracts.smoke.abi;

async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    const result = await run();
    console.log(`ok    ${label}  (${((performance.now() - startedAt) / 1000).toFixed(2)} s)`);
    return result;
  } catch (error) {
    console.log(`FAIL  ${label}`);
    throw error;
  }
}

async function deploySmoke(): Promise<Address> {
  const artifact = JSON.parse(readFileSync(SMOKE_ARTIFACT, "utf8")) as { bytecode: Hex };
  // Account #0 of the well-known Hardhat test mnemonic: it exists only on local nodes.
  const deployer = createWalletClient({
    account: mnemonicToAccount("test test test test test test test test test test test junk"),
    chain,
    transport: createTransport(),
  });
  const hash = await deployer.deployContract({ abi: smokeAbi, bytecode: artifact.bytecode });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  assert.ok(receipt.contractAddress, "the deployment has no contract address");
  return receipt.contractAddress;
}

async function main(): Promise<void> {
  assert.ok(isLocal, "Set NEXT_PUBLIC_CHAIN=local: this script must never run against Sepolia.");
  console.log(`node: ${rpcUrls[0]}  chain id: ${chain.id}`);

  const smoke = contracts.smoke.address ?? (await step("deploy Smoke from the compiled artifact", deploySmoke));
  console.log(`Smoke: ${smoke}`);

  const wearer = guestFromKey("a", generatePrivateKey());
  const reader = guestFromKey("b", generatePrivateKey());

  await step("sponsor funds both guests", async () => {
    for (const guest of [wearer, reader]) {
      const outcome = await fundGuest(guest.address, "local-check");
      assert.equal(outcome.funded, true);
      if (outcome.funded) await publicClient.waitForTransactionReceipt({ hash: outcome.txHash });
    }
    const again = await fundGuest(wearer.address, "local-check");
    assert.equal(again.funded, false, "a funded guest must not be topped up again");
  });

  const draw = await step("wearer draws, naming the reader", () =>
    sendTx({
      guest: wearer,
      address: smoke,
      abi: smokeAbi,
      functionName: "draw",
      args: [reader.address],
      gas: SMOKE_GAS.draw,
    }),
  );

  const handle = await publicClient.readContract({
    address: smoke,
    abi: smokeAbi,
    functionName: "numberOf",
    args: [wearer.address],
  });
  const ref = { handle, contractAddress: smoke };

  await step("the ACL lists the reader and the contract, not the wearer", async () => {
    assert.equal(await canDecrypt(handle, wearer.address), false);
    assert.equal(await canDecrypt(handle, reader.address), true);
    assert.equal(await canDecrypt(handle, smoke), true);
    assert.equal(await isPublic(handle), false);
  });

  const refusal = await step("the wearer's decryption is refused", async () => {
    try {
      await decryptPrivate(wearer, [ref]);
    } catch (error) {
      assert.ok(error instanceof DecryptRefusedError, `expected a refusal, got ${String(error)}`);
      return error;
    }
    throw new Error("the wearer decrypted their own number");
  });
  console.log(`      refused by ${refusal.refusedBy}`);
  console.log(`      "${refusal.networkMessage}"`);

  const value = await step("the reader decrypts the wearer's number", async () => {
    const cleartext = (await decryptPrivate(reader, [ref]))[handle];
    assert.equal(typeof cleartext, "bigint");
    assert.ok((cleartext as bigint) >= 0n && (cleartext as bigint) < 64n, `out of range: ${cleartext}`);
    return cleartext as bigint;
  });
  console.log(`      the number is ${value}`);

  await step("a public decryption is refused before publish", async () => {
    await assert.rejects(decryptPublic(reader, [handle]), DecryptRefusedError);
  });

  const publish = await step("wearer publishes", () =>
    sendTx({ guest: wearer, address: smoke, abi: smokeAbi, functionName: "publish", args: [], gas: SMOKE_GAS.publish }),
  );

  const opened = await step("public decryption with proof", async () => {
    const result = await decryptPublic(reader, [handle]);
    assert.equal(result.values[handle], value);
    return result;
  });

  const prove = await step("anyone proves the number onchain", () =>
    sendTx({
      guest: reader,
      address: smoke,
      abi: smokeAbi,
      functionName: "prove",
      args: [wearer.address, opened.abiEncodedCleartexts, opened.decryptionProof],
      gas: SMOKE_GAS.prove,
    }),
  );

  await step("the contract recorded the proven value", async () => {
    const [done, proven] = await publicClient.readContract({
      address: smoke,
      abi: smokeAbi,
      functionName: "proven",
      args: [wearer.address],
    });
    assert.equal(done, true);
    assert.equal(BigInt(proven), value);
  });

  await step("a forged cleartext is rejected before it is sent", async () => {
    const forged = `0x${((value + 1n) % 64n).toString(16).padStart(64, "0")}` as Hex;
    await assert.rejects(
      sendTx({
        guest: reader,
        address: smoke,
        abi: smokeAbi,
        functionName: "prove",
        args: [wearer.address, forged, opened.decryptionProof],
        gas: SMOKE_GAS.prove,
      }),
      /InvalidKMSSignatures|KMSInvalidSigner|reverted/,
    );
  });

  await step("encrypting inputs returns one handle per value and a proof", async () => {
    const encrypted = await encryptInputs(wearer, smoke, [
      { type: "euint8", value: 42n },
      { type: "ebool", value: true },
    ]);
    assert.equal(encrypted.handles.length, 2);
    assert.match(encrypted.inputProof, /^0x0201/);
  });

  console.log("\ngas used  (limit)");
  for (const [name, result, limit] of [
    ["draw", draw, SMOKE_GAS.draw],
    ["publish", publish, SMOKE_GAS.publish],
    ["prove", prove, SMOKE_GAS.prove],
  ] as const) {
    console.log(`  ${name.padEnd(8)} ${result.receipt.gasUsed}  (${limit})`);
  }
  console.log(`\nwearer balance left: ${formatEther(await publicClient.getBalance({ address: wearer.address }))} ETH`);
  console.log("local mode works end to end");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
