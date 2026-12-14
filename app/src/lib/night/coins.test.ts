import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { aclAbi } from "../fhe/protocol.ts";
import { coinHandlesFromLogs, selfGrants, type LogLike } from "./coins.ts";

const ACL: Address = "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D";
const NIGHT: Address = "0x00000000000000000000000000000000000000aa";
const PLAYER: Address = "0x00000000000000000000000000000000000000bb";
const LEDGER: Address = "0x00000000000000000000000000000000000000cc";

/** A Sepolia handle: 21 bytes of hash, index, chain id 11155111, type, version 0. */
function handle(seed: number, type: "ebool" | "euint8"): Hex {
  const hash = seed.toString(16).padStart(42, "0");
  const chainId = (11155111).toString(16).padStart(16, "0");
  return `0x${hash}00${chainId}${type === "ebool" ? "00" : "02"}00`;
}

function allowed(caller: Address, account: Address, value: Hex, address: Address = ACL): LogLike {
  return {
    address,
    topics: encodeEventTopics({ abi: aclAbi, eventName: "Allowed", args: { caller, account } }) as Hex[],
    data: encodeAbiParameters([{ type: "bytes32" }], [value]),
  };
}

/** The ACL log of `_deal` (Night.sol): each `_show` grants the Night, then the player. */
function dealLogs(h: { gA: Hex; gB: Hex; cA: Hex; cB: Hex; bA: Hex; bB: Hex }): LogLike[] {
  return [
    allowed(NIGHT, NIGHT, h.gA),
    allowed(NIGHT, PLAYER, h.gA),
    allowed(NIGHT, NIGHT, h.gB),
    allowed(NIGHT, PLAYER, h.gB),
    allowed(NIGHT, NIGHT, h.cA),
    allowed(NIGHT, NIGHT, h.cB),
    allowed(NIGHT, NIGHT, h.bA),
    allowed(NIGHT, PLAYER, h.bA),
    allowed(NIGHT, NIGHT, h.bB),
    allowed(NIGHT, PLAYER, h.bB),
  ];
}

const ROOM = {
  gA: handle(1, "euint8"),
  gB: handle(2, "euint8"),
  cA: handle(3, "euint8"),
  cB: handle(4, "euint8"),
  bA: handle(5, "ebool"),
  bB: handle(6, "ebool"),
};

describe("selfGrants", () => {
  it("keeps only the Night's grants to itself, in log order", () => {
    const logs = [allowed(LEDGER, NIGHT, handle(9, "ebool")), ...dealLogs(ROOM)];
    assert.deepEqual(selfGrants(logs, ACL, NIGHT), [ROOM.gA, ROOM.gB, ROOM.cA, ROOM.cB, ROOM.bA, ROOM.bB]);
  });

  it("ignores logs from other contracts and other events", () => {
    const foreign = allowed(NIGHT, NIGHT, ROOM.cA, LEDGER);
    const other: LogLike = { address: ACL, topics: [`0x${"11".repeat(32)}`], data: "0x" };
    assert.deepEqual(selfGrants([foreign, other], ACL, NIGHT), []);
  });
});

describe("coinHandlesFromLogs", () => {
  const args = { acl: ACL, night: NIGHT, ghostB: ROOM.gB, boltA: ROOM.bA };

  it("finds the two coins between ghost B and bolt A", () => {
    assert.deepEqual(coinHandlesFromLogs(dealLogs(ROOM), args), { coinA: ROOM.cA, coinB: ROOM.cB });
  });

  it("works in an enter transaction, after the number and the escrow", () => {
    const before = [allowed(LEDGER, NIGHT, handle(7, "ebool")), allowed(NIGHT, NIGHT, handle(8, "euint8"))];
    assert.deepEqual(coinHandlesFromLogs([...before, ...dealLogs(ROOM)], args), { coinA: ROOM.cA, coinB: ROOM.cB });
  });

  it("matches handles whatever their letter case", () => {
    const upper = { ...args, ghostB: ROOM.gB.toUpperCase().replace("0X", "0x") as Hex };
    assert.notEqual(coinHandlesFromLogs(dealLogs(ROOM), upper), null);
  });

  it("refuses to guess when the log does not have the expected shape", () => {
    const logs = dealLogs(ROOM).filter((_, index) => index !== 5); // coin B missing
    assert.equal(coinHandlesFromLogs(logs, args), null);
    assert.equal(coinHandlesFromLogs([], args), null);
  });

  it("refuses handles that are not 8-bit integers", () => {
    const wrongType = { ...ROOM, cA: handle(3, "ebool") };
    assert.equal(coinHandlesFromLogs(dealLogs(wrongType), args), null);
  });
});
