/**
 * A worker thread of `npm run search`: solves one room structure at a time and
 * returns its best priced calls. Each worker keeps its own table cache.
 */

import { parentPort } from "node:worker_threads";

import type { CallConstants } from "./calls.ts";
import type { ExpiryRule } from "./game.ts";
import { TableCache } from "./report.ts";
import { priceCalls, study, type Priced, type Structure } from "./search.ts";

const cache = new TableCache(60);

parentPort!.on("message", (message: { structure: Structure; expiry: ExpiryRule; call?: CallConstants }) => {
  try {
    const facts = study(cache, message.structure, message.call);
    const priced: Priced[] = priceCalls(facts, message.expiry).map(({ rules, inputs }) => ({ rules, inputs }));
    parentPort!.postMessage({ priced });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  }
});
