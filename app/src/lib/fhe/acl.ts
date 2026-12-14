/**
 * What the protocol's access-control contract says about one handle: who may decrypt it now, and,
 * from its event log, every grant and public mark over a span of blocks. These are the same onchain
 * facts the key network checks before it decrypts anything for anyone.
 */
import { decodeEventLog, pad, toEventSelector, type Address, type Hex } from "viem";
import { publicClient } from "../chain.ts";
import { scanLogs, type RawLog } from "../logs.ts";
import { withRetry } from "../retry.ts";
import { aclAddress } from "./index.ts";
import { aclAbi } from "./protocol.ts";

export interface AclFacts {
  readonly handle: Hex;
  readonly acl: Address;
  /** `persistAllowed(handle, account)` for each account asked about, in order. */
  readonly allowed: readonly { readonly account: Address; readonly allowed: boolean }[];
  /** `isAllowedForDecryption(handle)`: anyone may have it publicly decrypted. */
  readonly isPublic: boolean;
}

/** Reads the ACL's current answer for a handle and some accounts. */
export async function readAclFacts(handle: Hex, accounts: readonly Address[]): Promise<AclFacts> {
  const [isPublic, ...allowed] = await withRetry(() =>
    Promise.all([
      publicClient.readContract({ address: aclAddress, abi: aclAbi, functionName: "isAllowedForDecryption", args: [handle] }),
      ...accounts.map((account) =>
        publicClient.readContract({ address: aclAddress, abi: aclAbi, functionName: "persistAllowed", args: [handle, account] }),
      ),
    ]),
  );
  return {
    handle,
    acl: aclAddress,
    allowed: accounts.map((account, i) => ({ account, allowed: allowed[i] === true })),
    isPublic,
  };
}

const ALLOWED = toEventSelector("Allowed(address,address,bytes32)");
const ALLOWED_FOR_DECRYPTION = toEventSelector("AllowedForDecryption(address,bytes32[])");

export interface AclEventRef {
  readonly txHash: Hex;
  readonly blockNumber: bigint;
}

export interface AclHistory {
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  /** Every `Allowed` event that named `account` for this handle in the range. */
  readonly grantsToAccount: readonly AclEventRef[];
  /** The `AllowedForDecryption` event, emitted by `publisher`, that made this handle public. */
  readonly madePublic: AclEventRef | null;
}

function ref(log: RawLog): AclEventRef | null {
  if (log.transactionHash === null || log.blockNumber === null) return null;
  return { txHash: log.transactionHash, blockNumber: BigInt(log.blockNumber) };
}

/**
 * Scans the ACL's log over `[fromBlock, toBlock]` for every grant of `handle` to `account` and for
 * the moment `publisher` made it public. The ACL logs every grant, so an empty `grantsToAccount` over
 * a handle's whole life means the account was never on its list.
 * @throws When the endpoints refuse the log queries.
 */
export async function readAclHistory(args: {
  handle: Hex;
  account: Address;
  publisher: Address;
  fromBlock: bigint;
  toBlock: bigint;
}): Promise<AclHistory> {
  const { handle, account, publisher, fromBlock, toBlock } = args;
  const target = handle.toLowerCase();
  const grantsToAccount: AclEventRef[] = [];
  let madePublic: AclEventRef | null = null;

  await scanLogs({
    address: aclAddress,
    topics: [ALLOWED, null, pad(account, { size: 32 })],
    fromBlock,
    toBlock,
    onLogs: (logs) => {
      for (const log of logs) {
        const decoded = decode(log);
        if (decoded?.eventName !== "Allowed" || decoded.args.handle.toLowerCase() !== target) continue;
        const found = ref(log);
        if (found !== null) grantsToAccount.push(found);
      }
    },
  });

  await scanLogs({
    address: aclAddress,
    topics: [ALLOWED_FOR_DECRYPTION, pad(publisher, { size: 32 })],
    fromBlock,
    toBlock,
    onLogs: (logs) => {
      for (const log of logs) {
        const decoded = decode(log);
        if (decoded?.eventName !== "AllowedForDecryption") continue;
        if (!decoded.args.handlesList.some((listed) => listed.toLowerCase() === target)) continue;
        madePublic = ref(log);
        return true;
      }
      return false;
    },
  });

  return { fromBlock, toBlock, grantsToAccount, madePublic };
}

function decode(log: RawLog) {
  const [signature, ...rest] = log.topics;
  if (signature === undefined) return null;
  try {
    return decodeEventLog({ abi: aclAbi, data: log.data, topics: [signature, ...rest] });
  } catch {
    return null;
  }
}
