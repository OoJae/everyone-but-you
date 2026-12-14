import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ContractFunctionRevertedError, HttpRequestError, TimeoutError } from "viem";
import { backoffDelay, isTransientError, withRetry } from "./retry.ts";

const noSleep = async () => {};

function named(name: string, message = name, extra: Record<string, unknown> = {}): Error {
  const error = new Error(message);
  error.name = name;
  Object.assign(error, extra);
  return error;
}

describe("isTransientError", () => {
  it("retries network failures from viem", () => {
    assert.equal(isTransientError(new HttpRequestError({ url: "https://rpc.example", status: 503 })), true);
    assert.equal(isTransientError(new TimeoutError({ body: {}, url: "https://rpc.example" })), true);
  });

  it("retries a browser fetch failure and an overloaded relayer", () => {
    assert.equal(isTransientError(new TypeError("Failed to fetch")), true);
    assert.equal(isTransientError(named("RelayerRequestFailedError", "relayer said 502", { statusCode: 502 })), true);
    assert.equal(isTransientError(named("RelayerRequestFailedError", "relayer said 429", { statusCode: 429 })), true);
    assert.equal(isTransientError(named("ZamaError", "busy", { retryable: true })), true);
  });

  it("finds a transient cause deep in the chain", () => {
    const outer = new Error("simulation failed", { cause: new Error("call failed", { cause: new TypeError("fetch failed") }) });
    assert.equal(isTransientError(outer), true);
  });

  it("never retries a refusal, even with a network error underneath", () => {
    const revert = new ContractFunctionRevertedError({ abi: [], functionName: "act", message: "nope" });
    assert.equal(isTransientError(revert), false);
    assert.equal(isTransientError(named("DecryptRefusedError", "not allowed", { cause: new TypeError("fetch failed") })), false);
    assert.equal(isTransientError(named("NotEntitledError")), false);
    assert.equal(isTransientError(named("InsufficientFundsError")), false);
    assert.equal(isTransientError(named("RelayerRequestFailedError", "bad request", { statusCode: 400 })), false);
  });

  it("does not retry things that are not errors", () => {
    assert.equal(isTransientError(undefined), false);
    assert.equal(isTransientError("timeout"), false);
  });
});

describe("backoffDelay", () => {
  it("doubles up to the cap", () => {
    assert.deepEqual([1, 2, 3, 4, 5].map((n) => backoffDelay(n, { baseDelayMs: 100, maxDelayMs: 500 })), [100, 200, 400, 500, 500]);
  });

  it("waits at least as long as the server asked, within reason", () => {
    assert.equal(backoffDelay(1, { baseDelayMs: 100 }, 3_000), 3_000);
    assert.equal(backoffDelay(1, { baseDelayMs: 100 }, 600_000), 30_000);
  });
});

describe("withRetry", () => {
  it("returns the first success", async () => {
    let calls = 0;
    const value = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw new TypeError("fetch failed");
        return "ok";
      },
      { sleep: noSleep },
    );
    assert.equal(value, "ok");
    assert.equal(calls, 3);
  });

  it("stops at once on a refusal", async () => {
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls += 1;
          throw named("DecryptRefusedError");
        },
        { sleep: noSleep },
      ),
      { name: "DecryptRefusedError" },
    );
    assert.equal(calls, 1);
  });

  it("gives up after the last attempt with the last error", async () => {
    const delays: number[] = [];
    await assert.rejects(
      withRetry(
        async (attempt) => {
          throw new TypeError(`fetch failed ${attempt}`);
        },
        { attempts: 3, baseDelayMs: 10, sleep: noSleep, onRetry: (_e, _a, delay) => delays.push(delay) },
      ),
      /fetch failed 3/,
    );
    assert.deepEqual(delays, [10, 20]);
  });

  it("honours a custom classifier", async () => {
    let calls = 0;
    await withRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw named("DecryptRefusedError");
      },
      { sleep: noSleep, isTransient: () => true },
    );
    assert.equal(calls, 2);
  });

  it("stops waiting when aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stopped"));
    let calls = 0;
    await assert.rejects(
      withRetry(
        async () => {
          calls += 1;
          throw new TypeError("fetch failed");
        },
        { signal: controller.signal },
      ),
      /fetch failed/,
    );
    assert.equal(calls, 1);
  });
});
