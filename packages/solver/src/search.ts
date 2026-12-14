/**
 * npm run search
 *
 * Searches the Night's constants against the design targets (targets.ts). The
 * structure of the rules never changes here, only values: the coin count, the
 * antes and stays, the six nerves and the call's fee, prizes and near band.
 *
 * How it works:
 *
 * 1. A room structure (coins, antes, stays, nerves) is solved once with a
 *    reference call. That gives what the rooms are worth to each strategy,
 *    the measures of targets 4 and 6, and every belief the optimal player can
 *    hold when calling, with how much each last-room spot is worth above
 *    walking away (calls.ts).
 * 2. Every call in a menu is priced against those beliefs, with every fee.
 * 3. A hill climb moves through room structures, one value at a time, from
 *    several seeds at once, keeping the best call for each. Structures are
 *    solved in parallel by worker threads (search-worker.ts).
 * 4. The best candidates are solved again with their own call, then solved
 *    exactly and ranked: most targets met, then the smallest shortfall, then
 *    the simplest numbers.
 *
 *   npm run search                  the full search
 *   npm run search -- --quick       two seeds, for a smoke test
 *   npm run search -- --top 20      verify the best 20 exactly (default 12)
 *   npm run search -- --workers 4   worker threads (default: every core but one)
 *   npm run search -- --steps 3     stop each climb after this many moves
 *   npm run search -- --expiry-none weigh the earlier expiry rule: a missing call scored nothing
 *   npm run search -- --seeds 2,6   climb from these seeds only (numbered from 1)
 */

import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import { NUMBER_COUNT, escrow, type NightRules } from "../../rules/src/index.ts";
import { CallBook, blindCallValue, callBeliefs, type CallConstants } from "./calls.ts";
import type { ExpiryRule } from "./game.ts";
import { constantsTable, targetsTable } from "./format.ts";
import { measure, perRoom } from "./measure.ts";
import { TableCache, solveRules, type Report } from "./report.ts";
import { BLIND_CALL, RULE_OF_THUMB, alwaysStay, bestVisibleOnly, optimal } from "./strategies.ts";
import { checkTargets, penalty, type TargetCheck, type TargetInputs } from "./targets.ts";

/** Everything but the call. */
export interface Structure {
  readonly coinCount: number;
  readonly ante: readonly number[];
  readonly stay: readonly number[];
  readonly nerveA: readonly number[];
  readonly nerveB: readonly number[];
}

/** A full rule set and its estimated target inputs, as a worker returns it. */
export interface Priced {
  readonly rules: NightRules;
  readonly inputs: TargetInputs;
}

/** A priced rule set with its targets checked. */
export interface Candidate extends Priced {
  readonly checks: TargetCheck[];
  readonly penalty: number;
  readonly met: number;
  readonly complexity: number;
}

/** What a room structure is worth, solved once with a reference call. */
export interface StructureFacts {
  readonly structure: Structure;
  /** Chips the rooms (without the call) are worth a night to each strategy. */
  readonly roomsOptimal: number;
  readonly roomsVisible: number;
  readonly roomsStay: number;
  readonly closeRooms: number;
  readonly offRuleRooms: number;
  readonly boltRooms: number;
  readonly book: CallBook;
}

/** The call room structures are first solved with. */
export const REFERENCE_CALL: CallConstants = { callFee: 4, callExact: 16, callNear: 2, callNearRange: 3 };

/** Antes and stays a room may have. */
const ANTES = [1, 2, 3, 4, 6, 8];
const STAYS = [1, 2, 3, 4, 6, 8];
const COIN_COUNTS = [2, 4, 8, 16];
const NERVE_STEP = 4;
const NERVE_MIN = 4;
/** Nerve 64 is never beaten: a ghost with it never bolts. */
const NERVE_MAX = 64;

/** The call menu. */
const EXACT_PRIZES = [4, 5, 6, 8, 10, 12, 15, 16, 20, 24, 25, 30, 32, 40, 48];
const NEAR_PRIZES = [0, 1, 2, 3, 4, 5, 6, 8];
const NEAR_RANGES = [1, 2, 3, 4];
export const MAX_FEE = 12;

export function rulesOf(structure: Structure, call: CallConstants): NightRules {
  return {
    ante: [...structure.ante],
    stay: [...structure.stay],
    nerve: structure.nerveA.map((A, room) => ({ A, B: structure.nerveB[room] })),
    coinCount: structure.coinCount,
    ...call,
  };
}

export function structureOf(rules: NightRules): Structure {
  return {
    coinCount: rules.coinCount,
    ante: [...rules.ante],
    stay: [...rules.stay],
    nerveA: rules.nerve.map((n) => n.A),
    nerveB: rules.nerve.map((n) => n.B),
  };
}

export function callOf(rules: NightRules): CallConstants {
  const { callFee, callExact, callNear, callNearRange } = rules;
  return { callFee, callExact, callNear, callNearRange };
}

function structureKey(s: Structure): string {
  return `${s.coinCount}|${s.ante}|${s.stay}|${s.nerveA}|${s.nerveB}`;
}

/**
 * How plain a rule set's numbers are; lower is simpler. Small stakes, small
 * prizes, nerves on multiples of 8 and nerves that rise by the same step each
 * room all count as simple.
 */
export function complexity(rules: NightRules): number {
  let score = escrow(rules) + rules.callExact + rules.callNear;
  const nerves = rules.nerve.flatMap((n) => [n.A, n.B]);
  score += 2 * nerves.filter((n) => n % 8 !== 0).length;
  for (const ghost of ["A", "B"] as const) {
    const steps = rules.nerve.slice(1).map((n, i) => n[ghost] - rules.nerve[i][ghost]);
    if (new Set(steps).size > 1) score += 2;
  }
  return score;
}

/** Solves a room structure with a reference call. */
export function study(cache: TableCache, structure: Structure, call: CallConstants = REFERENCE_CALL): StructureFacts {
  const solver = cache.solver(rulesOf(structure, call));
  const evaluation = solver.evaluate(optimal);
  const measures = measure(evaluation, RULE_OF_THUMB);
  const blind = blindCallValue(call, BLIND_CALL, NUMBER_COUNT);
  return {
    structure,
    roomsOptimal: measures.value - measures.callDelta,
    roomsVisible: solver.evaluate(bestVisibleOnly(solver)).value - blind,
    roomsStay: solver.evaluate(alwaysStay).value - blind,
    closeRooms: perRoom(measures, (room) => room.close),
    offRuleRooms: perRoom(measures, (room) => room.offRule),
    boltRooms: perRoom(measures, (room) => room.bolt),
    book: new CallBook(callBeliefs(evaluation, MAX_FEE)),
  };
}

/**
 * Every call in the menu, with every fee; the best `keep`, best first. Under
 * the "miss" expiry rule walking away never pays: it is a PASS and a missed call.
 */
export function priceCalls(facts: StructureFacts, expiry: ExpiryRule = "miss", keep = 5): Candidate[] {
  const candidates: Candidate[] = [];
  for (const callNearRange of NEAR_RANGES) {
    for (const callExact of EXACT_PRIZES) {
      for (const callNear of NEAR_PRIZES) {
        if (callNear >= callExact) continue;
        const prizes = facts.book.prizes(callExact, callNear, callNearRange);
        for (let callFee = 1; callFee <= MAX_FEE; callFee++) {
          // A sensible call: an exact call at least doubles the fee, a near one at most refunds it.
          if (callExact < 2 * callFee || callNear > callFee) continue;
          const call = { callFee, callExact, callNear, callNearRange };
          const { value, walkGain } = facts.book.atFee(prizes, callFee);
          const blind = blindCallValue(call, BLIND_CALL, NUMBER_COUNT);
          const acting = facts.roomsOptimal + value;
          candidates.push(
            checked({
              rules: rulesOf(facts.structure, call),
              inputs: {
                optimal: acting,
                walking: expiry === "miss" ? acting : acting + walkGain,
                visibleOnly: facts.roomsVisible + blind,
                alwaysStay: facts.roomsStay + blind,
                closeRooms: facts.closeRooms,
                offRuleRooms: facts.offRuleRooms,
                callExact: prizes.exact,
                callWithin4: prizes.close,
                boltRooms: facts.boltRooms,
              },
            }),
          );
        }
      }
    }
  }
  return candidates.sort(compare).slice(0, keep);
}

export function checked(priced: Priced): Candidate {
  const checks = checkTargets(priced.inputs);
  return {
    ...priced,
    checks,
    penalty: penalty(checks),
    met: checks.filter((c) => c.met).length,
    complexity: complexity(priced.rules),
  };
}

/** Fewer shortfalls first, then simpler numbers. */
function compare(a: { penalty: number; complexity: number }, b: { penalty: number; complexity: number }): number {
  if (Math.abs(a.penalty - b.penalty) > 1e-9) return a.penalty - b.penalty;
  return a.complexity - b.complexity;
}

/** The structures one step away: one value changed, or one ghost's nerves all shifted. */
export function neighbours(s: Structure): Structure[] {
  const out: Structure[] = [];
  const coin = COIN_COUNTS.indexOf(s.coinCount);
  for (const next of [coin - 1, coin + 1]) {
    if (next >= 0 && next < COIN_COUNTS.length) out.push({ ...s, coinCount: COIN_COUNTS[next] });
  }
  for (const [key, menu] of [
    ["ante", ANTES],
    ["stay", STAYS],
  ] as const) {
    for (let room = 0; room < s[key].length; room++) {
      const at = menu.indexOf(s[key][room]);
      for (const next of [at - 1, at + 1]) {
        if (next < 0 || next >= menu.length) continue;
        const values = [...s[key]];
        values[room] = menu[next];
        out.push({ ...s, [key]: values });
      }
    }
  }
  const valid = (n: number) => n >= NERVE_MIN && n <= NERVE_MAX;
  for (const ghost of ["nerveA", "nerveB"] as const) {
    for (const step of [-NERVE_STEP, NERVE_STEP]) {
      const shifted = s[ghost].map((n) => n + step);
      if (shifted.every(valid)) out.push({ ...s, [ghost]: shifted });
      for (let room = 0; room < s[ghost].length; room++) {
        const one = [...s[ghost]];
        one[room] += step;
        if (valid(one[room])) out.push({ ...s, [ghost]: one });
      }
    }
  }
  return out;
}

export const SEEDS: readonly Structure[] = [
  { coinCount: 4, ante: [1, 2, 4], stay: [2, 4, 8], nerveA: [20, 28, 36], nerveB: [44, 52, 60] },
  { coinCount: 2, ante: [1, 1, 1], stay: [1, 1, 1], nerveA: [16, 16, 16], nerveB: [40, 40, 40] },
  { coinCount: 4, ante: [1, 1, 2], stay: [1, 2, 4], nerveA: [16, 24, 32], nerveB: [48, 56, 64] },
  { coinCount: 2, ante: [1, 2, 3], stay: [2, 2, 2], nerveA: [24, 24, 24], nerveB: [32, 32, 32] },
  { coinCount: 4, ante: [1, 1, 1], stay: [2, 2, 2], nerveA: [16, 16, 16], nerveB: [64, 64, 64] },
  { coinCount: 8, ante: [1, 2, 4], stay: [1, 2, 4], nerveA: [16, 24, 32], nerveB: [40, 48, 56] },
  { coinCount: 2, ante: [1, 1, 2], stay: [2, 2, 4], nerveA: [8, 16, 24], nerveB: [40, 48, 56] },
  { coinCount: 4, ante: [2, 2, 2], stay: [1, 1, 1], nerveA: [32, 32, 32], nerveB: [48, 48, 48] },
  // A last room where PASS is rarely right, so walking away rarely pays.
  { coinCount: 4, ante: [1, 1, 4], stay: [1, 2, 1], nerveA: [16, 24, 24], nerveB: [40, 48, 48] },
  { coinCount: 2, ante: [1, 2, 6], stay: [2, 2, 2], nerveA: [16, 24, 32], nerveB: [48, 48, 48] },
  { coinCount: 8, ante: [1, 1, 8], stay: [1, 1, 2], nerveA: [24, 24, 24], nerveB: [56, 56, 56] },
];

/** Solves structures on worker threads, one at a time per worker. */
class Pool {
  private readonly idle: Worker[] = [];
  private readonly queue: (() => void)[] = [];
  private readonly workers: Worker[] = [];

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL("./search-worker.ts", import.meta.url));
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  run(structure: Structure, expiry: ExpiryRule, call?: CallConstants): Promise<Priced[]> {
    return new Promise((resolve, reject) => {
      const start = () => {
        const worker = this.idle.pop()!;
        const done = (message: { priced?: Priced[]; error?: string }) => {
          worker.off("message", done);
          this.idle.push(worker);
          this.queue.shift()?.();
          if (message.error !== undefined) reject(new Error(message.error));
          else resolve(message.priced!);
        };
        worker.on("message", done);
        worker.postMessage({ structure, expiry, call });
      };
      if (this.idle.length > 0) start();
      else this.queue.push(start);
    });
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((worker) => worker.terminate()));
  }
}

export interface SearchResult {
  readonly verified: readonly Report[];
  readonly structures: number;
  readonly seconds: number;
}

/** Runs the search and verifies the best `top` candidates exactly. */
export async function search(
  seeds: readonly Structure[],
  options: { top: number; workers: number; steps: number; expiry: ExpiryRule },
  log: (line: string) => void,
): Promise<SearchResult> {
  const { top, workers, steps, expiry } = options;
  const started = performance.now();
  const pool = new Pool(workers);
  const scored = new Map<string, Promise<Candidate[]>>();
  const shortlist: Candidate[] = [];

  const score = (structure: Structure): Promise<Candidate[]> => {
    const key = structureKey(structure);
    let known = scored.get(key);
    if (known === undefined) {
      known = pool.run(structure, expiry).then((priced) => {
        const candidates = priced.map(checked).sort(compare);
        shortlist.push(...candidates);
        return candidates;
      });
      scored.set(key, known);
    }
    return known;
  };

  try {
    await Promise.all(
      seeds.map(async (seed, i) => {
        let here = seed;
        let current = (await score(here))[0];
        for (let step = 0; ; step++) {
          log(`seed ${i + 1}/${seeds.length} step ${step}: ${describe(current)}`);
          if (step >= steps) break;
          const options = neighbours(here);
          const results = await Promise.all(options.map(score));
          let move: { structure: Structure; candidate: Candidate } | null = null;
          results.forEach((candidates, j) => {
            if (compare(candidates[0], move?.candidate ?? current) < 0) move = { structure: options[j], candidate: candidates[0] };
          });
          if (move === null) break;
          ({ structure: here, candidate: current } = move);
        }
      }),
    );

    // Solve the best distinct structures again with their own best call, which the reference call only approximated.
    shortlist.sort(compare);
    const seen = new Set<string>();
    const picks = shortlist.filter((candidate) => {
      const key = structureKey(structureOf(candidate.rules));
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const again = await Promise.all(picks.slice(0, 3 * top).map((c) => pool.run(structureOf(c.rules), expiry, callOf(c.rules))));
    const refined = again.flatMap((priced) => priced.map(checked)).sort(compare);
    log(`refined ${again.length} structures`);

    // Verify the best distinct candidates exactly.
    const cache = new TableCache();
    const verified: Report[] = [];
    const done = new Set<string>();
    for (const candidate of refined) {
      const key = JSON.stringify(candidate.rules);
      if (done.has(key)) continue;
      done.add(key);
      verified.push(solveRules(candidate.rules, cache, false, expiry));
      if (verified.length >= top) break;
    }
    verified.sort((a, b) => b.met - a.met || compare(rank(a), rank(b)));
    return { verified, structures: scored.size, seconds: (performance.now() - started) / 1000 };
  } finally {
    await pool.close();
  }
}

function rank(report: Report): { penalty: number; complexity: number } {
  return { penalty: report.penalty, complexity: complexity(report.rules) };
}

export function describe(c: { rules: NightRules; checks: readonly TargetCheck[]; met: number; penalty: number }): string {
  const r = c.rules;
  const nerves = r.nerve.map((n) => `${n.A}/${n.B}`).join(" ");
  return (
    `met ${c.met}/${c.checks.length} penalty ${c.penalty.toFixed(2)} | coins ${r.coinCount} ante ${r.ante} stay ${r.stay} ` +
    `nerves ${nerves} call fee ${r.callFee} exact ${r.callExact} near ${r.callNear}/${r.callNearRange} | ` +
    c.checks.map((x) => `${x.target.id}:${x.measured.toFixed(3)}`).join(" ")
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: number) => {
    const at = args.indexOf(name);
    return at >= 0 ? Number(args[at + 1]) : fallback;
  };
  const quick = args.includes("--quick");
  const top = option("--top", 12);
  const workers = option("--workers", Math.max(1, availableParallelism() - 1));
  const steps = option("--steps", Infinity);
  const expiry: ExpiryRule = args.includes("--expiry-none") ? "no call" : "miss";
  const seedsAt = args.indexOf("--seeds");
  const seeds = quick
    ? SEEDS.slice(0, 2)
    : seedsAt >= 0
      ? args[seedsAt + 1].split(",").map((n) => SEEDS[Number(n) - 1])
      : SEEDS;

  const result = await search(seeds, { top, workers, steps, expiry }, (line) => console.error(line));
  console.log(
    `# Search${expiry === "no call" ? " (earlier expiry rule: a missing call scored nothing)" : ""}\n\n` +
      `${result.structures} room structures solved, ${result.verified.length} candidates ` +
      `verified exactly, in ${result.seconds.toFixed(0)} s.\n`,
  );
  result.verified.forEach((report, i) => {
    console.log(
      `## Candidate ${i + 1}: ${report.met} of ${report.checks.length} targets met, ` +
        `penalty ${report.penalty.toFixed(2)}, complexity ${complexity(report.rules)}\n`,
    );
    console.log(constantsTable(report.rules));
    console.log(`\nESCROW = ${report.escrow}.\n`);
    console.log(targetsTable(report));
    console.log("");
  });
}

if (import.meta.main) await main();
