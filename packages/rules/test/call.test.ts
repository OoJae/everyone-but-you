/**
 * The call table of docs/RULES.md: exact, near on either side, miss, and no
 * call at all.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NUMBER_COUNT, RULES, scoreCall, type NightRules } from "../src/index.ts";
import { ODD_RULES } from "./helpers.ts";

const RULE_SETS: readonly [string, NightRules][] = [
  ["the frozen rules", RULES],
  ["a rule set with distinct values", ODD_RULES],
];

describe("the call", () => {
  for (const [label, rules] of RULE_SETS) {
    describe(label, () => {
      const range = rules.callNearRange;

      it("an exact call pays CALL_EXACT less the fee", () => {
        for (const own of [0, 31, 63]) {
          assert.deepEqual(scoreCall(own, own, rules), {
            call: own,
            result: "exact",
            delta: rules.callExact - rules.callFee,
          });
        }
      });

      it(`a call off by 1 to ${range}, either side, pays CALL_NEAR less the fee`, () => {
        for (let miss = 1; miss <= range; miss++) {
          for (const call of [31 - miss, 31 + miss]) {
            assert.deepEqual(scoreCall(31, call, rules), {
              call,
              result: "near",
              delta: rules.callNear - rules.callFee,
            });
          }
        }
      });

      it(`a call off by more than ${range} costs the fee`, () => {
        for (const call of [31 - range - 1, 31 + range + 1, 0, 63]) {
          assert.deepEqual(scoreCall(31, call, rules), { call, result: "miss", delta: -rules.callFee });
        }
      });

      it("the near band is cut by the ends of the range, not wrapped", () => {
        assert.equal(scoreCall(0, range, rules).result, "near");
        assert.equal(scoreCall(0, NUMBER_COUNT - 1, rules).result, "miss");
        assert.equal(scoreCall(NUMBER_COUNT - 1, NUMBER_COUNT - 1 - range, rules).result, "near");
        assert.equal(scoreCall(NUMBER_COUNT - 1, 0, rules).result, "miss");
      });

      it("a missing call wins nothing and still costs the fee, exactly like a miss", () => {
        assert.deepEqual(scoreCall(17, null, rules), { call: null, result: "none", delta: -rules.callFee });
        for (let own = 0; own < NUMBER_COUNT; own++) {
          // No call sent can ever score worse than no call at all, so walking away never saves the fee.
          for (let call = 0; call < NUMBER_COUNT; call++) {
            assert.ok(scoreCall(own, call, rules).delta >= scoreCall(own, null, rules).delta);
          }
        }
      });

      it("every pair of number and call lands in exactly one row", () => {
        for (let own = 0; own < NUMBER_COUNT; own++) {
          for (let call = 0; call < NUMBER_COUNT; call++) {
            const miss = Math.abs(call - own);
            const expected = miss === 0 ? "exact" : miss <= range ? "near" : "miss";
            assert.equal(scoreCall(own, call, rules).result, expected);
          }
        }
      });
    });
  }

  it("with the frozen rules the three rows pay what docs/RULES.md says", () => {
    assert.equal(scoreCall(20, 20).delta, RULES.callExact - RULES.callFee);
    assert.equal(scoreCall(20, 20 + RULES.callNearRange).delta, RULES.callNear - RULES.callFee);
    assert.equal(scoreCall(20, 20 + RULES.callNearRange + 1).delta, -RULES.callFee);
  });
});
