import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  type Hex,
} from "viem";
import { nightAbi } from "../abi/night.ts";
import { inputVerifierAbi, kmsVerifierAbi } from "./fhe/protocol.ts";
import { formatRevert, revertOf } from "./revert.ts";

const PLAYER = "0x1111111111111111111111111111111111111111";

function simulationFailure(abi: readonly unknown[], data: Hex, functionName: string): ContractFunctionExecutionError {
  const reverted = new ContractFunctionRevertedError({ abi: abi as never, data, functionName });
  return new ContractFunctionExecutionError(reverted, { abi: abi as never, functionName, args: [] });
}

describe("revertOf", () => {
  it("names a Night error with its arguments", () => {
    const data = encodeErrorResult({ abi: nightAbi, errorName: "NoNightInProgress", args: [PLAYER] });
    const revert = revertOf(simulationFailure(nightAbi, data, "act"));
    assert.ok(revert);
    assert.equal(revert.name, "NoNightInProgress");
    assert.deepEqual(revert.args, [PLAYER]);
    assert.equal(revert.raw, data);
    assert.equal(revert.selector, data.slice(0, 10));
    assert.equal(formatRevert(revert), `NoNightInProgress(${PLAYER})`);
  });

  it("names a KMS verifier error once its ABI is included", () => {
    const abi = [...nightAbi, ...kmsVerifierAbi];
    const data = encodeErrorResult({ abi: kmsVerifierAbi, errorName: "KMSInvalidSigner", args: [PLAYER] });
    const revert = revertOf(simulationFailure(abi, data, "proveNight"));
    assert.equal(revert?.name, "KMSInvalidSigner");
    assert.equal(formatRevert(revert!), `KMSInvalidSigner(${PLAYER})`);
  });

  it("keeps the selector of an error the ABI does not know", () => {
    const data = encodeErrorResult({ abi: kmsVerifierAbi, errorName: "KMSInvalidSigner", args: [PLAYER] });
    const revert = revertOf(simulationFailure(nightAbi, data, "proveNight"));
    assert.equal(revert?.name, "unknown");
    assert.equal(formatRevert(revert!), `unknown error ${data.slice(0, 10)}`);
  });

  it("formats numbers and tuples", () => {
    const data = encodeErrorResult({ abi: nightAbi, errorName: "NotExpiredYet", args: [3n, 1_700_000_000n] });
    const revert = revertOf(simulationFailure(nightAbi, data, "expire"));
    assert.equal(formatRevert(revert!), "NotExpiredYet(3, 1700000000)");
  });

  it("names the refusals of a copied sealed move", () => {
    const abi = [...nightAbi, ...inputVerifierAbi];
    const handle: Hex = `0x${"ab".repeat(32)}`;
    const bare = encodeErrorResult({ abi: nightAbi, errorName: "SenderNotAllowedToUseHandle", args: [handle, PLAYER] });
    assert.equal(formatRevert(revertOf(simulationFailure(abi, bare, "act"))!), `SenderNotAllowedToUseHandle(${handle}, ${PLAYER})`);
    const copied = encodeErrorResult({ abi: inputVerifierAbi, errorName: "InvalidSigner", args: [PLAYER] });
    assert.equal(formatRevert(revertOf(simulationFailure(abi, copied, "act"))!), `InvalidSigner(${PLAYER})`);
  });

  it("returns null for anything that is not a revert", () => {
    assert.equal(revertOf(new Error("fetch failed")), null);
    assert.equal(revertOf("nope"), null);
  });
});
