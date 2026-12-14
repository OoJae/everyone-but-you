/**
 * Plays one complete two-seat Duel on the deployed Duel contract, end to end, the way two browsers would, and
 * logs every step with its duration and transaction hash:
 *
 *   1. seat 0 is the deployer (or PLAYER_PRIVATE_KEY); seat 1 is a second key derived from a signature by
 *      seat 0, so a rerun finds the same account and nothing secret is printed or stored. When seat 1 holds
 *      less than 15M gas at the current fee, seat 0 sends it twice that. A seat with fewer chips than the
 *      escrow drips from the faucet first;
 *   2. seat 0 opens a two-seat table and seat 1 sits, which deals both numbers. Each seat decrypts the other's
 *      number, and the key network refuses each seat its own;
 *   3. in each lap each seat chooses from the number it sees, seals and plays; seat 0 glances in lap 0. After
 *      each lap both seats decrypt what the other chose;
 *   4. seat 0 settles; the script publicly decrypts every opened value, checks that the chips add up and that
 *      every seat saw the opened numbers, and sends proveDuel, which checks the key network's signatures and
 *      replays the table onchain with DuelRules.
 *
 * A table already in progress for seat 0 is resumed where it stopped.
 *
 *   Local:    npm run chain                     (in another terminal: a Hardhat node with the FHEVM mock)
 *             npm run deploy:localhost
 *             npm run play-duel:localhost
 *   Sepolia:  npm run play-duel:sepolia
 *
 * Environment (optional):
 *   PLAYER_PRIVATE_KEY  seat 0 plays with this key instead of the deployer's; it needs ETH for both seats' gas
 */
import type { Overrides, Signer, TransactionReceipt, TransactionResponse } from "ethers";
import { Wallet, keccak256 } from "ethers";
import type { HardhatRuntimeEnvironment } from "hardhat/types";

import { lowFees } from "../config/fees";
import type { ChipLedger, Duel, Faucet } from "../types";
import { type Decryptor, isRefusal, retry, userDecryptor } from "./lib/decrypt";
import { type OpenedDuel, NONE, decodeDuel, factsOf, hasSeat } from "./lib/duel-opened";

/** Where the contracts are. Defaults to the network's hardhat-deploy records. */
export type DuelAddresses = { duel: string; ledger: string; faucet: string };

export type PlayDuelOptions = {
  /** Seat 0. Defaults to PLAYER_PRIVATE_KEY, then to the deployer. */
  first?: Signer;
  /** Seat 1. Defaults to a key derived from a signature by seat 0. */
  second?: Signer;
  addresses?: DuelAddresses;
  /** Where the log lines go. Defaults to the console. */
  log?: (line: string) => void;
};

/** One seat's sealed move. */
export type DuelMove = { stay: boolean; call: number };

/** What the duel came to. */
export type PlayedDuel = {
  id: bigint;
  players: [string, string];
  /** `seen[seat]`: the other seat's number, as this seat decrypted it. */
  seen: [number, number];
  /** Whether the key network refused each seat its own number. */
  ownRefused: [boolean, boolean];
  /** Seat 0's glance bit as it decrypted it: is its number at least 32 (raw)? Null if it never glanced. */
  glance: boolean | null;
  /** `choices[lap][seat]`: STAY or PASS, as seat 0 decrypted them after each lap. */
  choices: boolean[][];
  /** Every opened value. */
  opened: OpenedDuel;
  /** Transactions sent, in order. */
  transactions: { step: string; hash: string; gasUsed: bigint; seconds: number }[];
};

/** Gas seat 1 should hold at the current fee before a duel: it spends about 12M on Sepolia. */
const SECOND_SEAT_GAS = 15_000_000n;

/** The message seat 0 signs to derive seat 1's key. */
const SECOND_SEAT_MESSAGE = "Everyone But You: the second seat of scripts/play-duel.ts";

/** Statuses of `IDuel.Status`. */
const FILLING = 0n;
const SETTLING = 2n;
const SETTLED = 3n;

/** Plays one duel. See the file comment. */
export async function playDuel(hre: HardhatRuntimeEnvironment, options: PlayDuelOptions = {}): Promise<PlayedDuel> {
  const log = options.log ?? ((line: string) => console.log(line));
  const { ethers, fhevm, network } = hre;
  const started = Date.now();
  const elapsed = (since: number) => (Date.now() - since) / 1000;

  if (network.name !== "hardhat") {
    // Outside the test runner, the plugin needs to be pointed at the node's mock or at the relayer.
    await fhevm.initializeCLIApi();
  }

  const addresses = options.addresses ?? (await deployedAddresses(hre));
  const first = options.first ?? (await defaultPlayer(hre));
  const second = options.second ?? (await derivedSecond(hre, first));
  const seats: [Signer, Signer] = [first, second];
  const players: [string, string] = [await first.getAddress(), await second.getAddress()];
  const duel = (await ethers.getContractAt("Duel", addresses.duel)) as unknown as Duel;
  const ledger = (await ethers.getContractAt("ChipLedger", addresses.ledger)) as unknown as ChipLedger;
  const faucet = (await ethers.getContractAt("Faucet", addresses.faucet)) as unknown as Faucet;

  log(`Network ${network.name} (chain ${(await ethers.provider.getNetwork()).chainId}), Duel at ${addresses.duel}`);
  for (const seat of [0, 1]) {
    const eth = ethers.formatEther(await ethers.provider.getBalance(players[seat]));
    log(`Seat ${seat}: ${players[seat]}, ${eth} ETH for gas`);
  }

  const transactions: PlayedDuel["transactions"] = [];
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

  // Seat 1 needs gas before it can sign anything onchain.
  const feePerGas = network.live
    ? (await lowFees(hre)).maxFeePerGas
    : ((await ethers.provider.getFeeData()).maxFeePerGas ?? 0n);
  const needed = SECOND_SEAT_GAS * feePerGas;
  const secondEth = await ethers.provider.getBalance(players[1]);
  if (secondEth < needed) {
    const topUp = 2n * needed;
    log(`Seat 1 holds ${ethers.formatEther(secondEth)} ETH: seat 0 sends it ${ethers.formatEther(topUp)}`);
    await send("ETH for seat 1", (fees) => first.sendTransaction({ to: players[1], value: topUp, ...fees }));
  }

  // One signature per seat lets it decrypt any of the Duel's and the ledger's values it is entitled to.
  const decryptors: Decryptor[] = [];
  for (const seat of seats) decryptors.push(await userDecryptor(hre, seat, [addresses.duel, addresses.ledger]));

  /** Decrypts handles as one seat, waiting for the coprocessor if it is still computing them. */
  async function decrypt(seat: number, step: string, handles: string[]): Promise<Record<string, bigint | boolean>> {
    const since = Date.now();
    const clear = await retry(step, () => decryptors[seat](addresses.duel, handles), log);
    log(
      `  ${step}: decrypted ${handles.length} value${handles.length === 1 ? "" : "s"} in ${elapsed(since).toFixed(1)} s`,
    );
    return clear;
  }

  // 1. A table in progress for seat 0 is resumed; otherwise seat 0 opens one.
  let id = await duel.tableOf(players[0]);
  if (id !== 0n) {
    const info = await duel.tableInfo(id);
    if (info.seats !== 2n || (info.filled === 2n && info.players[1] !== players[1])) {
      throw new Error(`seat 0 is at table ${id}, which is not a duel against seat 1: finish or cancel it first`);
    }
    log(`Resuming table ${id}`);
  } else {
    const elsewhere = await duel.tableOf(players[1]);
    if (elsewhere !== 0n) throw new Error(`seat 1 is already at table ${elsewhere}: finish or cancel it first`);
    await ensureChips(0);
    log("Seat 0 opens a two-seat table");
    await send("open", (fees) => duel.connect(first).open(2, fees));
    id = await duel.tableOf(players[0]);
    log(`  Table ${id}: seat 0's escrow is locked; nothing is drawn yet`);
  }
  if ((await duel.tableInfo(id)).status === FILLING) {
    await ensureChips(1);
    log("Seat 1 sits, which locks its escrow and deals both numbers");
    await send("sit", (fees) => duel.connect(second).sit(id, fees));
  }

  // 2. Each seat reads the other's number. Its own is refused.
  const seen: [number, number] = [0, 0];
  const ownRefused: [boolean, boolean] = [false, false];
  for (const seat of [0, 1]) {
    const other = 1 - seat;
    const theirs = await duel.numberHandle(id, other);
    seen[seat] = Number((await decrypt(seat, `seat ${seat} reads seat ${other}'s number`, [theirs]))[theirs]);
    log(`  seat ${seat} sees seat ${other} wearing ${seen[seat] + 1}`);
    ownRefused[seat] = await refusesOwn(seat);
  }

  // 3. The laps.
  let glance: boolean | null = null;
  const choices: boolean[][] = [];
  for (let lap = Number((await duel.tableInfo(id)).lap); lap < 3; lap++) {
    log(`Lap ${lap}`);
    for (const seat of [0, 1]) {
      const info = await duel.tableInfo(id);
      if (Number(info.lap) !== lap) break; // the other seat's play had already closed the lap
      if (seat === 0 && glance === null) glance = await seatZeroGlance(Number(info.glanceLap[0]) !== NONE);
      if (hasSeat(Number(info.playedMask), seat)) {
        log(`  seat ${seat} already played`);
        continue;
      }
      const move = chooseMove(lap, seen[seat], seat === 0 ? glance : null);
      log(`  seat ${seat}: ${move.stay ? "STAY" : "PASS"}${lap === 2 ? `, call ${move.call + 1}` : ""}`);
      const sealed = await fhevm
        .createEncryptedInput(addresses.duel, players[seat])
        .addBool(move.stay)
        .add8(move.call)
        .encrypt();
      await send(`play, lap ${lap}, seat ${seat}`, (fees) =>
        duel.connect(seats[seat]).play(sealed.handles[0], sealed.handles[1], sealed.inputProof, fees),
      );
    }
    // The second play closed the lap: every seat may now decrypt every choice of it.
    const handles = [await duel.stayHandle(id, lap, 0), await duel.stayHandle(id, lap, 1)];
    const clear = await decrypt(0, `lap ${lap} choices`, handles);
    choices.push(handles.map((handle) => clear[handle] as boolean));
    log(
      `  lap ${lap} closed: seat 0 ${choices[lap][0] ? "stayed" : "passed"}, seat 1 ${choices[lap][1] ? "stayed" : "passed"}`,
    );
  }
  if (glance === null && Number((await duel.tableInfo(id)).glanceLap[0]) !== NONE) {
    glance = await seatZeroGlance(true);
  }

  // 4. Settle, open, prove.
  const status = (await duel.tableInfo(id)).status;
  if (status === SETTLING) {
    log("Seat 0 settles: the call pot, the payouts and every hidden value made public");
    await send("settle", (fees) => duel.connect(first).settle(id, fees));
  } else if (status !== SETTLED) {
    throw new Error(`table ${id} is not settling after three laps (status ${status})`);
  }
  const opened = await openAndProve();

  log(
    `The flip: seat 0 wore ${opened.numbers[0] + 1}, seat 1 wore ${opened.numbers[1] + 1}. ` +
      `Owed ${opened.owed[0]} and ${opened.owed[1]} chips for escrows of ${Number(await duel.ESCROW())} each` +
      `${opened.funded.every((bit) => bit) ? "" : " (an escrow did not move: each seat got back what it put in)"}.`,
  );
  log(`Done in ${elapsed(started).toFixed(1)} s, ${transactions.length} transactions.`);
  return { id, players, seen, ownRefused, glance, choices, opened, transactions };

  async function ensureChips(seat: number): Promise<void> {
    const escrowUnits = BigInt(Number(await duel.ESCROW())) * (await ledger.CHIP());
    const handle = await ledger.balanceOf(players[seat]);
    const balance =
      handle === ethers.ZeroHash
        ? 0n
        : ((await retry("chip balance", () => decryptors[seat](addresses.ledger, [handle]), log))[handle] as bigint);
    log(`Seat ${seat} chip balance: ${ethers.formatUnits(balance, 6)} chips`);
    if (balance >= escrowUnits) return;

    const readyAt = await faucet.nextDripAt(players[seat]);
    const now = BigInt((await ethers.provider.getBlock("latest"))!.timestamp);
    if (readyAt > now) {
      log(`  Fewer chips than the escrow and the faucet is cooling down: seat ${seat} plays unfunded`);
      return;
    }
    await send(`faucet drip, seat ${seat}`, (fees) => faucet.connect(seats[seat]).drip(fees));
  }

  /** Asks the key network for the seat's own number, which it must refuse. */
  async function refusesOwn(seat: number): Promise<boolean> {
    const own = await duel.numberHandle(id, seat);
    try {
      await decryptors[seat](addresses.duel, [own]);
    } catch (error) {
      if (!isRefusal(error)) throw error;
      log(`  seat ${seat} asks for its own number: refused by the key network`);
      return true;
    }
    log(`  seat ${seat} asks for its own number: NOT refused (someone showed it)`);
    return false;
  }

  /** Seat 0 glances in the first lap it plays, or reads the glance it already bought. */
  async function seatZeroGlance(bought: boolean): Promise<boolean> {
    if (!bought) await send("glance, seat 0", (fees) => duel.connect(first).glance(fees));
    const handle = await duel.glanceHandle(id, 0);
    const high = (await decrypt(0, "seat 0's glance", [handle]))[handle] as boolean;
    log(`  seat 0's glance: its number is ${high ? "33 or higher" : "32 or lower"}`);
    return high;
  }

  async function openAndProve(): Promise<OpenedDuel> {
    const handles = [...(await duel.handlesToOpen(id))];
    const since = Date.now();
    const decrypted = await retry("public decryption", () => fhevm.publicDecrypt(handles), log);
    log(`  publicly decrypted the ${handles.length} opened values in ${elapsed(since).toFixed(1)} s`);

    const opened = decodeDuel(factsOf(await duel.tableInfo(id)), decrypted.abiEncodedClearValues);
    if (opened.owed[0] + opened.owed[1] !== 2 * Number(await duel.ESCROW())) {
      throw new Error(`the opened amounts ${opened.owed.join(" + ")} do not add up to both escrows`);
    }
    if (opened.numbers[1] !== seen[0] || opened.numbers[0] !== seen[1]) {
      throw new Error(`the opened numbers ${opened.numbers.join(", ")} are not what the seats saw`);
    }
    log(`  the opened numbers are the ones each seat saw, and the owed amounts add up to both escrows`);

    if ((await duel.tableInfo(id)).proven) {
      log("  already proven");
    } else {
      const receipt = await send("proveDuel", (fees) =>
        duel.proveDuel(id, decrypted.abiEncodedClearValues, decrypted.decryptionProof, fees),
      );
      const proven = receipt.logs
        .map((entry) => duel.interface.parseLog(entry))
        .find((event) => event?.name === "DuelProven");
      log(`  DuelProven: owed ${proven?.args.owed.join(" and ")}, all funded ${proven?.args.allFunded}`);
    }
    return opened;
  }
}

/**
 * A plain, honest strategy for the rehearsal: stay when your own number, as far as you know it (uniform, or
 * halved by a glance), is more likely above the number you see than not; call the middle of what you know.
 */
export function chooseMove(lap: number, seen: number, glance: boolean | null): DuelMove {
  const low = glance === true ? 32 : 0;
  const high = glance === false ? 31 : 63;
  const above = seen >= high ? 0 : high - Math.max(seen, low - 1);
  return { stay: 2 * above >= high - low + 1, call: lap === 2 ? Math.floor((low + high) / 2) : 0 };
}

// ---------------------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------------------

async function deployedAddresses(hre: HardhatRuntimeEnvironment): Promise<DuelAddresses> {
  const address = async (name: string) => {
    const deployment = await hre.deployments.getOrNull(name);
    if (deployment === null) {
      throw new Error(
        `No ${name} deployment on ${hre.network.name}. Run: npx hardhat deploy --network ${hre.network.name}`,
      );
    }
    return deployment.address;
  };
  return { duel: await address("Duel"), ledger: await address("ChipLedger"), faucet: await address("Faucet") };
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

/**
 * Seat 1's key: the hash of seat 0's signature of a fixed message. Signatures of the deployer's keys are
 * deterministic, so every run finds the same account, and the key never leaves this process.
 */
async function derivedSecond(hre: HardhatRuntimeEnvironment, first: Signer): Promise<Signer> {
  return new Wallet(keccak256(await first.signMessage(SECOND_SEAT_MESSAGE)), hre.ethers.provider);
}

async function main(): Promise<void> {
  const hre = (await import("hardhat")).default;
  await playDuel(hre);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
