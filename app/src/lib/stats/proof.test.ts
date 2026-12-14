import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, keccak256, toBytes, type Hex } from "viem";
import { nightAbi } from "../../abi/night.ts";
import type { RawLog } from "../logs.ts";
import { cleartextsFromProveInput, collectProvenTxs, NIGHT_PROVEN_TOPIC, ProveInputError, searchStartBlock } from "./proof.ts";

const NIGHT = "0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A";
const PLAYER = "0x00000000000000000000000000000000000000a1";
const CLEARTEXTS: Hex = `0x${"00".repeat(31)}3c${"00".repeat(32 * 20)}`;
const PROOF: Hex = "0xdeadbeef";

function provenLog(id: bigint, txHash: Hex | null, owed = 10, funded = true): RawLog {
  const topics = encodeEventTopics({ abi: nightAbi, eventName: "NightProven", args: { id, player: PLAYER } }) as Hex[];
  return {
    address: NIGHT,
    transactionHash: txHash,
    blockNumber: "0x10",
    data: encodeAbiParameters([{ type: "uint8" }, { type: "bool" }], [owed, funded]),
    topics,
  };
}

const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

describe("NIGHT_PROVEN_TOPIC", () => {
  it("is the keccak of the event's signature", () => {
    assert.equal(NIGHT_PROVEN_TOPIC, keccak256(toBytes("NightProven(uint256,address,uint8,bool)")));
  });
});

describe("cleartextsFromProveInput", () => {
  const input = encodeFunctionData({ abi: nightAbi, functionName: "proveNight", args: [7n, CLEARTEXTS, PROOF] });

  it("returns the cleartexts of a proveNight call for the night asked about", () => {
    assert.equal(cleartextsFromProveInput(input, 7n), CLEARTEXTS);
  });

  it("refuses a call for another night", () => {
    assert.throws(() => cleartextsFromProveInput(input, 8n), (error: unknown) => {
      assert.ok(error instanceof ProveInputError);
      assert.equal(error.message, "The proof transaction proves night 7, not night 8.");
      return true;
    });
  });

  it("refuses another function and input that is no call at all", () => {
    const expire = encodeFunctionData({ abi: nightAbi, functionName: "expire", args: [7n] });
    assert.throws(() => cleartextsFromProveInput(expire, 7n), /calls expire, not proveNight/);
    assert.throws(() => cleartextsFromProveInput("0x12345678", 7n), ProveInputError);
    assert.throws(() => cleartextsFromProveInput("0x", 7n), ProveInputError);
  });
});

describe("collectProvenTxs", () => {
  it("maps each proven night to its transaction, keeping the first one seen", () => {
    const found = new Map<bigint, Hex>();
    collectProvenTxs(found, [provenLog(3n, hash(1)), provenLog(4n, hash(2)), provenLog(3n, hash(9))]);
    assert.deepEqual([...found.entries()], [
      [3n, hash(1)],
      [4n, hash(2)],
    ]);
  });

  it("skips other events, pending logs and undecodable data", () => {
    const found = new Map<bigint, Hex>();
    const finished = encodeEventTopics({ abi: nightAbi, eventName: "NightFinished", args: { id: 5n, player: PLAYER } }) as Hex[];
    collectProvenTxs(found, [
      { address: NIGHT, transactionHash: hash(3), blockNumber: "0x1", data: encodeAbiParameters([{ type: "bool" }], [true]), topics: finished },
      provenLog(6n, null),
      { ...provenLog(7n, hash(4)), data: "0x" },
      { address: NIGHT, transactionHash: hash(5), blockNumber: "0x1", data: "0x", topics: [] },
    ]);
    assert.equal(found.size, 0);
  });
});

describe("searchStartBlock", () => {
  it("starts at the Sepolia deployment's block, in any letter case, and at 0 otherwise", () => {
    assert.equal(searchStartBlock(NIGHT), 12_335_682n);
    assert.equal(searchStartBlock(NIGHT.toLowerCase()), 12_335_682n);
    assert.equal(searchStartBlock("0x5FC8d32690cc91D4c39d9d3abcBD16989F875707"), 0n);
  });
});
