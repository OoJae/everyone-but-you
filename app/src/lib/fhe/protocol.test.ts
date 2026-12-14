import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hardhat, sepolia } from "@zama-fhe/sdk/chains";
import { getAddress } from "viem";
import { ACL_ADDRESS, handleChainId, handleType, KMS_VERIFIER_ADDRESS } from "./protocol.ts";

describe("protocol addresses", () => {
  it("match the SDK's Sepolia preset", () => {
    assert.equal(ACL_ADDRESS.sepolia, getAddress(sepolia.aclContractAddress));
    assert.equal(KMS_VERIFIER_ADDRESS.sepolia, getAddress(sepolia.kmsContractAddress));
  });

  it("match the SDK's Hardhat preset for local mode", () => {
    assert.equal(ACL_ADDRESS.local, getAddress(hardhat.aclContractAddress));
    assert.equal(KMS_VERIFIER_ADDRESS.local, getAddress(hardhat.kmsContractAddress));
  });
});

describe("handle layout", () => {
  // 21 bytes of hash, index 1, chain id 11155111 (0xaa36a7), type, version 0.
  const made = (type: string) => `0x${"ab".repeat(21)}01${"0000000000aa36a7"}${type}00`;

  it("reads the encrypted type from the 31st byte", () => {
    assert.equal(handleType(made("00")), "ebool");
    assert.equal(handleType(made("02")), "euint8");
    assert.equal(handleType(made("05")), "euint64");
    assert.equal(handleType(made("07")), "eaddress");
  });

  it("reads the chain id from bytes 22 to 29", () => {
    assert.equal(handleChainId(made("02")), 11155111n);
  });

  it("answers null for anything that is not a handle or a known type", () => {
    assert.equal(handleType("0x1234"), null);
    assert.equal(handleType(made("ff")), null);
    assert.equal(handleChainId("not a handle"), null);
  });
});
