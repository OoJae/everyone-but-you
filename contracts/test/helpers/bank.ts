import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import type { AddressLike, ContractTransactionResponse } from "ethers";
import { ethers, fhevm } from "hardhat";

import type { ChipLedger, ConfidentialUSDTMock, Faucet, TableMock, USDTMock } from "../../types";

/** Token units in one chip: one whole token of the 6-decimal confidential USDT. */
export const CHIP = 1_000_000n;

/** Chips one faucet drip gives in the tests. */
export const DRIP_CHIPS = 100n;

/** Token units for a whole number of chips. */
export function chips(count: bigint | number): bigint {
  return BigInt(count) * CHIP;
}

export type Tokens = {
  usdt: USDTMock;
  token: ConfidentialUSDTMock;
};

export type Bank = Tokens & {
  ledger: ChipLedger;
  faucet: Faucet;
  table: TableMock;
  owner: HardhatEthersSigner;
  alice: HardhatEthersSigner;
  bob: HardhatEthersSigner;
  stranger: HardhatEthersSigner;
};

/** Holds the history mint of every fresh token. Nothing ever moves out of it. */
export const HISTORY_HOLDER = "0x000000000000000000000000000000000000dEaD";

let tokenDeployments = 0n;

/**
 * Deploys the local stand-ins for the two Sepolia tokens.
 *
 * A ciphertext handle is a hash of the operation and its input handles, nothing else. Two tokens with the
 * same public history therefore produce the same handles, and the mock's access list outlives each test's
 * contracts: without care, an account granted a handle in one test would still hold it in the next. A live
 * token never repeats itself, because its supply handle carries its whole history. One wrap of an amount
 * no other deployment uses gives each fresh mock the same property.
 */
export async function deployTokens(): Promise<Tokens> {
  const [deployer] = await ethers.getSigners();
  const usdt = await (await ethers.getContractFactory("USDTMock")).deploy();
  const token = await (await ethers.getContractFactory("ConfidentialUSDTMock")).deploy(usdt);

  const history = ++tokenDeployments;
  await usdt.mint(deployer.address, history);
  await usdt.approve(token, history);
  await token.wrap(HISTORY_HOLDER, history);

  return { usdt, token };
}

/**
 * Deploys tokens, ledger, faucet and one registered table. The FHEVM mock does not support chain
 * snapshots, so suites call this from `beforeEach` instead of going through `loadFixture`.
 */
export async function deployBank(): Promise<Bank> {
  const [owner, alice, bob, stranger] = await ethers.getSigners();
  const { usdt, token } = await deployTokens();

  const ledger = await (await ethers.getContractFactory("ChipLedger")).deploy(token, owner.address);
  const faucet = await (
    await ethers.getContractFactory("Faucet")
  ).deploy(usdt, token, ledger, DRIP_CHIPS, owner.address);
  const table = await (await ethers.getContractFactory("TableMock")).deploy(ledger);
  await ledger.registerTable(table);

  return { usdt, token, ledger, faucet, table, owner, alice, bob, stranger };
}

/** Mints `units` of the USDT mock to `holder` and wraps all of it into confidential tokens. */
export async function mintAndWrap(tokens: Tokens, holder: HardhatEthersSigner, units: bigint): Promise<void> {
  await tokens.usdt.mint(holder.address, units);
  await tokens.usdt.connect(holder).approve(tokens.token, units);
  await tokens.token.connect(holder).wrap(holder.address, units);
}

/** Encrypts a 64-bit amount as an input that `user` may submit to `contract`. */
export async function encryptAmount(contract: AddressLike, user: HardhatEthersSigner, units: bigint) {
  const input = await fhevm
    .createEncryptedInput(await ethers.resolveAddress(contract), user.address)
    .add64(units)
    .encrypt();
  return { handle: input.handles[0], proof: input.inputProof };
}

/**
 * Deposits `units` of `from`'s confidential tokens into the ledger through the token's transfer-and-call.
 * Without a beneficiary the callback data is empty and the ledger credits `from`.
 */
export async function deposit(
  bank: Pick<Bank, "token" | "ledger">,
  from: HardhatEthersSigner,
  units: bigint,
  beneficiary?: AddressLike,
): Promise<ContractTransactionResponse> {
  const { handle, proof } = await encryptAmount(bank.token, from, units);
  const data =
    beneficiary === undefined
      ? "0x"
      : ethers.AbiCoder.defaultAbiCoder().encode(["address"], [await ethers.resolveAddress(beneficiary)]);

  return bank.token
    .connect(from)
    ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](bank.ledger, handle, proof, data);
}

/** Gives `holder` confidential tokens and deposits all of them into their own ledger balance. */
export async function fundPlayer(bank: Bank, holder: HardhatEthersSigner, units: bigint): Promise<void> {
  await mintAndWrap(bank, holder, units);
  await deposit(bank, holder, units);
}

/**
 * Reads a 64-bit ciphertext with the mock's debugger, which ignores the access list. Tests use it for
 * values nobody but a contract may decrypt. An unset handle reads as zero, as it does onchain.
 */
export async function reveal(handle: string): Promise<bigint> {
  if (handle === ethers.ZeroHash) return 0n;
  return fhevm.debugger.decryptEuint(FhevmType.euint64, handle);
}

/** A ledger balance in the clear, read with the debugger. */
export async function ledgerBalance(ledger: ChipLedger, account: AddressLike): Promise<bigint> {
  return reveal(await ledger.balanceOf(account));
}

/** A confidential token balance in the clear, read with the debugger. */
export async function tokenBalance(token: ConfidentialUSDTMock, account: AddressLike): Promise<bigint> {
  return reveal(await token.confidentialBalanceOf(account));
}

/** Decrypts a 64-bit handle the way a user would: it only succeeds if `user` is on the access list. */
export function decryptAs(handle: string, contract: AddressLike, user: HardhatEthersSigner): Promise<bigint> {
  return fhevm.userDecryptEuint(FhevmType.euint64, handle, contract, user);
}

/** Asserts that the key network would refuse to decrypt `handle` for `user`. */
export async function expectRefused(handle: string, contract: AddressLike, user: HardhatEthersSigner): Promise<void> {
  await expect(decryptAs(handle, contract, user)).to.be.rejectedWith(
    `User ${user.address} is not authorized to user decrypt handle ${handle}`,
  );
}
