/**
 * Plays one complete night of the deployed Night, end to end, the way the app does, and logs every step
 * with its duration and transaction hash:
 *
 *   1. makes sure the player holds a night's escrow, dripping from the faucet if needed;
 *   2. enters, and for each room decrypts what the player may see (the ghosts and the bolt flags), reads
 *      the player's own number off them with the rules engine's belief, chooses, seals and acts, then
 *      decrypts the room result;
 *   3. after the last room, publicly decrypts the 21 opened values, replays them with the rules engine and
 *      sends proveNight, which checks the key network's signatures and replays the night onchain.
 *
 * A night already in progress for the player is resumed where it stopped.
 *
 *   Local:    npm run chain                     (in another terminal: a Hardhat node with the FHEVM mock)
 *             npm run deploy:localhost
 *             npx hardhat run scripts/play-night.ts --network localhost
 *   Sepolia:  npx hardhat run scripts/play-night.ts --network sepolia
 *
 * Environment (optional):
 *   PLAYER_PRIVATE_KEY  play with this key instead of the deployer's; it needs ETH for gas
 *   NIGHT_CHOICES       fixed choices instead of the belief-based ones, e.g. "stay,pass,stay"
 */
import type { Overrides, Signer, TransactionReceipt, TransactionResponse } from "ethers";
import { Wallet } from "ethers";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import * as engine from "../../packages/rules/src/index";
import { lowFees } from "../config/fees";
import type { ChipLedger, Faucet, Night } from "../types";
import { decodeValues, toRevealed } from "./lib/opened";

/** Where the contracts are. Defaults to the network's hardhat-deploy records. */
export type Addresses = { night: string; ledger: string; faucet: string };

export type PlayOptions = {
  /** The player. Defaults to PLAYER_PRIVATE_KEY, then to the deployer. */
  player?: Signer;
  addresses?: Addresses;
  /** Fixed choices for the rooms not yet played. Defaults to NIGHT_CHOICES, then to the belief-based ones. */
  choices?: engine.Choice[];
  /** Where the log lines go. Defaults to the console. */
  log?: (line: string) => void;
};

/** What the night came to. */
export type PlayedNight = {
  id: bigint;
  player: string;
  /** The player's number, raw 0 to 63, as opened at the flip. */
  number: number;
  /** What the player decrypted in each room. */
  rooms: engine.RoomObservation[];
  owed: number;
  funded: boolean;
  /** The night as opened at the flip. */
  revealed: engine.RevealedNight;
  /** The rules engine's replay of the opened values. */
  replay: engine.NightReplay;
  /** Transactions sent, in order. */
  transactions: { step: string; hash: string; gasUsed: bigint; seconds: number }[];
};

const RESULT_NAMES: readonly engine.RoomResult[] = ["passed", "lost", "tied", "won"];

/** How long to keep asking the key network for a value the coprocessor has not finished computing. */
const DECRYPT_TIMEOUT_MS = 5 * 60_000;

/** Plays one night. See the file comment. */
export async function playNight(hre: HardhatRuntimeEnvironment, options: PlayOptions = {}): Promise<PlayedNight> {
  const log = options.log ?? ((line: string) => console.log(line));
  const { ethers, fhevm, network } = hre;
  const started = Date.now();
  const elapsed = (since: number) => (Date.now() - since) / 1000;

  if (network.name !== "hardhat") {
    // Outside the test runner, the plugin needs to be pointed at the node's mock or at the relayer.
    await fhevm.initializeCLIApi();
  }

  const addresses = options.addresses ?? (await deployedAddresses(hre));
  const player = options.player ?? (await defaultPlayer(hre));
  const playerAddress = await player.getAddress();
  const night = (await ethers.getContractAt("Night", addresses.night, player)) as unknown as Night;
  const ledger = (await ethers.getContractAt("ChipLedger", addresses.ledger, player)) as unknown as ChipLedger;
  const faucet = (await ethers.getContractAt("Faucet", addresses.faucet, player)) as unknown as Faucet;
  const fixedChoices = options.choices ?? choicesFromEnv();

  log(`Network ${network.name} (chain ${(await ethers.provider.getNetwork()).chainId}), Night at ${addresses.night}`);
  log(`Player ${playerAddress}, ${ethers.formatEther(await ethers.provider.getBalance(playerAddress))} ETH for gas`);

  const transactions: PlayedNight["transactions"] = [];
  const explorer = network.name === "sepolia" ? "https://sepolia.etherscan.io/tx/" : "";

  /** Sends a transaction with low explicit fees on a live network, waits for it and logs it. */
  async function send(
    step: string,
    sending: (fees: Overrides) => Promise<TransactionResponse>,
  ): Promise<TransactionReceipt> {
    const since = Date.now();
    const tx = await sending(network.live ? await lowFees(hre) : {});
    log(`  ${step}: sent ${explorer}${tx.hash}`);
    const receipt = await tx.wait();
    if (receipt === null || receipt.status !== 1) throw new Error(`${step} failed: ${tx.hash}`);
    const seconds = elapsed(since);
    transactions.push({ step, hash: tx.hash, gasUsed: receipt.gasUsed, seconds });
    log(
      `  ${step}: mined in block ${receipt.blockNumber}, ${receipt.gasUsed.toLocaleString("en-US")} gas, ${seconds.toFixed(1)} s`,
    );
    return receipt;
  }

  // One signature lets the player decrypt any of the Night's and the ledger's values for a day.
  const decryptor = await userDecryptor(hre, player, [addresses.night, addresses.ledger]);

  /** Decrypts handles as the player, waiting for the coprocessor if it is still computing them. */
  async function decrypt(step: string, contract: string, handles: string[]): Promise<Record<string, bigint | boolean>> {
    const since = Date.now();
    const clear = await retry(step, () => decryptor(contract, handles), log);
    log(
      `  ${step}: decrypted ${handles.length} value${handles.length === 1 ? "" : "s"} in ${elapsed(since).toFixed(1)} s`,
    );
    return clear;
  }

  // 1. A night in progress is resumed; otherwise make sure the escrow is there and enter.
  let id = await night.nightInProgress(playerAddress);
  if (id !== 0n) {
    log(`Resuming night ${id}`);
  } else {
    await ensureChips();
    log("Entering a night");
    await send("enter", (fees) => night.enter(fees));
    id = await night.nightInProgress(playerAddress);
    log(`  Night ${id}: the number is drawn and on nobody's access list`);
  }

  // 2. The rooms.
  const rooms: engine.RoomObservation[] = [];
  let carry = 0;
  let info = await night.nightInfo(id);
  for (let room = 0; room < 3; room++) {
    const handles = await night.roomHandles(id, room);
    const wanted = [handles.ghostA, handles.ghostB, handles.boltA, handles.boltB];
    const acted = room < Number(info.acted);
    if (acted) wanted.push(handles.result);
    const clear = await decrypt(`room ${room}`, addresses.night, wanted);
    const seen: engine.RoomObservation = {
      ghostA: Number(clear[handles.ghostA]),
      ghostB: Number(clear[handles.ghostB]),
      boltA: clear[handles.boltA] as boolean,
      boltB: clear[handles.boltB] as boolean,
    };
    log(`Room ${room}: ${describeGhost("A", seen.ghostA, seen.boltA)}, ${describeGhost("B", seen.ghostB, seen.boltB)}`);

    let choice: engine.Choice;
    let result: engine.RoomResult;
    if (acted) {
      // Resumed past this room. The sealed choice is the contract's alone, but the result tells it: a pass
      // is always "passed" and a stay never is.
      result = RESULT_NAMES[Number(clear[handles.result])];
      choice = result === "passed" ? "pass" : "stay";
      log(`  already acted: ${result}`);
    } else {
      const decision = decide([...rooms, seen], room, carry);
      choice = fixedChoices?.[room] ?? decision.choice;
      log(
        `  belief: ${decision.summary}; ${choice} (expected ${signed(decision.stayValue)} if staying, ` +
          `${signed(decision.passValue)} if passing), call ${decision.call + 1}`,
      );
      const sealed = await fhevm
        .createEncryptedInput(addresses.night, playerAddress)
        .addBool(choice === "stay")
        .add8(decision.call)
        .encrypt();
      await send(`act, room ${room}`, (fees) =>
        night.act(sealed.handles[0], sealed.handles[1], sealed.inputProof, fees),
      );

      const resultHandle = (await night.roomHandles(id, room)).result;
      const clearResult = await decrypt(`room ${room} result`, addresses.night, [resultHandle]);
      result = RESULT_NAMES[Number(clearResult[resultHandle])];
      log(`  result: ${result}`);
    }
    rooms.push({ ...seen, choice, result });
    carry = carryAfter(seen, choice, result, room, carry);
  }

  // 3. The flip: anyone may publicly decrypt the night, replay it and prove it onchain.
  info = await night.nightInfo(id);
  if (!info.finished) throw new Error(`night ${id} is not finished after three rooms`);
  const opened = await openAndProve();

  const shown = opened.number + 1;
  log(
    `The flip: the number was ${shown}. The player was credited ${opened.owed} chips for an escrow of ${engine.ESCROW}.`,
  );
  log(`Done in ${elapsed(started).toFixed(1)} s, ${transactions.length} transactions.`);
  return { id, player: playerAddress, rooms, transactions, ...opened };

  async function ensureChips(): Promise<void> {
    const escrowUnits = BigInt(engine.ESCROW) * (await ledger.CHIP());
    const balanceHandle = await ledger.balanceOf(playerAddress);
    const balance =
      balanceHandle === ethers.ZeroHash
        ? 0n
        : ((await decrypt("chip balance", addresses.ledger, [balanceHandle]))[balanceHandle] as bigint);
    log(`Chip balance: ${ethers.formatUnits(balance, 6)} chips`);
    if (balance >= escrowUnits) return;

    const readyAt = await faucet.nextDripAt(playerAddress);
    const now = BigInt((await ethers.provider.getBlock("latest"))!.timestamp);
    if (readyAt > now) {
      log(`  Fewer chips than the escrow and the faucet is cooling down: this night plays unfunded and pays nothing`);
      return;
    }
    await send("faucet drip", (fees) => faucet.drip(fees));
  }

  async function openAndProve() {
    const handles = [...(await night.handlesToOpen(id))];
    const since = Date.now();
    const decrypted = await retry("public decryption", () => fhevm.publicDecrypt(handles), log);
    log(`  publicly decrypted the ${handles.length} opened values in ${elapsed(since).toFixed(1)} s`);

    const values = decodeValues(decrypted.abiEncodedClearValues);
    const revealed = toRevealed(values, Number(info.dealt), Number(info.acted));
    const replay = engine.replayNight(revealed);
    if (replay.owed !== values.owed) {
      throw new Error(`the rules engine replays the night to ${replay.owed}, the contract opened ${values.owed}`);
    }
    log(`  the rules engine replays the opened values to ${replay.owed} chips, as the contract settled`);
    for (const r of replay.rooms) {
      log(`  room ${r.room}: ${r.choice}, ${r.result}, ${signed(r.delta)} chips`);
    }
    log(`  call ${revealed.moves[2].call + 1}: ${replay.call.result}, ${signed(replay.call.delta)} chips`);

    if ((await night.nightInfo(id)).proven) {
      log("  already proven");
    } else {
      const receipt = await send("proveNight", (fees) =>
        night.proveNight(id, decrypted.abiEncodedClearValues, decrypted.decryptionProof, fees),
      );
      const proven = receipt.logs
        .map((entry) => night.interface.parseLog(entry))
        .find((event) => event?.name === "NightProven");
      log(`  NightProven: ${proven?.args.owed} chips owed, funded ${proven?.args.funded}`);
    }
    return { number: values.number, owed: values.owed, funded: values.funded, revealed, replay };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Choosing: the player reads their own number off the ghosts with the rules engine's belief
// ---------------------------------------------------------------------------------------------------------

type Decision = { choice: engine.Choice; call: number; stayValue: number; passValue: number; summary: string };

/**
 * Chooses the move with the higher expected chips this room under the player's belief about their own
 * number, and the call with the higher expected score. The last observation is the room being played.
 */
export function decide(observations: engine.RoomObservation[], room: number, carry: number): Decision {
  const belief = engine.normalize(engine.belief(observations));
  const seen = observations[room];
  const ante = engine.ANTE[room];
  const stay = engine.STAY[room];
  const holders = [seen.boltA ? null : seen.ghostA, seen.boltB ? null : seen.ghostB].filter((g) => g !== null);
  const best = holders.length === 0 ? -1 : Math.max(...holders);

  let stayValue = 0;
  belief.forEach((p, number) => {
    if (number > best) stayValue += p * (2 * ante + holders.length * stay + carry);
    else if (number < best) stayValue -= p * (ante + stay);
  });
  const passValue = -ante;

  let call = 0;
  let callValue = -Infinity;
  for (let candidate = 0; candidate < engine.NUMBER_COUNT; candidate++) {
    let value = 0;
    belief.forEach((p, number) => (value += p * engine.scoreCall(number, candidate).delta));
    if (value > callValue) [call, callValue] = [candidate, value];
  }

  // The fewest numbers that hold four fifths of the belief, reported as the range they span.
  const ranked = belief.map((p, number) => ({ p, number })).sort((a, b) => b.p - a.p);
  const likely: number[] = [];
  for (let mass = 0; mass < 0.8 && likely.length < ranked.length; ) {
    const next = ranked[likely.length];
    likely.push(next.number);
    mass += next.p;
  }
  const [low, high] = [Math.min(...likely) + 1, Math.max(...likely) + 1];
  return {
    choice: stayValue > passValue ? "stay" : "pass",
    call,
    stayValue,
    passValue,
    summary: low === high ? `the number is ${low}` : `80% sure the number is between ${low} and ${high}`,
  };
}

/** The carry after a room, which the player can work out from what they saw. */
function carryAfter(
  seen: engine.Bolts,
  choice: engine.Choice,
  result: engine.RoomResult,
  room: number,
  carry: number,
): number {
  if (choice === "pass") return seen.boltA && seen.boltB ? carry + 3 * engine.ANTE[room] : 0;
  return result === "tied" ? carry : 0;
}

// ---------------------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------------------

async function deployedAddresses(hre: HardhatRuntimeEnvironment): Promise<Addresses> {
  const address = async (name: string) => {
    const deployment = await hre.deployments.getOrNull(name);
    if (deployment === null) {
      throw new Error(
        `No ${name} deployment on ${hre.network.name}. Run: npx hardhat deploy --network ${hre.network.name}`,
      );
    }
    return deployment.address;
  };
  return { night: await address("Night"), ledger: await address("ChipLedger"), faucet: await address("Faucet") };
}

async function defaultPlayer(hre: HardhatRuntimeEnvironment): Promise<Signer> {
  const key = process.env.PLAYER_PRIVATE_KEY?.trim();
  if (key) {
    if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) throw new Error("PLAYER_PRIVATE_KEY is not a 32-byte hex key");
    return new Wallet(key.startsWith("0x") ? key : `0x${key}`, hre.ethers.provider);
  }
  const { deployer } = await hre.getNamedAccounts();
  return hre.ethers.getSigner(deployer);
}

function choicesFromEnv(): engine.Choice[] | undefined {
  const raw = process.env.NIGHT_CHOICES?.trim();
  if (!raw) return undefined;
  const choices = raw.split(",").map((c) => c.trim().toLowerCase());
  if (choices.length !== 3 || choices.some((c) => c !== "stay" && c !== "pass")) {
    throw new Error(`NIGHT_CHOICES must be three of "stay" or "pass", comma separated, got "${raw}"`);
  }
  return choices as engine.Choice[];
}

/**
 * Returns a function that decrypts handles as `player`, signing the request once for the given contracts.
 * The key network decrypts a handle only if both the player and the contract are on its access list.
 */
async function userDecryptor(hre: HardhatRuntimeEnvironment, player: Signer, contracts: string[]) {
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

  return async (contract: string, handles: string[]): Promise<Record<string, bigint | boolean>> => {
    const pairs = handles.map((handle) => ({ handle, contractAddress: contract }));
    const clear = await fhevm.userDecrypt(pairs, privateKey, publicKey, signature, contracts, user, start, days);
    return clear as Record<string, bigint | boolean>;
  };
}

/** Retries a decryption while the coprocessor is still computing its ciphertexts. */
async function retry<T>(step: string, attempt: () => Promise<T>, log: (line: string) => void): Promise<T> {
  const deadline = Date.now() + DECRYPT_TIMEOUT_MS;
  for (let wait = 2_000; ; wait = Math.min(wait * 2, 20_000)) {
    try {
      return await attempt();
    } catch (error) {
      const message = (error as Error).message ?? String(error);
      // Refusals are final: retrying cannot put an account on an access list.
      if (/not authorized|not allowed/i.test(message) || Date.now() + wait > deadline) throw error;
      log(`  ${step}: not ready (${message.split("\n")[0].slice(0, 120)}), retrying in ${wait / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

function describeGhost(name: string, raw: number, bolted: boolean): string {
  return `ghost ${name} wears ${raw + 1} and ${bolted ? "bolted" : "holds"}`;
}

function signed(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

async function main(): Promise<void> {
  const hre = (await import("hardhat")).default;
  await playNight(hre);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
