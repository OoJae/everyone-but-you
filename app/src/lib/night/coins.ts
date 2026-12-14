/**
 * Finding a room's coin handles. The Night never hands them out: no view or event returns them while
 * the night is in progress. But the protocol's access-control contract logs every grant, and dealing
 * a room grants the Night its own six new values in a fixed order (Night.sol, `_deal`):
 *
 *   ghostA, ghostB, coinA, coinB, boltA, boltB
 *
 * The ghosts and bolts are also granted to the player and appear in `RoomDealt`, so the two handles
 * the Night granted itself between ghost B and bolt A are the coins. Knowing a handle is harmless:
 * the access list still decides who may decrypt it, which is what the break-it panel shows. Pure.
 */
import { decodeEventLog, type Address, type Hex } from "viem";
import { aclAbi, handleType } from "../fhe/protocol.ts";

/** The fields of a receipt log this reads. */
export interface LogLike {
  readonly address: Address;
  readonly topics: readonly Hex[];
  readonly data: Hex;
}

export interface CoinHandles {
  readonly coinA: Hex;
  readonly coinB: Hex;
}

/**
 * The handles the Night granted to itself in one transaction, in log order: `Allowed(caller, account,
 * handle)` events from the ACL with both caller and account equal to the Night.
 */
export function selfGrants(logs: readonly LogLike[], acl: Address, night: Address): Hex[] {
  const handles: Hex[] = [];
  const aclLower = acl.toLowerCase();
  const nightLower = night.toLowerCase();
  for (const log of logs) {
    if (log.address.toLowerCase() !== aclLower) continue;
    const [signature, ...rest] = log.topics;
    if (signature === undefined) continue;
    let decoded;
    try {
      decoded = decodeEventLog({ abi: aclAbi, data: log.data, topics: [signature, ...rest] });
    } catch {
      continue;
    }
    if (decoded.eventName !== "Allowed") continue;
    if (decoded.args.caller.toLowerCase() !== nightLower || decoded.args.account.toLowerCase() !== nightLower) continue;
    handles.push(decoded.args.handle);
  }
  return handles;
}

/**
 * The coin handles of the room dealt in a transaction, from its logs and the room's `RoomDealt`
 * handles. Null when the logs do not have the expected shape (another contract version, a missing
 * log): the caller then says so rather than guessing.
 */
export function coinHandlesFromLogs(
  logs: readonly LogLike[],
  args: { readonly acl: Address; readonly night: Address; readonly ghostB: Hex; readonly boltA: Hex },
): CoinHandles | null {
  const grants = selfGrants(logs, args.acl, args.night).map((handle) => handle.toLowerCase() as Hex);
  const afterGhostB = grants.lastIndexOf(args.ghostB.toLowerCase() as Hex);
  const atBoltA = grants.indexOf(args.boltA.toLowerCase() as Hex);
  if (afterGhostB < 0 || atBoltA < 0 || atBoltA - afterGhostB !== 3) return null;
  const coinA = grants[afterGhostB + 1];
  const coinB = grants[afterGhostB + 2];
  if (coinA === undefined || coinB === undefined) return null;
  if (handleType(coinA) !== "euint8" || handleType(coinB) !== "euint8") return null;
  return { coinA, coinB };
}
