/**
 * The one way the app sends a transaction.
 *
 * Every write goes through `sendTx`, which sets the fees itself (see feeMath.ts), takes the gas
 * limit from the caller, signs with the guest key in the page, and waits for the receipt. Nothing
 * is left to a node's estimate: public endpoints disagree on tips, and a gas estimate for a
 * transaction that does encrypted work is an extra round trip that the caller already knows better.
 */
import {
  BaseError,
  encodeFunctionData,
  keccak256,
  type Abi,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hex,
  type TransactionReceipt,
} from "viem";
import type { LocalAccount } from "viem/accounts";
import { chain, isLocal, publicClient } from "./chain.ts";
import { env } from "./env.ts";
import { maxTxCost, quoteFees, type FeeQuote } from "./feeMath.ts";
import type { Guest } from "./guest.ts";
import { withRetry } from "./retry.ts";

export { FeeTooHighError, type FeeQuote } from "./feeMath.ts";

/** Ten Sepolia blocks. A transaction with a doubled base fee that is still pending by then is stuck. */
const CONFIRMATION_TIMEOUT_MS = isLocal ? 30_000 : 120_000;

type WriteMutability = "nonpayable" | "payable";

export interface SendTxRequest<
  TAbi extends Abi,
  TName extends ContractFunctionName<TAbi, WriteMutability>,
> {
  /** The guest whose key signs and pays. */
  readonly guest: Guest;
  readonly address: Address;
  readonly abi: TAbi;
  readonly functionName: TName;
  readonly args: ContractFunctionArgs<TAbi, WriteMutability, TName>;
  /** Gas limit. The account must hold `gas * maxFeePerGas`, so keep it close to the real cost. */
  readonly gas: bigint;
  readonly value?: bigint;
  /**
   * Run the call against the latest block first and refuse to send if it reverts. On by default: a
   * revert that is caught here costs the guest nothing and names the contract's error.
   */
  readonly simulate?: boolean;
  /** Called as soon as a node has accepted the transaction, before it is mined. */
  readonly onBroadcast?: (hash: Hex) => void;
}

export interface TxResult {
  readonly hash: Hex;
  readonly receipt: TransactionReceipt;
  readonly fees: FeeQuote;
  readonly nonce: number;
  /** Milliseconds from the call to a node accepting the transaction. */
  readonly broadcastMs: number;
  /** Milliseconds from the call to the receipt. */
  readonly confirmMs: number;
}

/** The guest cannot cover the worst-case cost of the transaction. Nothing was sent. */
export class InsufficientFundsError extends Error {
  readonly code = "INSUFFICIENT_FUNDS";
  readonly address: Address;
  readonly balanceWei: bigint;
  readonly requiredWei: bigint;

  constructor(address: Address, balanceWei: bigint, requiredWei: bigint) {
    super(`${address} holds ${balanceWei} wei and this transaction needs up to ${requiredWei}.`);
    this.name = "InsufficientFundsError";
    this.address = address;
    this.balanceWei = balanceWei;
    this.requiredWei = requiredWei;
  }
}

/** The transaction was mined and reverted. Its gas was spent. */
export class TxRevertedError extends Error {
  readonly code = "TX_REVERTED";
  readonly hash: Hex;
  readonly receipt: TransactionReceipt;

  constructor(hash: Hex, receipt: TransactionReceipt) {
    super(`Transaction ${hash} was mined in block ${receipt.blockNumber} and reverted.`);
    this.name = "TxRevertedError";
    this.hash = hash;
    this.receipt = receipt;
  }
}

/**
 * No receipt arrived in time. The transaction may still be mined later: it was broadcast, and
 * nothing replaces it. Check the hash before sending the same action again.
 */
export class TxNotConfirmedError extends Error {
  readonly code = "TX_NOT_CONFIRMED";
  readonly hash: Hex;

  constructor(hash: Hex, waitedMs: number, options?: ErrorOptions) {
    super(`Transaction ${hash} had no receipt after ${Math.round(waitedMs / 1000)} seconds.`, options);
    this.name = "TxNotConfirmedError";
    this.hash = hash;
  }
}

/** Fees for a transaction sent now, from the latest block's base fee. */
export async function currentFees(): Promise<FeeQuote> {
  const block = await publicClient.getBlock({ blockTag: "latest" });
  return quoteFees(block.baseFeePerGas ?? 0n, {
    priorityFeeWei: env.priorityFeeWei,
    maxFeeCapWei: env.maxFeeCapWei,
  });
}

/**
 * Signs, broadcasts and confirms one contract call.
 *
 * Calls for the same guest run one after another, in the order they were made, so two quick
 * actions can never race for a nonce.
 *
 * @throws {InsufficientFundsError} before sending, when the guest cannot cover `gas * maxFeePerGas`.
 * @throws {FeeTooHighError} before sending, when the base fee is above the configured ceiling.
 * @throws {TxRevertedError} when the transaction was mined and reverted.
 * @throws {TxNotConfirmedError} when no receipt arrived in time.
 * @throws viem's `ContractFunctionExecutionError` when the simulation reverts; nothing was sent.
 */
export function sendTx<
  const TAbi extends Abi,
  TName extends ContractFunctionName<TAbi, WriteMutability>,
>(request: SendTxRequest<TAbi, TName>): Promise<TxResult> {
  return inOrder(request.guest.address, () => send(request as unknown as UntypedRequest));
}

/** The request once the ABI-derived types have done their job at the call site. */
interface UntypedRequest {
  readonly guest: Guest;
  readonly address: Address;
  readonly abi: Abi;
  readonly functionName: string;
  readonly args: readonly unknown[];
  readonly gas: bigint;
  readonly value?: bigint;
  readonly simulate?: boolean;
  readonly onBroadcast?: (hash: Hex) => void;
}

const queues = new Map<Address, Promise<void>>();
/** The highest nonce each guest has had mined, as seen by this page. */
const minedNonces = new Map<Address, number>();

function inOrder<T>(address: Address, task: () => Promise<T>): Promise<T> {
  const result = (queues.get(address) ?? Promise.resolve()).then(task);
  queues.set(
    address,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

async function send(request: UntypedRequest): Promise<TxResult> {
  const { guest, address, abi, functionName, args, gas, value = 0n } = request;
  const startedAt = performance.now();
  const data = encodeFunctionData({ abi, functionName, args });

  // Reads and the simulation are idempotent, so a network hiccup is retried here. Nothing below
  // signs a second transaction: the one signed transaction is rebroadcast instead.
  const [fees, balance, pendingNonce] = await withRetry(() =>
    Promise.all([
      currentFees(),
      publicClient.getBalance({ address: guest.address }),
      publicClient.getTransactionCount({ address: guest.address, blockTag: "pending" }),
    ]),
  );

  const required = maxTxCost(gas, fees, value);
  if (balance < required) throw new InsufficientFundsError(guest.address, balance, required);

  if (request.simulate ?? true) {
    await withRetry(() =>
      publicClient.simulateContract({
        account: guest.address,
        address,
        abi,
        functionName,
        args,
        gas,
        value,
      }),
    );
  }

  // An endpoint that lags a block can report a nonce this page has already seen mined.
  const nonce = Math.max(pendingNonce, (minedNonces.get(guest.address) ?? -1) + 1);

  const hash = await signAndBroadcast(guest.account, { to: address, data, value, gas, nonce, fees });
  const broadcastMs = performance.now() - startedAt;
  request.onBroadcast?.(hash);

  let receipt: TransactionReceipt;
  try {
    receipt = await publicClient.waitForTransactionReceipt({
      hash,
      timeout: CONFIRMATION_TIMEOUT_MS,
    });
  } catch (error) {
    throw new TxNotConfirmedError(hash, performance.now() - startedAt, { cause: error });
  }

  minedNonces.set(guest.address, Math.max(nonce, minedNonces.get(guest.address) ?? -1));
  if (receipt.status !== "success") throw new TxRevertedError(hash, receipt);

  return { hash, receipt, fees, nonce, broadcastMs, confirmMs: performance.now() - startedAt };
}

/** A transaction with every field decided: nothing is left for a node to fill in. */
export interface RawTx {
  readonly to: Address;
  readonly data?: Hex;
  readonly value?: bigint;
  readonly gas: bigint;
  readonly nonce: number;
  readonly fees: FeeQuote;
}

/**
 * Signs an EIP-1559 transaction with a local key and hands it to the network, without waiting for
 * it to be mined. `sendTx` is built on this; the gas sponsor uses it directly for plain transfers.
 * @returns The transaction hash.
 */
export async function signAndBroadcast(account: LocalAccount, tx: RawTx): Promise<Hex> {
  // Signing with the account itself is local: no node is asked anything.
  const serialized = await account.signTransaction({
    type: "eip1559",
    chainId: chain.id,
    to: tx.to,
    data: tx.data,
    value: tx.value ?? 0n,
    gas: tx.gas,
    nonce: tx.nonce,
    maxFeePerGas: tx.fees.maxFeePerGas,
    maxPriorityFeePerGas: tx.fees.maxPriorityFeePerGas,
  });
  const hash = keccak256(serialized);
  // Rebroadcasting the same signed bytes is idempotent: the hash cannot change.
  await withRetry(() => broadcast(serialized, hash));
  return hash;
}

/**
 * Hands the signed transaction to the network. The hash is known before sending, which makes a
 * retry safe: when the failover transport resends to a second endpoint after the first one already
 * accepted it, the second answers "already known" (or "nonce too low" once it is mined), and that
 * is success as long as the network knows this exact transaction.
 */
async function broadcast(serializedTransaction: Hex, hash: Hex): Promise<void> {
  try {
    await publicClient.sendRawTransaction({ serializedTransaction });
  } catch (error) {
    const text = errorText(error).toLowerCase();
    if (/already known|known transaction|already imported|already_exists/.test(text)) return;
    if (text.includes("nonce too low") && (await isKnownToNetwork(hash))) return;
    throw error;
  }
}

async function isKnownToNetwork(hash: Hex): Promise<boolean> {
  try {
    await publicClient.getTransaction({ hash });
    return true;
  } catch {
    return false;
  }
}

/** Everything an error and its causes say, for matching node messages that have no stable code. */
export function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 8; depth += 1) {
    parts.push(current.message);
    if (current instanceof BaseError && current.details) parts.push(current.details);
    current = current.cause;
  }
  return parts.join("\n");
}
