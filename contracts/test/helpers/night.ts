import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { ContractTransactionReceipt, ContractTransactionResponse } from "ethers";
import { ethers, fhevm } from "hardhat";

// The rules engine is one dependency-free TypeScript file. ts-node compiles it like any test file, so the
// tests use the very code the app and the solver use.
import * as engine from "../../../packages/rules/src/index";
import { type OpenedValues, decodeValues, encodeValues, toRevealed } from "../../scripts/lib/opened";
import type { Night, PlantedNight } from "../../types";
import { type Bank, fundPlayer } from "./bank";

export { engine };

/** Room result codes as the contract encrypts them, indexed by code. */
export const RESULTS: readonly engine.RoomResult[] = ["passed", "lost", "tied", "won"];

/** Chips in the house bankroll of every test Night unless a test says otherwise. */
export const HOUSE_CHIPS = 10_000;

/** A Night table, the real one or the harness with planted draws. */
export type NightTable = Night | PlantedNight;

/**
 * Deploys a Night on the bank's ledger, registers it as a table and seeds its house bankroll.
 * `houseChips: 0` leaves the bankroll empty.
 */
export async function deployNight(bank: Bank, options: { houseChips?: number } = {}): Promise<Night> {
  const night = await (await ethers.getContractFactory("Night")).deploy(bank.ledger);
  await setUpTable(bank, night, options.houseChips ?? HOUSE_CHIPS);
  return night;
}

/** Deploys the harness whose draws a test may plant, set up like {@link deployNight}. */
export async function deployPlantedNight(bank: Bank, options: { houseChips?: number } = {}): Promise<PlantedNight> {
  const night = await (await ethers.getContractFactory("PlantedNight")).deploy(bank.ledger);
  await setUpTable(bank, night, options.houseChips ?? HOUSE_CHIPS);
  return night;
}

async function setUpTable(bank: Bank, night: NightTable, houseChips: number): Promise<void> {
  await bank.ledger.connect(bank.owner).registerTable(night);
  if (houseChips > 0) await bank.faucet.connect(bank.owner).seed(night, houseChips);
}

/** Gives a player enough chips in the ledger for `nights` nights. */
export async function fundNights(bank: Bank, player: HardhatEthersSigner, nights = 1): Promise<void> {
  await fundPlayer(bank, player, BigInt(nights * engine.ESCROW) * 1_000_000n);
}

/** Seals a choice and a call for `night`, as the player's browser does. */
export async function seal(night: NightTable, player: HardhatEthersSigner, stay: boolean, call: number) {
  const input = await fhevm
    .createEncryptedInput(await night.getAddress(), player.address)
    .addBool(stay)
    .add8(call)
    .encrypt();
  return { stay: input.handles[0], call: input.handles[1], proof: input.inputProof };
}

/** Sends one `act`. */
export async function act(
  night: NightTable,
  player: HardhatEthersSigner,
  choice: engine.Choice,
  call: number,
): Promise<ContractTransactionResponse> {
  const sealed = await seal(night, player, choice === "stay", call);
  return night.connect(player).act(sealed.stay, sealed.call, sealed.proof);
}

/** Enters a night and returns its id. */
export async function enter(night: NightTable, player: HardhatEthersSigner): Promise<bigint> {
  await (await night.connect(player).enter()).wait();
  return night.nightInProgress(player.address);
}

/** Waits until a night may expire. */
export async function idle(): Promise<void> {
  await time.increase(engine.EXPIRY_SECONDS);
}

/** The receipt of a transaction. */
export async function mined(tx: Promise<ContractTransactionResponse>): Promise<ContractTransactionReceipt> {
  const receipt = await (await tx).wait();
  return receipt!;
}

// ---------------------------------------------------------------------------------------------------------
// What the player may decrypt
// ---------------------------------------------------------------------------------------------------------

type Credentials = { publicKey: string; privateKey: string; signature: string; start: number; days: number };
const credentials = new Map<string, Credentials>();

/**
 * Decrypts handles as `user`, in one request, with one signature per user and contract reused across calls
 * the way the app does. Fails unless `user` and the contract are both on every handle's access list.
 */
export async function decryptAs(
  contract: NightTable,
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

/** One room as the player sees it: the deal, and the result once acted. */
export type SeenRoom = {
  ghostA: number;
  ghostB: number;
  boltA: boolean;
  boltB: boolean;
  result?: engine.RoomResult;
};

/** Decrypts one room as the player, in one request. */
export async function seeRoom(
  night: NightTable,
  id: bigint,
  room: number,
  player: HardhatEthersSigner,
): Promise<SeenRoom> {
  const handles = await night.roomHandles(id, room);
  const acted = handles.result !== ethers.ZeroHash;
  const wanted = [handles.ghostA, handles.ghostB, handles.boltA, handles.boltB];
  if (acted) wanted.push(handles.result);

  const clear = await decryptAs(night, player, wanted);
  const seen: SeenRoom = {
    ghostA: Number(clear[handles.ghostA]),
    ghostB: Number(clear[handles.ghostB]),
    boltA: clear[handles.boltA] as boolean,
    boltB: clear[handles.boltB] as boolean,
  };
  if (acted) seen.result = RESULTS[Number(clear[handles.result])];
  return seen;
}

// ---------------------------------------------------------------------------------------------------------
// What the debugger shows (test-only oracle that ignores the access list)
// ---------------------------------------------------------------------------------------------------------

/** The player's number, read with the mock's debugger. */
export async function secretNumber(night: NightTable, id: bigint): Promise<number> {
  return Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, await night.numberHandle(id)));
}

/**
 * The coin handles of a dealt room of the real Night. Coins have no view: their handles appear only in the
 * coprocessor events of the transaction that dealt the room, as the two draws with the coin range.
 */
export async function coinHandles(night: Night, id: bigint, room: number): Promise<[string, string]> {
  const deals = await night.queryFilter(night.filters.RoomDealt(id));
  const deal = deals.find((event) => Number(event.args.room) === room);
  if (deal === undefined) throw new Error(`room ${room} of night ${id} was not dealt`);

  const receipt = await ethers.provider.getTransactionReceipt(deal.transactionHash);
  const coins = fhevm
    .parseCoprocessorEvents([...receipt!.logs])
    .filter((event) => event.eventName === "FheRandBounded")
    .map((event) => event.args as unknown as [string, bigint, bigint, string, string])
    .filter((args) => args[1] === BigInt(engine.COIN_COUNT))
    .map((args) => args[4]);
  if (coins.length !== 2) throw new Error(`expected two coin draws, found ${coins.length}`);
  return [coins[0], coins[1]];
}

/** The real deals of a night of the real Night so far, read with the mock's debugger. */
export async function secretDeals(night: Night, id: bigint): Promise<engine.Deal[]> {
  const dealt = Number((await night.nightInfo(id)).dealt);
  const read = async (handle: string) => Number(await fhevm.debugger.decryptEuint(FhevmType.euint8, handle));
  const deals: engine.Deal[] = [];
  for (let room = 0; room < dealt; room++) {
    const handles = await night.roomHandles(id, room);
    const [coinA, coinB] = await coinHandles(night, id, room);
    deals.push({
      ghostA: await read(handles.ghostA),
      ghostB: await read(handles.ghostB),
      coinA: await read(coinA),
      coinB: await read(coinB),
    });
  }
  return deals;
}

/** The encrypted type a handle carries, as named by the protocol. */
export function typeOfHandle(handle: string): "ebool" | "euint8" | "euint64" | string {
  const code = Number.parseInt(handle.slice(-4, -2), 16);
  return ({ 0: "ebool", 2: "euint8", 5: "euint64" } as Record<number, string>)[code] ?? `type ${code}`;
}

// ---------------------------------------------------------------------------------------------------------
// The flip
// ---------------------------------------------------------------------------------------------------------

/** A finished night's opened values, decoded in canonical order, with the key network's proof. */
export type Opened = OpenedValues & {
  handles: string[];
  dealt: number;
  acted: number;
  /** The night as the rules engine's `replayNight` takes it: only the real deals and moves. */
  revealed: engine.RevealedNight;
  cleartexts: string;
  proof: string;
};

/** Publicly decrypts a finished night, as anyone may, and decodes it. */
export async function openNight(night: NightTable, id: bigint): Promise<Opened> {
  const handles = [...(await night.handlesToOpen(id))];
  const decrypted = await fhevm.publicDecrypt(handles);
  const info = await night.nightInfo(id);
  return decodeOpened(handles, decrypted.abiEncodedClearValues, decrypted.decryptionProof, info.dealt, info.acted);
}

/** Decodes the ABI-encoded cleartexts of `handlesToOpen` as `proveNight` does. */
export function decodeOpened(
  handles: string[],
  cleartexts: string,
  proof: string,
  dealtCount: bigint | number,
  actedCount: bigint | number,
): Opened {
  const values = decodeValues(cleartexts);
  const dealt = Number(dealtCount);
  const acted = Number(actedCount);
  return { handles, ...values, dealt, acted, revealed: toRevealed(values, dealt, acted), cleartexts, proof };
}

/** Re-encodes opened values, for tests that tamper with them. */
export function encodeOpened(values: OpenedValues): string {
  return encodeValues(values);
}

/**
 * The local mock's only key-network signer: a fixed test key of the FHEVM Hardhat plugin
 * (`PRIVATE_KEY_KMS_SIGNER` in its constants), never used outside a local chain. {@link signAsKeyNetwork}
 * checks that the KMSVerifier still lists it, so a plugin upgrade that changes it fails loudly.
 */
const LOCAL_KMS_SIGNER_KEY = "0x388b7680e4e1afa06efbfd45cdd1fe39f3c6af381df6555a19661f283b97de91";

const KMS_VERIFIER_ABI = [
  "function eip712Domain() view returns (bytes1, string, string, uint256, address, bytes32, uint256[])",
  "function getKmsSigners() view returns (address[])",
];

/**
 * Signs any cleartexts for any handles as the local key network would, and returns a decryption proof the
 * KMSVerifier accepts. The real key network only ever signs real decryptions; this lets a test reach the
 * checks that sit behind the signature check, such as the replay, with values that are signed but false.
 */
export async function signAsKeyNetwork(contract: NightTable, handles: string[], cleartexts: string): Promise<string> {
  const { KMSVerifierAddress } = await fhevm.getCoprocessorConfig(await contract.getAddress());
  const verifier = new ethers.Contract(KMSVerifierAddress, KMS_VERIFIER_ABI, ethers.provider);
  const signer = new ethers.Wallet(LOCAL_KMS_SIGNER_KEY);
  const signers = (await verifier.getKmsSigners()) as string[];
  if (!signers.includes(signer.address)) throw new Error("the local key network no longer uses the known test key");

  const [, name, version, chainId, verifyingContract] = await verifier.eip712Domain();
  const extraData = "0x00";
  const signature = await signer.signTypedData(
    { name, version, chainId, verifyingContract },
    {
      PublicDecryptVerification: [
        { name: "ctHandles", type: "bytes32[]" },
        { name: "decryptedResult", type: "bytes" },
        { name: "extraData", type: "bytes" },
      ],
    },
    { ctHandles: handles, decryptedResult: cleartexts, extraData },
  );
  return ethers.solidityPacked(["uint8", "bytes", "bytes"], [1, signature, extraData]);
}
