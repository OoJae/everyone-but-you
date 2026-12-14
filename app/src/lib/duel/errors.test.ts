import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ContractFunctionExecutionError, ContractFunctionRevertedError, encodeErrorResult, type Hex } from "viem";
import { duelAbi } from "../../abi/duel.ts";
import { DecryptRefusedError } from "../fhe/types.ts";
import { FundRequestError } from "../fund.ts";
import { DuelChainError, duelRevertSentence, isStaleRefusal, toDuelChainError } from "./errors.ts";

const PLAYER = "0x1111111111111111111111111111111111111111";

function simulationFailure(data: Hex, functionName: string): ContractFunctionExecutionError {
  const reverted = new ContractFunctionRevertedError({ abi: duelAbi as never, data, functionName });
  return new ContractFunctionExecutionError(reverted, { abi: duelAbi as never, functionName, args: [] });
}

function revert(errorName: string, args: readonly unknown[], functionName = "play"): ContractFunctionExecutionError {
  return simulationFailure(encodeErrorResult({ abi: duelAbi, errorName, args } as never), functionName);
}

describe("duelRevertSentence", () => {
  it("has a sentence for every error of the interface", () => {
    const names = duelAbi.filter((item) => item.type === "error").map((item) => item.name);
    assert.ok(names.length >= 17);
    for (const name of names) assert.ok(duelRevertSentence(name, [1n, 0, 0, 0]), name);
  });

  it("shows seats and laps from 1", () => {
    assert.equal(duelRevertSentence("AlreadyPlayed", [3n, 1, 0]), "Seat 1 already sealed its play for lap 2.");
    assert.equal(duelRevertSentence("InvalidTarget", [3n, 2]), "Seat 3 is not another seat at this table.");
    assert.equal(duelRevertSentence("Unheard", []), undefined);
  });
});

describe("toDuelChainError", () => {
  it("names the contract's refusal and keeps its name", () => {
    const error = toDuelChainError(revert("AlreadyGlanced", [4n, 1]), "glance");
    assert.ok(error instanceof DuelChainError);
    assert.equal(error.code, "REVERTED");
    assert.equal(error.revert, "AlreadyGlanced");
    assert.equal(error.message, "Seat 2 has already used its glance.");
  });

  it("points at the table a guest is already at", () => {
    const error = toDuelChainError(revert("AlreadyAtATable", [PLAYER, 9n], "sit"), "sit");
    assert.equal(error.code, "AT_TABLE");
    assert.equal(error.tableId, 9n);
    assert.match(error.message, /table #9/);
  });

  it("words the sponsor's and the key network's refusals", () => {
    assert.equal(toDuelChainError(new FundRequestError("IP_LIMIT", "Too many today.", 429), "open").code, "SPONSOR");
    const refused = new DecryptRefusedError({ kind: "private", networkMessage: "not allowed", refusedBy: "the ACL" });
    const error = toDuelChainError(refused, "play");
    assert.equal(error.code, "REFUSED");
    assert.match(error.message, /not allowed/);
  });

  it("calls a network failure retryable and anything else unexpected", () => {
    const network = toDuelChainError(new Error("fetch failed"), "play");
    assert.equal(network.code, "NETWORK");
    assert.equal(network.retryable, true);
    assert.equal(toDuelChainError(new Error("boom"), "play").code, "UNEXPECTED");
    const wrapped = new DuelChainError("BUSY", "play", "wait");
    assert.equal(toDuelChainError(wrapped, "glance"), wrapped);
  });
});

describe("isStaleRefusal", () => {
  it("treats 'someone else got there first' as no error", () => {
    assert.equal(isStaleRefusal(revert("NotSettling", [1n], "settle"), "settle"), true);
    assert.equal(isStaleRefusal(revert("AlreadyProven", [1n], "proveDuel"), "prove"), true);
    assert.equal(isStaleRefusal(revert("AlreadyPlayed", [1n, 0, 0]), "play"), true);
    assert.equal(isStaleRefusal(toDuelChainError(revert("LapStillOpen", [1n, 5n], "closeLap"), "closeLap"), "closeLap"), true);
  });

  it("keeps real refusals as errors", () => {
    assert.equal(isStaleRefusal(revert("NotSettling", [1n], "settle"), "play"), false);
    assert.equal(isStaleRefusal(revert("AlreadyGlanced", [1n, 0], "glance"), "glance"), false);
    assert.equal(isStaleRefusal(new Error("boom"), "settle"), false);
  });
});
