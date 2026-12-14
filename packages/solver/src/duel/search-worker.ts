/**
 * A worker thread of `npm run duel-search`: studies one structure at a time.
 */

import { parentPort } from "node:worker_threads";

import { study, type Structure, type StudyOptions } from "./study.ts";

parentPort!.on("message", (message: { structure: Structure; options: StudyOptions }) => {
  try {
    parentPort!.postMessage({ priced: study(message.structure, message.options) });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  }
});
