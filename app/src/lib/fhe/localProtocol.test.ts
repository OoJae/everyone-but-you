import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Hex } from "viem";
import { parseMockCleartext, parseUserDecryptResponse } from "./localProtocol.ts";

/** A local handle: 21 bytes of hash, index, chain id 31337, type, version. */
const handle = (type: string): Hex => `0x${"e9".repeat(21)}ff${"0000000000007a69"}${type}00`;

describe("mock cleartexts", () => {
  it("reads a computed value, which the node stores in decimal", () => {
    // Seen on a node: a drawn euint8 of 30 came back as "30" from user decryption and as the word
    // 0x…1e from public decryption. Read as hex it became 48.
    assert.equal(parseMockCleartext("30"), 30n);
  });

  it("reads an input value, which the node stores as 0x hex", () => {
    assert.equal(parseMockCleartext("0x1e"), 30n);
  });

  it("refuses anything else", () => {
    assert.throws(() => parseMockCleartext("1e"));
    assert.throws(() => parseMockCleartext(""));
  });

  it("types each value by its handle and refuses an unknown handle", () => {
    const [n, b] = [handle("02"), handle("00")];
    assert.deepEqual(parseUserDecryptResponse([n, b], { payload: { decrypted_values: ["30", "1"] } }), { [n]: 30n, [b]: true });
    assert.throws(() => parseUserDecryptResponse([n], { payload: { decrypted_values: ["0x"] } }), /no cleartext/);
  });
});
