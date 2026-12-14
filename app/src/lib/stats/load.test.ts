import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Hex } from "viem";
import type { NightFacts } from "../night/onchain.ts";
import { encodeWords } from "../night/opened.ts";
import { EXACT, factsFor, WORKED, wordsFor } from "./fixtures.ts";
import { forEachLimit, loadNights, type LoadPhase, type StatsSources } from "./load.ts";
import type { NightRecord } from "./records.ts";

const WORKED_WORDS = encodeWords(wordsFor(WORKED.hidden, WORKED.moves, 10, true));
const EXACT_WORDS = encodeWords(wordsFor(EXACT.hidden, EXACT.moves, 18, true));
const TX = (id: bigint): Hex => `0x${id.toString(16).padStart(64, "f")}`;

interface Fake {
  readonly facts: ReadonlyMap<bigint, NightFacts | Error>;
  readonly proofs?: ReadonlyMap<bigint, Hex> | Error;
  readonly fromProof?: ReadonlyMap<bigint, Hex | Error>;
  readonly fromKeyNetwork?: ReadonlyMap<bigint, Hex | Error>;
}

/** Sources over fixed answers, recording every call. */
function fake(answers: Fake) {
  const calls: string[] = [];
  const answer = <T,>(value: T | Error | undefined, what: string): Promise<T> =>
    value === undefined ? Promise.reject(new Error(`no answer for ${what}`)) : value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  const sources: StatsSources = {
    nightCount: () => Promise.resolve(BigInt(answers.facts.size)),
    nightFacts: (id) => {
      calls.push(`facts ${id}`);
      return answer(answers.facts.get(id), `facts ${id}`);
    },
    provenTxs: (ids) => {
      calls.push(`proofs ${ids.join(",")}`);
      return answer(answers.proofs ?? new Map(), "proofs");
    },
    provenCleartexts: (tx, id) => {
      calls.push(`proof ${id}`);
      assert.equal(tx, TX(id));
      return answer(answers.fromProof?.get(id), `proof ${id}`);
    },
    publicCleartexts: (id) => {
      calls.push(`key network ${id}`);
      return answer(answers.fromKeyNetwork?.get(id), `key network ${id}`);
    },
  };
  return { sources, calls };
}

async function run(sources: StatsSources, ids: readonly bigint[], signal?: AbortSignal) {
  const records = new Map<bigint, NightRecord>();
  const history: NightRecord[] = [];
  const phases: LoadPhase[] = [];
  await loadNights(sources, ids, {
    onRecord: (record) => {
      records.set(record.id, record);
      history.push(record);
    },
    onPhase: (phase) => phases.push(phase),
    concurrency: 2,
    signal,
  });
  return { records, history, phases };
}

const finished = (id: bigint, proven = false) => factsFor(id, { proven, owed: proven ? 10 : 0, funded: proven });

describe("loadNights", () => {
  it("works with no nights and asks for nothing", async () => {
    const { sources, calls } = fake({ facts: new Map() });
    const { records, phases } = await run(sources, []);
    assert.equal(records.size, 0);
    assert.deepEqual(phases, ["facts", "proofs", "values", "done"]);
    assert.deepEqual(calls, []);
  });

  it("opens proven nights from their proof and the others from the key network", async () => {
    const { sources, calls } = fake({
      facts: new Map<bigint, NightFacts>([
        [1n, finished(1n, true)],
        [2n, finished(2n)],
        [3n, factsFor(3n, { finished: false, acted: 1, dealt: 2 })],
      ]),
      proofs: new Map([[1n, TX(1n)]]),
      fromProof: new Map([[1n, WORKED_WORDS]]),
      fromKeyNetwork: new Map([[2n, EXACT_WORDS]]),
    });
    const { records, history } = await run(sources, [1n, 2n, 3n]);

    const one = records.get(1n);
    assert.equal(one?.kind, "open");
    assert.ok(one?.kind === "open");
    assert.equal(one.source, "proof");
    assert.equal(one.proofTx, TX(1n));
    assert.equal(one.fallbackReason, null);
    assert.equal(one.words.length, 21);
    assert.equal(one.words[0], 60n);

    const two = records.get(2n);
    assert.ok(two?.kind === "open");
    assert.equal(two.source, "keyNetwork");
    assert.equal(two.proofTx, null);

    assert.equal(records.get(3n)?.kind, "live");
    assert.deepEqual(
      history.filter((record) => record.id === 1n).map((record) => record.kind),
      ["opening", "open"],
      "a finished night shows as opening between its facts and its values",
    );
    assert.ok(calls.includes("proofs 1"), "the proof search is asked only about proven nights");
    assert.ok(!calls.includes("key network 1"), "a night read from its proof is not decrypted again");
    assert.ok(!calls.includes("key network 3"), "a night in progress has nothing open");
  });

  it("marks a night unavailable when its facts cannot be read, and keeps going", async () => {
    const { sources } = fake({
      facts: new Map<bigint, NightFacts | Error>([
        [1n, new Error("HTTP request failed.\n\nURL: https://rpc.example\nDetails: 503")],
        [2n, finished(2n)],
      ]),
      fromKeyNetwork: new Map([[2n, EXACT_WORDS]]),
    });
    const { records } = await run(sources, [1n, 2n]);
    const one = records.get(1n);
    assert.ok(one?.kind === "unavailable");
    assert.equal(one.facts, null);
    assert.equal(one.reason, "Its public facts could not be read: HTTP request failed.");
    assert.equal(records.get(2n)?.kind, "open");
  });

  it("marks a night unavailable when the key network fails for it", async () => {
    const { sources } = fake({
      facts: new Map<bigint, NightFacts>([
        [1n, finished(1n)],
        [2n, finished(2n)],
      ]),
      fromKeyNetwork: new Map<bigint, Hex | Error>([
        [1n, new Error("relayer said 429")],
        [2n, EXACT_WORDS],
      ]),
    });
    const { records } = await run(sources, [1n, 2n]);
    const one = records.get(1n);
    assert.ok(one?.kind === "unavailable");
    assert.equal(one.facts?.id, 1n);
    assert.match(one.reason, /opened values could not be fetched: relayer said 429/);
    assert.equal(records.get(2n)?.kind, "open");
  });

  it("falls back to the key network when a proof is not found, unreadable, or malformed", async () => {
    const { sources } = fake({
      facts: new Map<bigint, NightFacts>([
        [1n, finished(1n, true)],
        [2n, finished(2n, true)],
        [3n, finished(3n, true)],
      ]),
      proofs: new Map([
        [2n, TX(2n)],
        [3n, TX(3n)],
      ]),
      fromProof: new Map<bigint, Hex | Error>([
        [2n, new Error("The proof was sent through another contract.")],
        [3n, "0x1234"],
      ]),
      fromKeyNetwork: new Map([
        [1n, WORKED_WORDS],
        [2n, WORKED_WORDS],
        [3n, WORKED_WORDS],
      ]),
    });
    const { records } = await run(sources, [1n, 2n, 3n]);
    const reasons = [1n, 2n, 3n].map((id) => {
      const record = records.get(id);
      assert.ok(record?.kind === "open", `night ${id} opens`);
      assert.equal(record.source, "keyNetwork");
      return record.fallbackReason;
    });
    assert.equal(reasons[0], "Its proof transaction was not found in the blocks searched.");
    assert.equal(reasons[1], "Its proof transaction could not be read: The proof was sent through another contract.");
    assert.match(reasons[2] ?? "", /^Its proof transaction could not be read: Expected 21 opened values/);
  });

  it("falls back for every proven night when the event search fails", async () => {
    const { sources } = fake({
      facts: new Map<bigint, NightFacts>([[1n, finished(1n, true)]]),
      proofs: new Error("eth_getLogs range too large"),
      fromKeyNetwork: new Map([[1n, WORKED_WORDS]]),
    });
    const { records } = await run(sources, [1n]);
    const one = records.get(1n);
    assert.ok(one?.kind === "open");
    assert.equal(one.fallbackReason, "The search for proof transactions failed: eth_getLogs range too large");
  });

  it("does not search for proofs when no night is proven", async () => {
    const { sources, calls } = fake({
      facts: new Map<bigint, NightFacts>([[1n, finished(1n)]]),
      fromKeyNetwork: new Map([[1n, WORKED_WORDS]]),
    });
    await run(sources, [1n]);
    assert.ok(!calls.some((call) => call.startsWith("proofs")));
  });

  it("stops scheduling once aborted", async () => {
    const controller = new AbortController();
    const facts = new Map<bigint, NightFacts>([1n, 2n, 3n, 4n, 5n].map((id) => [id, finished(id)]));
    const { sources, calls } = fake({ facts, fromKeyNetwork: new Map([[1n, WORKED_WORDS]]) });
    const aborting: StatsSources = {
      ...sources,
      nightFacts: (id) => {
        controller.abort();
        return sources.nightFacts(id);
      },
    };
    const { phases } = await run(aborting, [1n, 2n, 3n, 4n, 5n], controller.signal);
    assert.deepEqual(phases, ["facts"]);
    // The first read aborts; the second worker sees that before starting one of its own.
    assert.equal(calls.filter((call) => call.startsWith("facts")).length, 1);
  });
});

describe("forEachLimit", () => {
  it("never runs more than the limit at once, and runs everything", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await forEachLimit([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, item % 3));
      running -= 1;
      done.push(item);
    });
    assert.equal(peak, 3);
    assert.deepEqual([...done].sort(), [1, 2, 3, 4, 5, 6, 7]);
  });

  it("does nothing with no items", async () => {
    let called = false;
    await forEachLimit([], 4, async () => {
      called = true;
    });
    assert.equal(called, false);
  });
});
