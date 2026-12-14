/**
 * The browser's side of the gas sponsor: ask once, then wait for the ether to arrive.
 */
import type { Address, Hex } from "viem";
import { isLocal, publicClient } from "./chain.ts";

/** Two Sepolia blocks is typical; this allows for several slow ones. */
const ARRIVAL_TIMEOUT_MS = isLocal ? 15_000 : 90_000;
const POLL_MS = isLocal ? 250 : 2_000;

/** The sponsor said no. `code` is one of the route's error codes, such as `IP_LIMIT` or `SPONSOR_EMPTY`. */
export class FundRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "FundRequestError";
    this.code = code;
    this.status = status;
  }
}

export type FundResult =
  | { readonly funded: true; readonly txHash: Hex; readonly amountWei: bigint; readonly balanceWei: bigint }
  | { readonly funded: false; readonly balanceWei: bigint };

const pending = new Map<Address, Promise<FundResult>>();

/**
 * Makes sure a guest can pay for gas. Call it once when a guest first plays: the sponsor tops the
 * account up only if its balance is below the server's threshold, and otherwise answers at once.
 * Resolves when the ether is spendable. Concurrent calls for one address share a single request.
 *
 * @throws {FundRequestError} when the sponsor refuses (limits reached, not configured, empty).
 * @throws {Error} when the transfer was sent but did not arrive in time.
 */
export function ensureFunded(address: Address): Promise<FundResult> {
  const existing = pending.get(address);
  if (existing !== undefined) return existing;

  const request = requestFunds(address).finally(() => pending.delete(address));
  pending.set(address, request);
  return request;
}

async function requestFunds(address: Address): Promise<FundResult> {
  const before = await publicClient.getBalance({ address });

  const response = await fetch("/api/fund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address }),
  });
  const body = (await response.json().catch(() => null)) as
    | { funded: true; txHash: Hex; amountWei: string }
    | { funded: false; balanceWei: string }
    | { error: { code: string; message: string } }
    | null;

  if (body === null || "error" in body || !response.ok) {
    const error = body !== null && "error" in body ? body.error : undefined;
    throw new FundRequestError(
      error?.code ?? "BAD_RESPONSE",
      error?.message ?? `The sponsor answered with HTTP ${response.status}.`,
      response.status,
    );
  }
  if (!body.funded) return { funded: false, balanceWei: BigInt(body.balanceWei) };

  const balanceWei = await waitForBalanceAbove(address, before, body.txHash);
  return { funded: true, txHash: body.txHash, amountWei: BigInt(body.amountWei), balanceWei };
}

async function waitForBalanceAbove(address: Address, floor: bigint, txHash: Hex): Promise<bigint> {
  const deadline = Date.now() + ARRIVAL_TIMEOUT_MS;
  for (;;) {
    const balance = await publicClient.getBalance({ address });
    if (balance > floor) return balance;
    // A transfer that was mined but failed will never arrive: say so now instead of at the deadline.
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null);
    if (receipt?.status === "reverted") {
      throw new Error(`The sponsor's transfer ${txHash} failed on chain. Try again; nothing was spent from your key.`);
    }
    if (Date.now() >= deadline) {
      throw new Error(`The sponsor's transfer ${txHash} has not arrived after ${ARRIVAL_TIMEOUT_MS / 1000} seconds.`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
