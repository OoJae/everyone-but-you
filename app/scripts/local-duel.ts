/**
 * Whole Duel tables on a local Hardhat node, driven by the app's own modules: the chain driver the
 * /duel screens play with (one guest key per seat) and the verify page's opening, replay and
 * access-list check. It deploys the tokens, the chip ledger, the faucet and the Duel from the compiled
 * artifacts, registers the Duel as a table, then checks, with assertions:
 *
 *   - a two-seat duel: open, sit (the faucet drips the escrow), every seat reads the other's number and
 *     is refused its own, a glance, a Show (after which the shown seat may read its own number), a play
 *     not sent twice, a lap closed by its clock, a reload mid-table, settle, flip, prove (twice: the
 *     second is "already proven"), the replay against what was opened and recorded, the chip balances
 *     after the payout, and the access list of every number (its own seat only through a Show);
 *   - a four-seat party table played to the end (the largest table, so the most gas): points only,
 *     nothing paid;
 *   - a table cancelled by its opener while filling.
 *
 * It ends with the gas each kind of transaction used against DUEL_GAS in src/lib/contracts.ts.
 *
 * Run from app/ with a node started by `npm run chain` in contracts/ (compile first):
 *
 *   NEXT_PUBLIC_CHAIN=local node --import ./scripts/test-hooks.ts scripts/local-duel.ts
 *
 * With `--deploy-only` it deploys, prints the variables for the dev server and stops, so the /duel
 * screens can be played against the node in a browser. The script refuses to run against anything but
 * a local chain.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseEther, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";

const RPC = process.env.NEXT_PUBLIC_LOCAL_RPC_URL || "http://127.0.0.1:8545";
const HARDHAT_TEST_MNEMONIC = "test test test test test test test test test test test junk";
const DRIP_CHIPS = 100n;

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

  const addresses = await step("deploy tokens, ledger, faucet and Duel", async () => {
    const usdt = await deploy("mocks/USDTMock.sol/USDTMock");
    const cusdt = await deploy("mocks/ConfidentialUSDTMock.sol/ConfidentialUSDTMock", [usdt]);
    const ledger = await deploy("ChipLedger.sol/ChipLedger", [cusdt, owner.account.address]);
    const faucet = await deploy("Faucet.sol/Faucet", [usdt, cusdt, ledger, DRIP_CHIPS, owner.account.address]);
    const duel = await deploy("Duel.sol/Duel", [ledger]);
    await ownerCall(ledger, "ChipLedger.sol/ChipLedger", "registerTable", [duel]);
    return { usdt, cusdt, ledger, faucet, duel };
  });
  console.log(`      Duel ${addresses.duel}, ledger ${addresses.ledger}, faucet ${addresses.faucet}`);

  if (process.argv.includes("--deploy-only")) {
    console.log("\n# for the dev server");
    console.log("NEXT_PUBLIC_CHAIN=local");
    console.log(`NEXT_PUBLIC_LOCAL_RPC_URL=${RPC}`);
    console.log(`NEXT_PUBLIC_DUEL_ADDRESS=${addresses.duel}`);
    console.log(`NEXT_PUBLIC_CHIP_LEDGER_ADDRESS=${addresses.ledger}`);
    console.log(`NEXT_PUBLIC_FAUCET_ADDRESS=${addresses.faucet}`);
    console.log(`NEXT_PUBLIC_CUSDT_ADDRESS=${addresses.cusdt}`);
    console.log(`NEXT_PUBLIC_USDT_ADDRESS=${addresses.usdt}`);
    return;
  }

  // The app reads its addresses when its modules load, so they are imported only now.
  process.env.NEXT_PUBLIC_DUEL_ADDRESS = addresses.duel;
  process.env.NEXT_PUBLIC_CHIP_LEDGER_ADDRESS = addresses.ledger;
  process.env.NEXT_PUBLIC_FAUCET_ADDRESS = addresses.faucet;
  process.env.NEXT_PUBLIC_CUSDT_ADDRESS = addresses.cusdt;
  process.env.NEXT_PUBLIC_USDT_ADDRESS = addresses.usdt;

  const { guestFromKey } = await import("../src/lib/guest.ts");
  const { ChainDuelDriver } = await import("../src/lib/duel/chain.ts");
  const { openTable, findDuelEvents, readNumberHandle, readTableFacts, readTableOf } = await import("../src/lib/duel/onchain.ts");
  const { checkReplay } = await import("../src/lib/duel/replay.ts");
  const { seatAclVerdict, showedByOf } = await import("../src/lib/duel/acl.ts");
  const { readAclFacts, readAclHistory } = await import("../src/lib/fhe/acl.ts");
  const { decryptPrivate } = await import("../src/lib/fhe/index.ts");
  const { DUEL_GAS, deployed } = await import("../src/lib/contracts.ts");
  const { publicClient } = await import("../src/lib/chain.ts");
  type Guest = ReturnType<typeof guestFromKey>;
  type Driver = InstanceType<typeof ChainDuelDriver>;

  const gasUsed = new Map<string, bigint[]>();
  const recordTxs = async (driver: Driver) => {
    for (const tx of driver.snapshot().txs) {
      const receipt = await publicClient.getTransactionReceipt({ hash: tx.hash });
      const kind = tx.label.replace(/ \d+$/, "").replace(/^close lap$/, "closeLap");
      gasUsed.set(kind, [...(gasUsed.get(kind) ?? []), receipt.gasUsed]);
    }
  };

  /** A guest with test ETH: the sponsor route is a web route, so the script pays directly. */
  const newGuest = async (seat: "a" | "b"): Promise<Guest> => {
    const guest = guestFromKey(seat, generatePrivateKey());
    const hash = await owner.sendTransaction({ to: guest.address, value: parseEther("2") });
    await client.waitForTransactionReceipt({ hash });
    return guest;
  };

  const chipsOf = async (guest: Guest): Promise<bigint> => {
    const ledger = deployed("chipLedger");
    const handle = await publicClient.readContract({ ...ledger, functionName: "balanceOf", args: [guest.address] });
    const unit = await publicClient.readContract({ ...ledger, functionName: "CHIP" });
    const values = await decryptPrivate(guest, [{ handle, contractAddress: ledger.address }]);
    return (values[handle] as bigint) / unit;
  };

  const advance = async (seconds: number) => {
    await client.request({ method: "evm_increaseTime" as never, params: [seconds] as never });
    await client.request({ method: "evm_mine" as never, params: [] as never });
  };

  // ---- A two-seat duel ----------------------------------------------------------------------------
  const guestA = await newGuest("a");
  const guestB = await newGuest("b");
  const a = new ChainDuelDriver(guestA);
  const b = new ChainDuelDriver(guestB);

  await step("check(): the network answers, the Duel has code and is a ledger table", async () => {
    assert.deepEqual(await a.check(), { problem: null, stakedProblem: null });
  });

  const stagesA: string[] = [];
  const id = await step("a opens a duel (drip, escrow)", () => a.open(2, (stage) => stagesA.push(stage.kind)));
  console.log(`      table #${id}; stages ${stagesA.join(" > ")}`);
  assert.equal(a.snapshot().facts?.status, "filling");
  assert.equal(a.snapshot().me, 0);
  assert.equal(await readTableOf(guestA.address), id);

  await step("a cannot open a second table", async () => {
    await assert.rejects(a.open(2), (error: { code?: string; tableId?: bigint }) => error.code === "AT_TABLE" && error.tableId === id);
  });

  await step("b sits: the table fills and deals", async () => {
    b.watch(id);
    await b.sit();
    await a.refresh();
  });
  for (const [name, driver, other] of [
    ["a", a, 1],
    ["b", b, 0],
  ] as const) {
    const snapshot = driver.snapshot();
    assert.equal(snapshot.facts?.status, "playing", `${name} sees the table playing`);
    assert.equal(snapshot.facts?.lap, 0);
    assert.notEqual(snapshot.numbers[other], null, `${name} reads the other seat's number`);
    assert.equal(snapshot.numbers[snapshot.me ?? -1], null, `${name} does not read its own`);
  }
  const numberA = b.snapshot().numbers[0] as number;
  const numberB = a.snapshot().numbers[1] as number;
  console.log(`      a wears ${numberA + 1} (read by b), b wears ${numberB + 1} (read by a)`);
  assert.equal(a.snapshot().numberHandles[0], b.snapshot().numberHandles[0], "one ciphertext, two views");

  await step("a asks for its own number and is refused", async () => {
    const answer = await a.askOwn();
    assert.equal(answer.refused, true);
    console.log(`      ${answer.detail}`);
  });

  await step("lap 1: a glances, a stays, b passes (b's play closes the lap)", async () => {
    await a.glance();
    assert.equal(a.snapshot().glance, numberA >= 32);
    await a.play(true, 0);
    await b.play(false, 0);
    await a.refresh();
  });
  for (const driver of [a, b]) {
    const snapshot = driver.snapshot();
    assert.equal(snapshot.facts?.lap, 1);
    assert.deepEqual(snapshot.stays[0], [true, false], "both seats read lap 1's choices");
  }

  await step("lap 2: b shows a its number; a may now read it", async () => {
    await b.show(0);
    await a.refresh();
    assert.equal(a.snapshot().shownToMe, numberA);
    const answer = await a.askOwn();
    assert.equal(answer.refused, false, answer.detail);
  });

  await step("lap 2: only a plays; after the clock anyone closes the lap", async () => {
    await a.play(false, 0);
    // A second play in the same lap is not sent: the played mask says the first one landed.
    const sent = a.snapshot().txs.length;
    await a.play(true, 0);
    assert.equal(a.snapshot().txs.length, sent);
    await assert.rejects(b.closeLap(), (error: { revert?: string }) => error.revert === "LapStillOpen");
    await advance(601);
    await b.closeLap();
    await a.refresh();
    assert.equal(a.snapshot().facts?.lap, 2);
    assert.deepEqual(a.snapshot().stays[1], [false, false], "b did not play: a pass");
    assert.equal(a.snapshot().facts?.actedMasks[1], 0b01);
  });

  await step("reload: a fresh driver for a rebuilds the table from the chain", async () => {
    const fresh = new ChainDuelDriver(guestA);
    fresh.watch(id);
    await fresh.refresh();
    const snapshot = fresh.snapshot();
    assert.equal(snapshot.me, 0);
    assert.equal(snapshot.numbers[1], numberB);
    assert.equal(snapshot.shownToMe, numberA);
    assert.equal(snapshot.glance, numberA >= 32);
    assert.deepEqual(snapshot.stays.slice(0, 2), [
      [true, false],
      [false, false],
    ]);
    assert.deepEqual(snapshot.mine[0], { stay: true, call: null });
  });

  await step("lap 3: both stay and call; the closing play closes the last lap", async () => {
    await a.play(true, numberA);
    await b.play(true, 31);
    await a.refresh();
    assert.equal(a.snapshot().facts?.status, "settling");
  });

  await step("settle by a; b's settle is a stale refusal, read as no error", async () => {
    await a.settle();
    await b.refresh();
    assert.equal(b.snapshot().facts?.status, "settled");
    await b.settle();
  });

  const flipped = await step("flip: open every value and replay it", async () => {
    await a.flip();
    const flip = a.snapshot().flip;
    assert.ok(flip !== null && flip.chain !== null);
    assert.deepEqual(flip.table.numbers, [numberA, numberB]);
    const check = checkReplay(flip.table, flip.owed, flip.funded, null);
    assert.ok(check.ok, check.error ?? JSON.stringify(check.seats));
    assert.equal(flip.table.plays[2]?.[0]?.call, numberA);
    return flip;
  });
  console.log(`      owed ${flipped.owed.join(" / ")}, funded ${flipped.funded?.join(" / ")}`);

  await step("prove by a, then by b (already proven)", async () => {
    const first = await a.prove();
    assert.equal(first.status, "proven");
    await b.flip();
    const second = await b.prove();
    assert.equal(second.status, "proven");
    const facts = await readTableFacts(id);
    assert.equal(facts.proven, true);
    assert.deepEqual(facts.owed, flipped.owed);
    const check = checkReplay(flipped.table, flipped.owed, flipped.funded, { owed: facts.owed, allFunded: facts.allFunded });
    assert.ok(check.ok);
  });

  await step("chips after the payout: 100 dripped - 16 escrowed + owed", async () => {
    assert.equal(await chipsOf(guestA), DRIP_CHIPS - 16n + BigInt(flipped.owed[0] ?? 0));
    assert.equal(await chipsOf(guestB), DRIP_CHIPS - 16n + BigInt(flipped.owed[1] ?? 0));
  });

  await step("verify page: events, opened values and every number's access list", async () => {
    const events = await findDuelEvents(id);
    assert.ok(events.complete);
    const names = events.events.map((event) => event.name);
    for (const name of ["TableOpened", "Seated", "Dealt", "Played", "LapClosed", "Glanced", "Shown", "Settled", "DuelProven"]) {
      assert.ok(names.includes(name as never), `event ${name}`);
    }
    const opened = await openTable(id);
    assert.deepEqual(opened.owed, flipped.owed);

    const facts = await readTableFacts(id);
    const players = facts.players as Address[];
    const dealt = events.events.find((event) => event.name === "Dealt");
    assert.ok(dealt);
    const latest = await publicClient.getBlockNumber();
    const showedBy = showedByOf(facts.showTarget, facts.seats);
    for (let seat = 0; seat < facts.seats; seat += 1) {
      const handle = await readNumberHandle(id, seat);
      const acl = await readAclFacts(handle, players);
      const allowed = acl.allowed.map((entry) => entry.allowed);
      assert.equal(allowed[1 - seat], true, `the other seat may read seat ${seat + 1}'s number`);
      const history = await readAclHistory({ handle, account: players[seat] as Address, publisher: addresses.duel, fromBlock: dealt.blockNumber, toBlock: latest });
      const shownTxs = events.events.filter((event) => event.name === "Shown" && Number(event.args.target) === seat).map((event) => event.txHash);
      const verdict = seatAclVerdict({
        seat,
        allowedNow: allowed[seat] === true,
        showedBy: showedBy[seat] ?? [],
        shownTxs,
        grantTxs: history.grantsToAccount.map((grant) => grant.txHash),
      });
      console.log(`      ${verdict.sentence}`);
      assert.equal(verdict.ok, true);
      assert.equal(verdict.status, seat === 0 ? "shown" : "never");
    }
  });
  await recordTxs(a);
  await recordTxs(b);

  // ---- A four-seat party table ----------------------------------------------------------------------
  const guestC = await newGuest("a");
  const guestD = await newGuest("b");
  const c = new ChainDuelDriver(guestC);
  const d = new ChainDuelDriver(guestD);
  const party = await step("party table: a opens four seats, b, c and d sit", async () => {
    a.forget();
    b.forget();
    const partyId = await a.open(4);
    for (const driver of [b, c, d]) {
      driver.watch(partyId);
      await driver.sit();
    }
    await a.refresh();
    assert.equal(a.snapshot().facts?.status, "playing");
    assert.equal(a.snapshot().facts?.staked, false);
    assert.equal(a.snapshot().numbers.filter((value) => value !== null).length, 3, "a reads three numbers, not its own");
    return partyId;
  });

  await step("party table: three laps, settle, flip, prove", async () => {
    for (let lap = 0; lap < 3; lap += 1) {
      await a.play(lap !== 1, lap === 2 ? 40 : 0);
      await b.play(lap === 0, lap === 2 ? 10 : 0);
      await c.play(true, lap === 2 ? 63 : 0);
      await d.play(lap !== 0, lap === 2 ? 31 : 0);
      await a.refresh();
    }
    assert.equal(a.snapshot().facts?.status, "settling");
    await c.settle();
    await a.refresh();
    await a.flip();
    const flip = a.snapshot().flip;
    assert.ok(flip !== null);
    assert.equal(flip.funded, null);
    const check = checkReplay(flip.table, flip.owed, flip.funded, null);
    assert.ok(check.ok);
    assert.equal(check.paid, null, "a party table pays nothing");
    assert.equal(flip.owed.reduce((sum, owed) => sum + owed, 0), 64);
    const proof = await a.prove();
    assert.equal(proof.status, "proven");
    console.log(`      table #${party}: owed ${flip.owed.join(" / ")} points`);
  });
  await recordTxs(c);
  await recordTxs(d);

  // ---- A table cancelled while filling --------------------------------------------------------------
  await step("cancel: a opens four seats and cancels before anyone sits", async () => {
    a.forget();
    const cancelId = await a.open(4);
    await a.cancel();
    const facts = await readTableFacts(cancelId);
    assert.equal(facts.status, "cancelled");
    assert.equal(await readTableOf(guestA.address), 0n);
  });
  await recordTxs(a);

  // ---- Gas ------------------------------------------------------------------------------------------
  console.log("\ngas used (most / limit):");
  const limits: Record<string, bigint> = {
    open: DUEL_GAS.open,
    sit: DUEL_GAS.fillingSit,
    play: DUEL_GAS.closingPlay,
    glance: DUEL_GAS.glance,
    show: DUEL_GAS.show,
    closeLap: DUEL_GAS.closeLap,
    settle: DUEL_GAS.settle,
    prove: DUEL_GAS.prove,
    cancel: DUEL_GAS.cancel,
  };
  for (const [kind, used] of [...gasUsed].sort()) {
    const most = used.reduce((max, value) => (value > max ? value : max), 0n);
    const limit = Object.entries(limits).find(([name]) => kind.toLowerCase().startsWith(name.toLowerCase()))?.[1];
    console.log(`      ${kind.padEnd(14)} ${most.toString().padStart(9)} / ${limit?.toString() ?? "?"}  (${used.length} tx)`);
    if (limit !== undefined) assert.ok(most < limit, `${kind} used ${most}, over its limit ${limit}`);
  }
  console.log("\nall Duel checks passed");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
