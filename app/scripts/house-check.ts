/**
 * One whole Duel against the house on Sepolia, from this machine, with the server's own modules:
 * a fresh guest key opens a two-seat staked table, `inviteHouse` seats a house key, both seats play
 * three laps (the guest reads the house's number and stays when it is low), and the house settles and
 * proves. Then it checks the access list: each seat on the other's number, neither on its own.
 *
 * Needs HOUSE_KEYS and SPONSOR_PRIVATE_KEY in the repository's .env. Prints addresses and transaction
 * hashes, never a key. Run from app/:
 *
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/test-hooks.ts scripts/house-check.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const ROOT_ENV = new URL("../../.env", import.meta.url);
for (const [name, value] of Object.entries(parseEnv(readFileSync(ROOT_ENV, "utf8")))) {
  const wanted = name.startsWith("NEXT_PUBLIC_") || name.startsWith("FUND_") || name === "SPONSOR_PRIVATE_KEY" || name === "HOUSE_KEYS";
  if (wanted && value !== undefined && process.env[name] === undefined) process.env[name] = value;
}
assert.notEqual(process.env.NEXT_PUBLIC_CHAIN, "local", "This check plays on Sepolia.");
assert.ok(process.env.HOUSE_KEYS, "Set HOUSE_KEYS in the repository's .env.");

const { generatePrivateKey } = await import("viem/accounts");
const { publicClient } = await import("../src/lib/chain.ts");
const { guestFromKey } = await import("../src/lib/guest.ts");
const { setBackendFor, canDecrypt } = await import("../src/lib/fhe/index.ts");
const { ChainDuelDriver } = await import("../src/lib/duel/chain.ts");
const { readTableFacts, readNumberHandle } = await import("../src/lib/duel/onchain.ts");
const { inMask, seatOf } = await import("../src/lib/duel/facts.ts");
const { createNodeBackend } = await import("../src/server/fheNode.ts");
const { fundGuest } = await import("../src/server/sponsor.ts");
const { inviteHouse, houseTableState } = await import("../src/server/house.ts");

const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const say = (message: string) => console.log(`[${elapsed()}] ${message}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const human = guestFromKey("a", generatePrivateKey());
setBackendFor(human.address, createNodeBackend(human));
const driver = new ChainDuelDriver(human);
say(`human ${human.address}`);

const funding = await fundGuest(human.address, "house-check");
if (funding.funded) {
  say(`sponsor sent gas: ${funding.txHash}`);
  while ((await publicClient.getBalance({ address: human.address })) === 0n) await sleep(2_000);
}

const id = await driver.open(2, (stage) => say(`open: ${stage.kind}`));
say(`opened table #${id}`);

const seat = await inviteHouse(id, "house-check");
say(`house ${seat.address} is taking the other seat`);

let lastLap = -1;
for (;;) {
  const state = houseTableState(id);
  if (state?.stage === "failed") throw new Error(`the house failed: ${state.message}`);
  if (state?.stage === "done") break;

  const facts = await readTableFacts(id);
  const me = seatOf(facts, human.address);
  if (facts.status === "playing" && me !== null && !inMask(facts.playedMask, me)) {
    await driver.refresh();
    const houseNumber = driver.snapshot().numbers[1 - me];
    if (houseNumber !== null && houseNumber !== undefined) {
      const stay = houseNumber < 40;
      if (facts.lap !== lastLap) say(`lap ${facts.lap + 1}: I read the house's ${houseNumber + 1}, so I ${stay ? "stay" : "pass"}`);
      lastLap = facts.lap;
      await driver.play(stay, 31);
    }
  }
  await sleep(4_000);
}

const facts = await readTableFacts(id);
say(`table #${id}: ${facts.status}, proven ${facts.proven}, owed ${facts.owed.join(" / ")}`);
assert.equal(facts.status, "settled");
assert.equal(facts.proven, true);

const players = facts.players.map((player) => player!);
for (let wearer = 0; wearer < 2; wearer++) {
  const handle = await readNumberHandle(id, wearer);
  const own = await canDecrypt(handle, players[wearer]);
  const other = await canDecrypt(handle, players[1 - wearer]);
  say(`seat ${wearer + 1}'s number: its wearer on the list ${own}, the other seat ${other}`);
  assert.equal(own, false);
  assert.equal(other, true);
}
say(`txs: ${driver.snapshot().txs.map((tx) => `${tx.label} ${tx.hash}`).join(", ")}`);
say("done");
process.exit(0);
