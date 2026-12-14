import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, keccak256, toBytes, type Hex } from "viem";
import { duelAbi } from "../../abi/duel.ts";
import type { RawLog } from "../logs.ts";
import { NIGHT_PROVEN_TOPIC, ProveInputError } from "../stats/proof.ts";
import { cleartextsFromProveDuelInput, DUEL_PROVEN_TOPIC, duelSearchStartBlock, provenTxOf } from "./proof.ts";

const DUEL = "0x45F6E85d69184de355Ab870A9d8D9AD9ea1F3fcB";
const CLEARTEXTS: Hex = `0x${"00".repeat(31)}21${"00".repeat(32 * 13)}`;
const PROOF: Hex = "0xdeadbeef";

const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

function provenLog(id: bigint, txHash: Hex | null): RawLog {
  const topics = encodeEventTopics({ abi: duelAbi, eventName: "DuelProven", args: { id } }) as Hex[];
  return {
    address: DUEL,
    transactionHash: txHash,
    blockNumber: "0x10",
    data: encodeAbiParameters([{ type: "uint8[]" }, { type: "bool" }], [[28, 20], true]),
    topics,
  };
}

describe("DUEL_PROVEN_TOPIC", () => {
  it("is the keccak of the event's signature", () => {
    assert.equal(DUEL_PROVEN_TOPIC, keccak256(toBytes("DuelProven(uint256,uint8[],bool)")));
  });
});

describe("cleartextsFromProveDuelInput", () => {
  const input = encodeFunctionData({ abi: duelAbi, functionName: "proveDuel", args: [2n, CLEARTEXTS, PROOF] });
  const isProveInput = (error: unknown) => error instanceof ProveInputError;

  it("returns the cleartexts of a proveDuel call for the table asked about", () => {
    assert.equal(cleartextsFromProveDuelInput(input, 2n), CLEARTEXTS);
  });

  it("refuses a call for another table", () => {
    assert.throws(() => cleartextsFromProveDuelInput(input, 3n), isProveInput);
  });

  it("refuses another function of the Duel", () => {
    const settle = encodeFunctionData({ abi: duelAbi, functionName: "settle", args: [2n] });
    assert.throws(() => cleartextsFromProveDuelInput(settle, 2n), isProveInput);
  });

  it("refuses input that is not a Duel call at all", () => {
    assert.throws(() => cleartextsFromProveDuelInput("0x12345678", 2n), isProveInput);
  });
});

describe("provenTxOf", () => {
  it("finds the transaction that proved the table", () => {
    assert.equal(provenTxOf([provenLog(1n, hash(1)), provenLog(2n, hash(2))], 2n), hash(2));
  });

  it("is null when no log proves the table", () => {
    assert.equal(provenTxOf([provenLog(1n, hash(1))], 2n), null);
    assert.equal(provenTxOf([], 2n), null);
  });

  it("skips logs with no transaction and logs of other events", () => {
    const other: RawLog = { ...provenLog(2n, hash(9)), topics: [NIGHT_PROVEN_TOPIC, ...provenLog(2n, null).topics.slice(1)] };
    assert.equal(provenTxOf([provenLog(2n, null), other], 2n), null);
    assert.equal(provenTxOf([provenLog(2n, null), other, provenLog(2n, hash(3))], 2n), hash(3));
  });
});

describe("duelSearchStartBlock", () => {
  it("knows the Sepolia deployment, whatever the address's case", () => {
    assert.equal(duelSearchStartBlock(DUEL), 12_336_397n);
    assert.equal(duelSearchStartBlock(DUEL.toLowerCase()), 12_336_397n);
  });

  it("starts at block 0 for any other deployment", () => {
    assert.equal(duelSearchStartBlock("0x00000000000000000000000000000000000000d1"), 0n);
  });
});
