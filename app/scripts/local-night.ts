/**
 * Whole Nights on a local Hardhat node, driven by the app's own modules: the chain driver the /night
 * screen plays with, the break-it attempts, and the verify page's replay. It deploys the tokens, the
 * chip ledger, the faucet and the Night from the compiled artifacts, registers and seeds the table,
 * then checks, with assertions:
 *
 *   - a night entered, played through three rooms, flipped and proven by `ChainDriver`, with
 *     `handles()`, `played()` and `mirror()` along the way;
 *   - a reload in the middle of a night: a fresh driver for the same guest resumes it;
 *   - every break-it attempt refused (or observed) as designed, including a forged proof against an
 *     unproven night and against a proven one;
 *   - an expired night opened, replayed and proven;
 *   - the verify page's replay of each night matching what the contract opened and recorded.
 *
 * It ends with the gas each kind of transaction used against the limits in src/lib/contracts.ts.
 *
 * Run from app/ with a node started by `npm run chain` in contracts/ (compile first):
 *
 *   NEXT_PUBLIC_CHAIN=local node scripts/local-night.ts
 *
 * Set NEXT_PUBLIC_LOCAL_RPC_URL when the node is not on http://127.0.0.1:8545. The script refuses to
 * run against anything but a local chain.
 *
 * With `--deploy-only` it deploys (Smoke included), prints the variables for app/.env.local and stops,
 * so `npm run dev` can play against the node in a browser:
 *
 *   NEXT_PUBLIC_CHAIN=local node --import ./scripts/test-hooks.ts scripts/local-night.ts --deploy-only
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const RPC = process.env.NEXT_PUBLIC_LOCAL_RPC_URL || "http://127.0.0.1:8545";
const HARDHAT_TEST_MNEMONIC = "test test test test test test test test test test test junk";
const DRIP_CHIPS = 100n;
const HOUSE_CHIPS = 100_000n;

assert.equal(process.env.NEXT_PUBLIC_CHAIN, "local", "Set NEXT_PUBLIC_CHAIN=local: this script must never run against Sepolia.");

const chain = { ...hardhat, rpcUrls: { default: { http: [RPC] } } };
const client = createPublicClient({ chain, transport: http(RPC) });
const owner = createWalletClient({ account: mnemonicToAccount(HARDHAT_TEST_MNEMONIC), chain, transport: http(RPC) });

function artifact(path: string): { abi: Abi; bytecode: Hex } {
  return JSON.parse(readFileSync(new URL(`../../contracts/artifacts/contracts/${path}.json`, import.meta.url), "utf8"));
}

async function deploy(path: string, args: readonly unknown[] = []): Promise<Address> {
  const { abi, bytecode } = artifact(path);
  const hash = await owner.deployContract({ abi, bytecode, args });
  const receipt = await client.waitForTransactionReceipt({ hash });
  assert.ok(receipt.contractAddress, `${path} has no address`);
  return receipt.contractAddress;
}

async function ownerCall(address: Address, path: string, functionName: string, args: readonly unknown[]): Promise<void> {
  const hash = await owner.writeContract({ address, abi: artifact(path).abi, functionName, args });
  const receipt = await client.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success", `${functionName} reverted`);
}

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

async function main(): Promise<void> {
  const chainId = await client.getChainId();
  assert.equal(chainId, 31337, `expected a local chain (31337), got ${chainId}`);
  console.log(`node: ${RPC}`);

  // ---- Deploy and set up, as contracts/deploy does on Sepolia --------------------------------
  const addresses = await step("deploy tokens, ledger, faucet and Night", async () => {
    const usdt = await deploy("mocks/USDTMock.sol/USDTMock");
    const cusdt = await deploy("mocks/ConfidentialUSDTMock.sol/ConfidentialUSDTMock", [usdt]);
    const ledger = await deploy("ChipLedger.sol/ChipLedger", [cusdt, owner.account.address]);
    const faucet = await deploy("Faucet.sol/Faucet", [usdt, cusdt, ledger, DRIP_CHIPS, owner.account.address]);
    const night = await deploy("Night.sol/Night", [ledger]);
    await ownerCall(ledger, "ChipLedger.sol/ChipLedger", "registerTable", [night]);
    await ownerCall(faucet, "Faucet.sol/Faucet", "seed", [night, HOUSE_CHIPS]);
    return { usdt, cusdt, ledger, faucet, night };
  });
  console.log(`      Night ${addresses.night}, ledger ${addresses.ledger}, faucet ${addresses.faucet}`);

  if (process.argv.includes("--deploy-only")) {
    const smoke = await deploy("Smoke.sol/Smoke");
    console.log("\n# app/.env.local");
    console.log("NEXT_PUBLIC_CHAIN=local");
    console.log(`NEXT_PUBLIC_LOCAL_RPC_URL=${RPC}`);
    console.log(`NEXT_PUBLIC_NIGHT_ADDRESS=${addresses.night}`);
    console.log(`NEXT_PUBLIC_CHIP_LEDGER_ADDRESS=${addresses.ledger}`);
    console.log(`NEXT_PUBLIC_FAUCET_ADDRESS=${addresses.faucet}`);
    console.log(`NEXT_PUBLIC_SMOKE_ADDRESS=${smoke}`);
    console.log(`NEXT_PUBLIC_CUSDT_ADDRESS=${addresses.cusdt}`);
    console.log(`NEXT_PUBLIC_USDT_ADDRESS=${addresses.usdt}`);
    return;
  }

  // The app reads its addresses when its modules load, so they are imported only now.
  process.env.NEXT_PUBLIC_NIGHT_ADDRESS = addresses.night;
  process.env.NEXT_PUBLIC_CHIP_LEDGER_ADDRESS = addresses.ledger;
  process.env.NEXT_PUBLIC_FAUCET_ADDRESS = addresses.faucet;
  process.env.NEXT_PUBLIC_CUSDT_ADDRESS = addresses.cusdt;
  process.env.NEXT_PUBLIC_USDT_ADDRESS = addresses.usdt;

  const { guestFromKey } = await import("../src/lib/guest.ts");
  const { ChainDriver } = await import("../src/lib/night/chain.ts");
  const attempts = await import("../src/lib/night/attempts.ts");
  const { openNight, readNightFacts, findNightTxs, readNumberHandle } = await import("../src/lib/night/onchain.ts");
  const { explainNight } = await import("../src/lib/night/explain.ts");
  const { readAclHistory } = await import("../src/lib/fhe/acl.ts");
  const { NIGHT_GAS } = await import("../src/lib/contracts.ts");
  const { OPENED_INDEX } = await import("../src/lib/night/opened.ts");
  const { publicClient } = await import("../src/lib/chain.ts");
  type Guest = ReturnType<typeof guestFromKey>;
  type Stage = Parameters<InstanceType<typeof ChainDriver>["enter"]>[0];

  const gasUsed = new Map<string, bigint[]>();
  const record = async (kind: string, hash: Hex) => {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    gasUsed.set(kind, [...(gasUsed.get(kind) ?? []), receipt.gasUsed]);
  };

  /** A guest with test ETH: the sponsor route is a web route, so the script pays directly. */
  const newGuest = async (seat: "a" | "b"): Promise<Guest> => {
    const guest = guestFromKey(seat, generatePrivateKey());
    const hash = await owner.sendTransaction({ to: guest.address, value: parseEther("1") });
    await client.waitForTransactionReceipt({ hash });
    return guest;
  };

  const stages: string[] = [];
  const onStage: Stage = (stage) => stages.push(stage.kind);

  // ---- Night 1: enter, read, reload, finish, flip ----------------------------------------------
  const player = await newGuest("a");
  const first = new ChainDriver(player);
  assert.equal(await first.check(), null, "the driver's read-only check should pass");

  const room0 = await step("enter: drip chips, escrow, deal room 1, decrypt it", () => first.enter(onStage));
  console.log(`      room 1: ghosts ${room0.ghostA + 1} and ${room0.ghostB + 1}, bolted ${room0.boltA}/${room0.boltB}; stages ${stages.join(" > ")}`);
  assert.equal(room0.room, 0);
  const nightId = first.nightId;
  assert.ok(nightId !== null);

  await step("handles() and played() after entering", async () => {
    const book = first.handles();
    assert.ok(book !== null && book.number !== null && book.rooms.length === 1 && book.rooms[0]?.result === null);
    assert.equal(book.number, await readNumberHandle(nightId));
    assert.deepEqual(first.played(), [{ view: room0 }]);
  });

  const mirror = await step("mirror(): the player cannot read their own number", () => first.mirror());
  assert.equal(mirror.refused, true);
  console.log(`      ${mirror.reason}`);

  const live = await step("break-it 1: decrypt your own number", () => attempts.tryReadOwnNumber(player, nightId));
  assert.equal(live.outcome, "refused", live.summary);
  console.log(`      ${live.refusals[0]?.raw}`);
  const coin = await step("break-it 2: decrypt a ghost's coin", () => attempts.tryReadCoin(player, nightId));
  assert.equal(coin.outcome, "refused", coin.summary);
  console.log(`      ${coin.refusals[0]?.raw}`);
  const acl = await step("break-it 5: the number's access list mid-night", () => attempts.readNumberAcl(player, nightId));
  assert.equal(acl.outcome, "observed");
  assert.ok(acl.observations.every((observation) => observation.ok !== false), JSON.stringify(acl.observations));

  const acted0 = await step("act in room 1: stay, call 32", () => first.act("stay", 31, onStage));
  console.log(`      room 1 result: ${acted0.result}; room 2 dealt: ${acted0.next !== null}`);
  assert.equal(acted0.room, 0);
  assert.ok(acted0.next !== null && acted0.next.room === 1);

  // A reload: a new driver for the same guest knows nothing until it asks the chain.
  const second = new ChainDriver(player);
  const resumed = await step("reload: a fresh driver resumes the night", () => second.enter(onStage));
  assert.deepEqual(resumed, acted0.next);
  await step("played() after the reload rebuilds the rooms from the chain", async () => {
    const played = second.played();
    assert.equal(played.length, 2);
    // The call of a room played before the reload is sealed, so only the choice and result come back.
    assert.deepEqual(played[0], { view: room0, choice: "stay", result: acted0.result });
    assert.deepEqual(played[1], { view: resumed });
    const book = second.handles();
    assert.ok(book !== null && book.rooms.length === 2 && book.rooms[0]?.result !== null && book.rooms[1]?.result === null);
  });

  // A second player with a move on the table, for the "act in someone else's night" attempt.
  const rival = await newGuest("b");
  const rivalDriver = new ChainDriver(rival);
  await step("a second player enters and moves once", async () => {
    await rivalDriver.enter();
    await rivalDriver.act("pass", 5);
  });
  const rivalNight = rivalDriver.nightId;
  assert.ok(rivalNight !== null);

  const copied = await step("break-it 3: act with another player's sealed move (you have a night)", () =>
    attempts.tryActInOthersNight(player, rivalNight),
  );
  assert.equal(copied.outcome, "refused", copied.summary);
  for (const refusal of copied.refusals) console.log(`      ${refusal.decoded}`);
  assert.match(copied.refusals[0]?.decoded ?? "", /InvalidSigner/);
  assert.match(copied.refusals[1]?.decoded ?? "", /SenderNotAllowedToUseHandle/);

  const stranger = guestFromKey("b", generatePrivateKey());
  const strangerCopy = await step("break-it 3: the same with no night of your own", () =>
    attempts.tryActInOthersNight(stranger, rivalNight),
  );
  assert.equal(strangerCopy.outcome, "refused");
  assert.match(strangerCopy.refusals[0]?.decoded ?? "", /NoNightInProgress/);

  const acted1 = await step("act in room 2: pass, call 10", () => second.act("pass", 9, onStage));
  assert.equal(acted1.result, "passed");
  const acted2 = await step("act in room 3: stay, call 40 (pays and opens the night)", () => second.act("stay", 39, onStage));
  assert.equal(acted2.next, null);

  const flip = await step("flip: open 21 values with the proof, prove on chain", () => second.flip(onStage));
  console.log(`      number ${flip.revealed.number + 1}, owed ${flip.owed}, funded ${flip.funded}, proof ${second.proof?.status}`);
  assert.equal(second.proof?.status, "proven");
  assert.ok(flip.chain !== null && flip.chain.txs.length === 4, `expected enter and three acts, got ${flip.chain?.txs.length}`);
  assert.deepEqual(flip.revealed.moves.map((move) => move.call), [31, 9, 39]);

  await step("verify: the replay matches what the contract opened and recorded", async () => {
    const story = explainNight(flip.revealed, flip);
    assert.ok("rooms" in story && story.matches, JSON.stringify(story));
    const facts = await readNightFacts(nightId);
    assert.ok(facts.proven && facts.owed === flip.owed && facts.funded === flip.funded);
  });

  await step("verify: the player was never on the number's access list", async () => {
    const txs = await findNightTxs(nightId);
    assert.ok(txs.entered !== null && txs.finished !== null && txs.proven !== null);
    const { aclAddress } = await import("../src/lib/fhe/index.ts");
    const history = await readAclHistory({
      handle: await readNumberHandle(nightId),
      account: player.address,
      publisher: addresses.night,
      fromBlock: txs.entered.blockNumber,
      toBlock: await publicClient.getBlockNumber(),
    });
    assert.equal(history.grantsToAccount.length, 0);
    assert.ok(history.madePublic !== null, `the number was never made public on ${aclAddress}`);
  });

  const aclAfter = await step("break-it 5: the access list after the night", () => attempts.readNumberAcl(player, nightId));
  assert.ok(aclAfter.observations.every((observation) => observation.ok !== false), JSON.stringify(aclAfter.observations));

  const forgedProven = await step("break-it 4: forge the owed amount of a proven night", () =>
    attempts.tryForgeProof(player.address, nightId, OPENED_INDEX.owed),
  );
  assert.equal(forgedProven.outcome, "refused", forgedProven.summary);
  for (const refusal of forgedProven.refusals) console.log(`      ${refusal.by}: ${refusal.decoded}`);
  assert.ok(forgedProven.observations.some((observation) => observation.label.startsWith("Same check") && observation.value === "true"));

  for (const tx of flip.chain.txs.slice(0, 1)) await record("enter", tx);
  for (const tx of flip.chain.txs.slice(1, 3)) await record("act", tx);
  for (const tx of flip.chain.txs.slice(3)) await record("actLast", tx);
  if (second.proof?.status === "proven") await record("prove", second.proof.txHash);

  // ---- The rival finishes without proving: a forged proof meets the signature check itself -----
  await step("the second player finishes without proving", async () => {
    await rivalDriver.act("stay", 20);
    await rivalDriver.act("stay", 21);
  });
  const forgedOpen = await step("break-it 4: forge a ghost's number on an unproven night", () =>
    attempts.tryForgeProof(player.address, rivalNight, OPENED_INDEX.ghostA(1)),
  );
  assert.equal(forgedOpen.outcome, "refused", forgedOpen.summary);
  for (const refusal of forgedOpen.refusals) console.log(`      ${refusal.by}: ${refusal.decoded}`);
  assert.match(forgedOpen.refusals[0]?.decoded ?? "", /KMS|InvalidKMSSignatures/);
  const rivalFlip = await step("the honest values still prove", () => rivalDriver.flip());
  assert.equal(rivalDriver.proof?.status, "proven");
  assert.ok(explainNight(rivalFlip.revealed, rivalFlip).matches);

  // ---- An expired night ------------------------------------------------------------------------
  const sleeper = await newGuest("a");
  const sleeperDriver = new ChainDriver(sleeper);
  await step("a third player enters, moves once and walks away", async () => {
    await sleeperDriver.enter();
    await sleeperDriver.act("stay", 0);
  });
  const sleeperNight = sleeperDriver.nightId;
  assert.ok(sleeperNight !== null);
  await step("ten minutes later anyone expires it", async () => {
    await client.request({ method: "evm_increaseTime" as never, params: [601] as never });
    await client.request({ method: "evm_mine" as never, params: [] as never });
    await ownerCall(addresses.night, "Night.sol/Night", "expire", [sleeperNight]);
  });
  const expired = await step("verify: an expired night opens and replays", async () => {
    const opened = await openNight(sleeperNight);
    const story = explainNight(opened.revealed, opened);
    assert.ok("rooms" in story && story.matches && story.expired, JSON.stringify(story));
    return opened;
  });
  console.log(`      dealt ${expired.facts.dealt}, acted ${expired.facts.acted}, owed ${expired.owed}`);
  await step("the expired night proves on chain", async () => {
    const { sendProveNight } = await import("../src/lib/night/onchain.ts");
    await record("prove", (await sendProveNight(sleeper, expired)).hash);
    assert.equal((await readNightFacts(sleeperNight)).proven, true);
  });

  // ---- Gas --------------------------------------------------------------------------------------
  console.log("\ngas used, largest seen  (limit sent)");
  for (const [kind, limit] of Object.entries(NIGHT_GAS)) {
    const seen = gasUsed.get(kind);
    if (seen === undefined) continue;
    const max = seen.reduce((a, b) => (a > b ? a : b));
    console.log(`  ${kind.padEnd(8)} ${String(max).padStart(9)}  (${limit})`);
    assert.ok(max < limit, `${kind} used ${max}, above its limit ${limit}`);
  }
  console.log("\nthe Night works end to end on the local node");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
