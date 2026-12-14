import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { BaseContract, ContractTransactionReceipt, ContractTransactionResponse } from "ethers";
import { ethers, fhevm } from "hardhat";

import {
  type DuelFacts,
  type OpenedDuel,
  type RulesTable,
  NONE,
  decodeDuel,
  encodeDuel,
  factsOf,
  toRulesTable,
} from "../../scripts/lib/duel-opened";
import type { Duel, PlantedDuel } from "../../types";
import { type Bank, CHIP, fundPlayer } from "./bank";
import { type NightTable, signAsKeyNetwork } from "./night";
import type { Random } from "./random";

export { NONE, decodeDuel, encodeDuel, factsOf, toRulesTable };
export type { DuelFacts, OpenedDuel, RulesTable };

/**
 * The Duel's constants as docs/DUEL.md fixes them. `test/DuelRules.ts` holds `DuelRules.constants()` to these
 * values and `test/DuelDifferential.ts` holds the rules engine's `DUEL` to them.
 */
export const RULES = {
  numberCount: 64,
  lapCount: 3,
  minSeats: 2,
  maxSeats: 4,
  ante: [1, 1, 5],
  stay: [2, 2, 8],
  glanceCost: 4,
  glanceLine: 32,
  callAnte: 1,
  escrow: 24,
  lapSeconds: 600,
  fillSeconds: 3600,
  missingCall: 255,
} as const;

/** The table's status codes, as `IDuel.Status` numbers them. */
export const STATUS = { Filling: 0n, Playing: 1n, Settling: 2n, Settled: 3n, Cancelled: 4n } as const;

/** A Duel contract, the real one or the harness with planted numbers. */
export type DuelContract = Duel | PlantedDuel;

/** One seat's sealed move: STAY or PASS, and the call (counted in lap 2 only). */
export type Move = { stay: boolean; call: number };

/** Deploys a Duel on the bank's ledger and registers it as a table (unless `registered: false`). */
export async function deployDuel(bank: Bank, options: { registered?: boolean } = {}): Promise<Duel> {
  const duel = await (await ethers.getContractFactory("Duel")).deploy(bank.ledger);
  if (options.registered ?? true) await bank.ledger.connect(bank.owner).registerTable(duel);
  return duel;
}

/** Deploys the harness whose numbers a test may plant, registered like {@link deployDuel}. */
export async function deployPlantedDuel(bank: Bank): Promise<PlantedDuel> {
  const duel = await (await ethers.getContractFactory("PlantedDuel")).deploy(bank.ledger);
  await bank.ledger.connect(bank.owner).registerTable(duel);
  return duel;
}

/** Deploys the harness that exposes `DuelRules`. */
export async function deployRules() {
  return (await ethers.getContractFactory("DuelRulesHarness")).deploy();
}

/** Gives a player enough chips in the ledger for `tables` two-seat tables. */
export async function fundDuels(bank: Bank, player: HardhatEthersSigner, tables = 1): Promise<void> {
  await fundPlayer(bank, player, BigInt(tables * RULES.escrow) * CHIP);
}

/** Seals a STAY or PASS and a call for `duel`, as the player's browser does. */
export async function seal(duel: BaseContract, player: HardhatEthersSigner, stay: boolean, call: number) {
  const input = await fhevm
    .createEncryptedInput(await duel.getAddress(), player.address)
    .addBool(stay)
    .add8(call)
    .encrypt();
  return { stay: input.handles[0], call: input.handles[1], proof: input.inputProof };
}

/** Sends one `play`. */
export async function play(
  duel: DuelContract,
  player: HardhatEthersSigner,
  stay: boolean,
  call = 0,
): Promise<ContractTransactionResponse> {
  const sealed = await seal(duel, player, stay, call);
  return duel.connect(player).play(sealed.stay, sealed.call, sealed.proof);
}

/** The receipt of a transaction. */
export async function mined(tx: Promise<ContractTransactionResponse>): Promise<ContractTransactionReceipt> {
  return (await (await tx).wait())!;
}

/** Opens a table of `players.length` seats and seats everyone in order; returns its id. */
export async function startTable(duel: DuelContract, players: HardhatEthersSigner[]): Promise<bigint> {
  await mined(duel.connect(players[0]).open(players.length));
  const id = await duel.tableCount();
  for (const player of players.slice(1)) await mined(duel.connect(player).sit(id));
  return id;
}

/** Plays one lap: `moves[seat]` for every seat that plays, null for a seat that sits it out. */
export async function playLap(
  duel: DuelContract,
  players: HardhatEthersSigner[],
  moves: (Move | null)[],
): Promise<ContractTransactionReceipt[]> {
  const receipts: ContractTransactionReceipt[] = [];
  for (let seat = 0; seat < players.length; seat++) {
    const move = moves[seat];
    if (move !== null) receipts.push(await mined(play(duel, players[seat], move.stay, move.call)));
  }
  return receipts;
}

/** Waits until the open lap may be closed by anyone. */
export async function idleLap(): Promise<void> {
  await time.increase(RULES.lapSeconds);
}

/** Every seat plays every lap with the same move. */
export async function playThrough(duel: DuelContract, players: HardhatEthersSigner[], move: Move): Promise<void> {
  for (let lap = 0; lap < RULES.lapCount; lap++)
    await playLap(
      duel,
      players,
      players.map(() => move),
    );
}

// ---------------------------------------------------------------------------------------------------------
// What a seat may decrypt
// ---------------------------------------------------------------------------------------------------------

type Credentials = { publicKey: string; privateKey: string; signature: string; start: number; days: number };
const credentials = new Map<string, Credentials>();

/**
 * Decrypts handles as `user`, in one request, with one signature per user and contract reused across calls the
 * way the app does. Fails unless `user` and the contract are both on every handle's access list.
 */
export async function decryptAs(
  contract: BaseContract,
  user: HardhatEthersSigner,
  handles: readonly string[],
): Promise<Record<string, bigint | boolean>> {
  const contractAddress = await contract.getAddress();
  const key = `${user.address}:${contractAddress}`;
  let creds = credentials.get(key);
  if (creds === undefined) {
    const { publicKey, privateKey } = fhevm.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const days = 7;
    const eip712 = fhevm.createEIP712(publicKey, [contractAddress], start, days);
    const signature = await user.signTypedData(
      eip712.domain,
      { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
      eip712.message,
    );
    creds = { publicKey, privateKey, signature, start, days };
    credentials.set(key, creds);
  }
  const pairs = handles.map((handle) => ({ handle, contractAddress }));
  const clear = await fhevm.userDecrypt(
    pairs,
    creds.privateKey,
    creds.publicKey,
    creds.signature,
    [contractAddress],
    user.address,
    creds.start,
    creds.days,
  );
  return clear as Record<string, bigint | boolean>;
}

/** Reads an 8-bit ciphertext with the mock's debugger, which ignores the access list. */
export async function secret8(handle: string): Promise<number> {
  return Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, handle));
}

/** Reads a boolean ciphertext with the mock's debugger. */
export async function secretBool(handle: string): Promise<boolean> {
  return fhevm.debugger.decryptEbool(handle);
}

/** Every seat's number, read with the debugger. */
export async function secretNumbers(duel: DuelContract, id: bigint): Promise<number[]> {
  const seats = Number((await duel.tableInfo(id)).seats);
  const numbers: number[] = [];
  for (let seat = 0; seat < seats; seat++) numbers.push(await secret8(await duel.numberHandle(id, seat)));
  return numbers;
}

/** Every seat's current owed amount, read with the debugger. */
export async function secretOwed(duel: DuelContract, id: bigint): Promise<number[]> {
  const seats = Number((await duel.tableInfo(id)).seats);
  const owed: number[] = [];
  for (let seat = 0; seat < seats; seat++) owed.push(await secret8(await duel.owedHandle(id, seat)));
  return owed;
}

// ---------------------------------------------------------------------------------------------------------
// The flip
// ---------------------------------------------------------------------------------------------------------

/** A settled table's opened values, decoded, with the facts and the key network's proof. */
export type Opened = OpenedDuel & {
  handles: string[];
  facts: DuelFacts;
  cleartexts: string;
  proof: string;
};

/** Publicly decrypts a settled table, as anyone may, and decodes it. */
export async function openDuel(duel: DuelContract, id: bigint): Promise<Opened> {
  const handles = [...(await duel.handlesToOpen(id))];
  const decrypted = await fhevm.publicDecrypt(handles);
  const facts = factsOf(await duel.tableInfo(id));
  return {
    handles,
    facts,
    cleartexts: decrypted.abiEncodedClearValues,
    proof: decrypted.decryptionProof,
    ...decodeDuel(facts, decrypted.abiEncodedClearValues),
  };
}

/** Signs any cleartexts for any handles as the local key network would (see `signAsKeyNetwork`). */
export function signAsLocalKeyNetwork(duel: BaseContract, handles: string[], cleartexts: string): Promise<string> {
  return signAsKeyNetwork(duel as unknown as NightTable, handles, cleartexts);
}

/** The encrypted type a handle carries, as named by the protocol. */
export function typeOfHandle(handle: string): string {
  const code = Number.parseInt(handle.slice(-4, -2), 16);
  return ({ 0: "ebool", 2: "euint8", 5: "euint64" } as Record<number, string>)[code] ?? `type ${code}`;
}

// ---------------------------------------------------------------------------------------------------------
// Tables in the clear
// ---------------------------------------------------------------------------------------------------------

/** A whole table in the clear: what a test plans, and what the plain replays settle. */
export type PlainTable = {
  seats: number;
  /** Each seat's number, raw 0 to 63. */
  numbers: number[];
  /** `plays[lap][seat]`: the move, or null for a seat that sits the lap out. */
  plays: (Move | null)[][];
  /** Each seat's glance lap, or null. */
  glanceLap: (number | null)[];
};

/** A plain table as `DuelRules.replay` takes it. */
export function plainToRules(table: PlainTable): RulesTable {
  const seats = [...Array(table.seats).keys()];
  return toRulesTable(
    {
      seats: table.seats,
      staked: table.seats === 2,
      actedMasks: table.plays.map((lap) => seats.reduce((mask, seat) => mask | (lap[seat] ? 1 << seat : 0), 0)),
      glanceLap: table.glanceLap.map((lap) => lap ?? NONE),
    },
    {
      numbers: table.numbers,
      stays: table.plays.map((lap) => lap.map((move) => (move ? move.stay : null))),
      calls: table.plays[2].map((move) => (move ? move.call : null)),
      owed: [],
      funded: [],
    },
  );
}

/** Numbers on the edges of the rules: both ends and both sides of the glance line. */
export const EDGES = [0, 1, RULES.glanceLine - 1, RULES.glanceLine, 62, 63];

/**
 * A random table biased towards the edges of the rules: ties between seats, numbers at the ends and at the
 * glance line, seats that sit laps out, calls on and next to a number, glances in every lap.
 */
export function randomTable(random: Random, seats = random.between(RULES.minSeats, RULES.maxSeats)): PlainTable {
  const numbers: number[] = [];
  for (let seat = 0; seat < seats; seat++) {
    const tie = seat > 0 && random.chance(0.3);
    numbers.push(tie ? random.pick(numbers) : random.chance(0.4) ? random.pick(EDGES) : random.int(RULES.numberCount));
  }
  const call = (seat: number) => {
    const roll = random.next();
    if (roll < 0.25) return numbers[seat];
    if (roll < 0.45) return Math.min(63, Math.max(0, numbers[seat] + random.pick([-1, 1, -2, 2])));
    if (roll < 0.55) return random.pick(numbers);
    return random.int(RULES.numberCount);
  };
  const plays = [0, 1, 2].map(() =>
    numbers.map((_, seat) => (random.chance(0.85) ? { stay: random.chance(0.5), call: call(seat) } : null)),
  );
  const glanceLap = numbers.map(() => (random.chance(0.35) ? random.int(RULES.lapCount) : null));
  return { seats, numbers, plays, glanceLap };
}
