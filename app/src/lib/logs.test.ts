import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_SEPOLIA_RPC_URLS } from "./env.ts";
import { LOG_CHUNK, LOG_RANGE_LIMIT } from "./logs.ts";

describe("the default Sepolia endpoints", () => {
  it("try publicnode first and Tenderly, which rate-limits the log scans, last", () => {
    assert.deepEqual(DEFAULT_SEPOLIA_RPC_URLS, [
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://sepolia.drpc.org",
      "https://1rpc.io/sepolia",
      "https://sepolia.gateway.tenderly.co",
    ]);
  });

  it("scan logs in chunks the first endpoint accepts", () => {
    assert.ok(LOG_CHUNK <= LOG_RANGE_LIMIT, `a chunk of ${LOG_CHUNK} blocks is wider than the ${LOG_RANGE_LIMIT} publicnode answers`);
  });
});
