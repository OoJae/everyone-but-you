/**
 * npm run duel-search
 *
 * Searches Duel constants near v1 for a set that meets every target: a grid
 * over antes and stays (small integers), each solved once on a worker thread,
 * then every glance cost and line that fits the escrow cap. Prints the best
 * sets as markdown, ranked by targets met, then by the weighted shortfall
 * (earlier targets weigh more), then by escrow.
 *
 *   --antes 1,1,1;1,2,2   antes to try (default: a set of small ones)
 *   --max-stay 8          stays from 1 to this
 *   --max-escrow 24       the cap on ESCROW
 *   --costs 1,2,3         glance costs (default 1 to 8)
 *   --lines 32            glance lines (default 32)
 *   --call-ante 1         the call ante
 *   --workers N           worker threads (default: cores - 1)
 *   --top N               rows to print (default 25)
 *   --iterations N        CFR+ iterations per structure at most (default 12000)
 */

import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import type { Priced, Structure, StudyOptions } from "./study.ts";

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const numbers = (text: string) => text.split(",").map(Number);

const antes = option("antes", "1,1,1;1,1,2;1,2,2;1,2,3;1,2,4;2,2,2;1,1,3")
  .split(";")
  .map(numbers);
const maxStay = Number(option("max-stay", "8"));
const maxEscrow = Number(option("max-escrow", "24"));
const callAnte = Number(option("call-ante", "1"));
const costs = numbers(option("costs", "1,2,3,4,5,6,7,8"));
const lines = numbers(option("lines", "32"));
const workerCount = Number(option("workers", String(Math.max(1, availableParallelism() - 1))));
const top = Number(option("top", "25"));
const maxIterations = Number(option("iterations", "12000"));

const structures: Structure[] = [];
for (const ante of antes) {
  for (let s0 = 1; s0 <= maxStay; s0++) {
    for (let s1 = 1; s1 <= maxStay; s1++) {
      for (let s2 = 1; s2 <= maxStay; s2++) {
        const used = ante.reduce((t, x) => t + x, 0) + s0 + s1 + s2 + callAnte + Math.min(...costs);
        if (used <= maxEscrow) structures.push({ ante, stay: [s0, s1, s2], callAnte });
      }
    }
  }
}
const studyOptions: StudyOptions = { maxEscrow, lines, costs, maxIterations };

const started = performance.now();
const results: Priced[] = [];
let next = 0;
let done = 0;

await new Promise<void>((resolve, reject) => {
  const workers = Array.from({ length: Math.min(workerCount, structures.length) }, () => {
    const worker = new Worker(new URL("./search-worker.ts", import.meta.url));
    const feed = () => {
      if (next >= structures.length) {
        void worker.terminate();
        return;
      }
      worker.postMessage({ structure: structures[next++], options: studyOptions });
    };
    worker.on("message", (message: { priced?: Priced[]; error?: string }) => {
      if (message.error) {
        reject(new Error(message.error));
        return;
      }
      results.push(...message.priced!);
      done++;
      if (done % 50 === 0 || done === structures.length) {
        const seconds = (performance.now() - started) / 1000;
        console.error(`${done} of ${structures.length} structures, ${seconds.toFixed(0)} s`);
      }
      feed();
      if (done === structures.length) resolve();
    });
    worker.on("error", reject);
    return { feed };
  });
  for (const w of workers) w.feed();
});

const distance = (p: Priced) =>
  [...p.rules.ante.map((x, i) => Math.abs(x - [1, 2, 4][i])), ...p.rules.stay.map((x, i) => Math.abs(x - [1, 2, 4][i]))].reduce(
    (t, x) => t + x,
    0,
  );
results.sort((x, y) => y.met - x.met || x.penalty - y.penalty || x.escrow - y.escrow || distance(x) - distance(y));

const f = (x: number) => x.toFixed(2);
const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
console.log(
  `${structures.length} structures, ${results.length} rule sets, ${((performance.now() - started) / 1000).toFixed(0)} s.\n`,
);
console.log(
  "| Antes | Stays | Glance | Escrow | Exploitability | T1 | T2a | T2b | T3 | T4 | T5a | T5b | Met |\n" +
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
);
for (const p of results.slice(0, top)) {
  const x = p.inputs;
  console.log(
    `| ${p.rules.ante.join(", ")} | ${p.rules.stay.join(", ")} | ${p.rules.glanceCost} at ${p.rules.glanceLine} | ${p.escrow} | ` +
      `${p.exploitability.toFixed(3)} | ${f(x.bestBlind)} | ${f(x.alwaysStay)} | ${f(x.alwaysPass)} | ` +
      `${f(Math.min(...x.spreads))} | ${pct(x.close)} | ${pct(x.glanceRate)} | ` +
      `${f(Math.min(x.glanceOverAlways, x.glanceOverNever))} | ${p.met} |`,
  );
}
