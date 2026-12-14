// Differential test: the independent simulator (spec-night.ts, from docs/RULES.md
// alone) against the rules engine (packages/rules), used as a black box.
//
//   node packages/solver/check/diff.ts [--nights 300000] [--seed 1] [--no-exhaustive] [--expiry no-call|miss]
//
// --expiry says how the simulator scores the call of an expired night: "miss"
// (the default) is RULES.md "Expiry" (a missing call scores as a miss), the rule
// the engine and the contract implement; "no-call" is the earlier rule that
// scored a missing call as nothing, kept so the mutant check can tell the two
// apart.
//
// For every night it compares owed, net, the call and every per-room field
// (dealt, bolts, holders, best, choice, expired, result, delta, carry in and
// out) between the simulator, settleNight and replayNight. On a subsample it
// also compares observe() and belief() with the simulator's own Bayesian
// posterior. Then it checks every room exhaustively (every number, both ghost
// numbers, every coin pair, both choices, three carries) against the engine's
// resolveRoom and against the encrypted formulas written in
// docs/ARCHITECTURE.md ("One room in encrypted operations").
//
// Exit code 0 when nothing differs, 1 otherwise.

import * as spec from "./spec-night.ts";
import * as engine from "../../rules/src/index.ts";

interface Args {
  nights: number;
  seed: number;
  exhaustive: boolean;
  expiry: spec.ExpiryRule;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { nights: 300_000, seed: 1, exhaustive: true, expiry: "miss" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--nights") args.nights = Number(argv[++i]);
    else if (a === "--seed") args.seed = Number(argv[++i]);
    else if (a === "--no-exhaustive") args.exhaustive = false;
    else if (a === "--expiry") {
      const v = argv[++i];
      if (v === "no-call") args.expiry = "no call";
      else if (v === "miss") args.expiry = "miss";
      else throw new Error("--expiry must be no-call or miss");
    } else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isInteger(args.nights) || args.nights <= 0) throw new Error("--nights must be a positive integer");
  return args;
}

/** True when `run` throws a RangeError, the engine's refusal of a malformed night. */
function refuses(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
}

// ---------------------------------------------------------------------------
// Mismatch bookkeeping

class Ledger {
  readonly counts = new Map<string, number>();
  readonly examples = new Map<string, string[]>();
  checks = 0;

  same(field: string, ours: unknown, theirs: unknown, context: () => string): void {
    this.checks++;
    if (Object.is(ours, theirs)) return;
    this.counts.set(field, (this.counts.get(field) ?? 0) + 1);
    const list = this.examples.get(field) ?? [];
    if (list.length < 3) list.push(`ours=${String(ours)} engine=${String(theirs)} :: ${context()}`);
    this.examples.set(field, list);
  }

  near(field: string, ours: number, theirs: number, tolerance: number, context: () => string): void {
    this.checks++;
    if (Math.abs(ours - theirs) <= tolerance) return;
    this.counts.set(field, (this.counts.get(field) ?? 0) + 1);
    const list = this.examples.get(field) ?? [];
    if (list.length < 3) list.push(`ours=${ours} engine=${theirs} :: ${context()}`);
    this.examples.set(field, list);
  }

  get mismatches(): number {
    let total = 0;
    for (const v of this.counts.values()) total += v;
    return total;
  }

  print(title: string): void {
    console.log(`${title}: ${this.checks.toLocaleString("en-US")} comparisons, ${this.mismatches} mismatches`);
    for (const [field, count] of [...this.counts].sort()) {
      console.log(`  ${field}: ${count}`);
      for (const e of this.examples.get(field) ?? []) console.log(`    e.g. ${e}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Night generators

/** Raw values where something changes: both sides of every nerve, the ends of the range. */
const EDGES = [0, 1, 2, 22, 23, 24, 25, 30, 31, 32, 33, 38, 39, 40, 41, 54, 55, 56, 57, 61, 62, 63];

interface Case {
  hidden: spec.Hidden;
  moves: spec.Moves;
  kind: string;
}

function pick<T>(rng: () => number, xs: readonly T[]): T {
  return xs[rng() % xs.length];
}

/** Half the nights are fully uniform; the other half crowd the boundaries, ties and near calls. */
function makeCase(rng: () => number, i: number): Case {
  const edge = (i & 1) === 1;
  const number = (): number => (edge ? pick(rng, EDGES) : spec.draw(rng, spec.NUMBERS));
  const n = number();
  const deals: spec.Deal[] = [];
  for (let k = 0; k < spec.ROOMS; k++) {
    let gA = number();
    let gB = number();
    if (edge) {
      // Ties with the player and between the ghosts.
      const r = rng() % 8;
      if (r === 0) gA = n;
      else if (r === 1) gB = n;
      else if (r === 2) gA = gB;
    }
    deals.push({ gA, gB, cA: spec.draw(rng, spec.COIN_COUNT), cB: spec.draw(rng, spec.COIN_COUNT) });
  }
  // Acts received: 0 to 3, each equally likely, so a quarter of nights expire at each room.
  const acted = rng() % 4;
  const stays: boolean[] = [];
  const calls: number[] = [];
  for (let k = 0; k < acted; k++) {
    stays.push((rng() & 1) === 1);
    if (edge) {
      const offset = pick(rng, [0, 0, 1, -1, 3, -3, 4, -4, 5, -5, 6, 40]);
      calls.push(Math.min(spec.NUMBERS - 1, Math.max(0, n + offset)));
    } else {
      calls.push(spec.draw(rng, spec.NUMBERS));
    }
  }
  return { hidden: { n, deals }, moves: { stays, calls }, kind: edge ? "edge" : "uniform" };
}

function toEngineDeal(d: spec.Deal): engine.Deal {
  return { ghostA: d.gA, ghostB: d.gB, coinA: d.cA, coinB: d.cB };
}

function toEngineMoves(m: spec.Moves): engine.Move[] {
  return m.stays.map((stay, k) => ({ choice: stay ? "stay" : "pass", call: m.calls[k] }));
}

function describe(c: Case): string {
  const deals = c.hidden.deals.map((d) => `[${d.gA},${d.gB},c${d.cA}${d.cB}]`).join("");
  const moves = c.moves.stays.map((s, k) => `${s ? "S" : "P"}${c.moves.calls[k]}`).join(" ");
  return `${c.kind} N=${c.hidden.n} deals=${deals} moves=${moves || "(none)"}`;
}

// ---------------------------------------------------------------------------
// One night, every field

function compareNight(ledger: Ledger, c: Case, ours: spec.Settled, theirs: engine.NightReplay, label: string): void {
  const ctx = (): string => describe(c);
  ledger.same(`${label}.owed`, ours.owed, theirs.owed, ctx);
  ledger.same(`${label}.net`, ours.owed - spec.ESCROW, theirs.net, ctx);
  ledger.same(`${label}.expired`, ours.acted < spec.ROOMS, theirs.expired, ctx);
  ledger.same(`${label}.call.delta`, ours.callDelta, theirs.call.delta, ctx);
  ledger.same(`${label}.call.sent`, ours.callScored, theirs.call.call !== null, ctx);
  ledger.same(`${label}.rooms.length`, ours.rooms.length, theirs.rooms.length, ctx);
  for (let k = 0; k < spec.ROOMS; k++) {
    const a = ours.rooms[k];
    const b = theirs.rooms[k];
    const f = (name: string): string => `${label}.room${k}.${name}`;
    ledger.same(f("room"), k, b.room, ctx);
    ledger.same(f("dealt"), a.dealt, b.dealt, ctx);
    ledger.same(f("expired"), !a.acted, b.expired, ctx);
    ledger.same(f("choice"), a.stay ? "stay" : "pass", b.choice, ctx);
    ledger.same(f("result"), a.result, b.result, ctx);
    ledger.same(f("delta"), a.delta, b.delta, ctx);
    ledger.same(f("carryIn"), a.carryBefore, b.carryIn, ctx);
    ledger.same(f("carryOut"), a.carryAfter, b.carry, ctx);
    ledger.same(f("boltA"), a.boltA, b.boltA, ctx);
    ledger.same(f("boltB"), a.boltB, b.boltB, ctx);
    ledger.same(f("holders"), a.h, b.holders, ctx);
    ledger.same(f("best"), a.best < 0 ? null : a.best, b.best, ctx);
  }
}

/** The simulator's posterior after the rooms the player has seen, built from its own likelihoods. */
function ourBelief(c: Case): { belief: Float64Array; views: spec.RoomView[] } {
  const belief = spec.uniformBelief();
  const views: spec.RoomView[] = [];
  const acted = c.moves.stays.length;
  const dealt = Math.min(acted + 1, spec.ROOMS);
  for (let k = 0; k < dealt; k++) {
    const d = c.hidden.deals[k];
    const { boltA, boltB } = spec.boltsOf(k, c.hidden.n, d);
    const view: spec.RoomView = { gA: d.gA, gB: d.gB, boltA, boltB };
    views.push(view);
    const like = spec.boltLikelihood(k, view);
    spec.update(belief, (n) => like[n]);
    if (k < acted && c.moves.stays[k]) {
      const seen = spec.stayResult(view, c.hidden.n);
      spec.update(belief, (n) => (spec.stayResult(view, n) === seen ? 1 : 0));
    }
  }
  return { belief, views };
}

function compareBelief(ledger: Ledger, c: Case): void {
  const ctx = (): string => describe(c);
  const hidden: engine.HiddenNight = {
    number: c.hidden.n,
    deals: c.hidden.deals.slice(0, Math.min(c.moves.stays.length + 1, spec.ROOMS)).map(toEngineDeal),
  };
  const moves = toEngineMoves(c.moves);
  const observed = engine.observe(hidden, moves);
  const { belief, views } = ourBelief(c);
  ledger.same("observe.length", views.length, observed.length, ctx);
  for (let k = 0; k < Math.min(views.length, observed.length); k++) {
    const v = views[k];
    const o = observed[k];
    ledger.same(`observe.room${k}.ghostA`, v.gA, o.ghostA, ctx);
    ledger.same(`observe.room${k}.ghostB`, v.gB, o.ghostB, ctx);
    ledger.same(`observe.room${k}.boltA`, v.boltA, o.boltA, ctx);
    ledger.same(`observe.room${k}.boltB`, v.boltB, o.boltB, ctx);
    const acted = k < c.moves.stays.length;
    ledger.same(`observe.room${k}.choice`, acted ? (c.moves.stays[k] ? "stay" : "pass") : undefined, o.choice, ctx);
    const result = acted ? (c.moves.stays[k] ? spec.stayResult(v, c.hidden.n) : "passed") : undefined;
    ledger.same(`observe.room${k}.result`, result, o.result, ctx);
  }
  const theirs = engine.normalize(engine.belief(observed));
  for (let n = 0; n < spec.NUMBERS; n++) ledger.near("belief", belief[n], theirs[n], 1e-12, ctx);
  ledger.same("belief.true number possible", true, theirs[c.hidden.n] > 0, ctx);
}

// ---------------------------------------------------------------------------
// docs/ARCHITECTURE.md "One room in encrypted operations", transcribed literally

function encryptedRoom(
  k: number,
  n: number,
  d: spec.Deal,
  stay: boolean,
  carry: number,
  owed: number,
): { owed: number; carry: number; result: number } {
  const ANTE = spec.ANTE[k];
  const STAY = spec.STAY[k];
  const boltA = Math.max(n, d.gB) >= spec.NERVE_A[k] && d.cA !== 0;
  const boltB = Math.max(n, d.gA) >= spec.NERVE_B[k] && d.cB !== 0;
  const holdA = !boltA;
  const holdB = !boltB;
  const lost = (holdA && d.gA > n) || (holdB && d.gB > n);
  const won = (boltA || n > d.gA) && (boltB || n > d.gB);
  const tied = !won && !lost;
  const gain = carry + 2 * ANTE + (holdA ? STAY : 0) + (holdB ? STAY : 0);
  owed += stay && won ? gain : 0;
  owed -= stay ? (lost ? ANTE + STAY : 0) : ANTE;
  const carryOut = stay ? (tied ? carry : 0) : boltA && boltB ? carry + 3 * ANTE : 0;
  const result = stay ? (won ? 3 : tied ? 2 : 1) : 0;
  return { owed, carry: carryOut, result };
}

const RESULT_CODE: Record<spec.Result, number> = { passed: 0, lost: 1, tied: 2, won: 3 };

/** Every room, number, ghost pair, coin pair, choice and three carries. */
function exhaustiveRooms(ledger: Ledger, formulas: Ledger): void {
  const carries = [0, 3, 6];
  for (let k = 0; k < spec.ROOMS; k++) {
    for (let n = 0; n < spec.NUMBERS; n++) {
      for (let gA = 0; gA < spec.NUMBERS; gA++) {
        for (let gB = 0; gB < spec.NUMBERS; gB++) {
          for (let cA = 0; cA < spec.COIN_COUNT; cA++) {
            for (let cB = 0; cB < spec.COIN_COUNT; cB++) {
              const d: spec.Deal = { gA, gB, cA, cB };
              const ed = toEngineDeal(d);
              const { boltA, boltB } = spec.boltsOf(k, n, d);
              const { h, best } = spec.holders(d, boltA, boltB);
              for (const stay of [false, true]) {
                for (const carry of carries) {
                  const ours = spec.resolveRoom(k, n, boltA, boltB, h, best, stay, carry);
                  const theirs = engine.resolveRoom(k, n, ed, stay ? "stay" : "pass", carry);
                  if (
                    ours.result !== theirs.result ||
                    ours.delta !== theirs.delta ||
                    ours.carry !== theirs.carry ||
                    boltA !== theirs.boltA ||
                    boltB !== theirs.boltB ||
                    h !== theirs.holders ||
                    (best < 0 ? null : best) !== theirs.best
                  ) {
                    ledger.same("resolveRoom", JSON.stringify({ ...ours, boltA, boltB, h, best }), JSON.stringify(theirs), () =>
                      `room ${k} N=${n} gA=${gA} gB=${gB} cA=${cA} cB=${cB} ${stay ? "stay" : "pass"} carry=${carry}`,
                    );
                  } else {
                    ledger.checks++;
                  }
                  const f = encryptedRoom(k, n, d, stay, carry, 100);
                  const fine =
                    f.owed - 100 === ours.delta && f.carry === ours.carry && f.result === RESULT_CODE[ours.result];
                  if (!fine) {
                    formulas.same("architecture formulas", JSON.stringify(ours), JSON.stringify(f), () =>
                      `room ${k} N=${n} gA=${gA} gB=${gB} cA=${cA} cB=${cB} ${stay ? "stay" : "pass"} carry=${carry}`,
                    );
                  } else {
                    formulas.checks++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Constants and range checks

function compareConstants(ledger: Ledger): void {
  const ctx = (): string => "constants";
  ledger.same("ESCROW", spec.ESCROW, engine.ESCROW, ctx);
  ledger.same("MAX_OWED", spec.MAX_OWED, engine.MAX_OWED, ctx);
  ledger.same("COIN_COUNT", spec.COIN_COUNT, engine.COIN_COUNT, ctx);
  ledger.same("NUMBER_COUNT", spec.NUMBERS, engine.NUMBER_COUNT, ctx);
  ledger.same("ROOM_COUNT", spec.ROOMS, engine.ROOM_COUNT, ctx);
  for (let k = 0; k < spec.ROOMS; k++) {
    ledger.same(`ANTE[${k}]`, spec.ANTE[k], engine.ANTE[k], ctx);
    ledger.same(`STAY[${k}]`, spec.STAY[k], engine.STAY[k], ctx);
    ledger.same(`NERVE[${k}].A`, spec.NERVE_A[k], engine.NERVE[k].A, ctx);
    ledger.same(`NERVE[${k}].B`, spec.NERVE_B[k], engine.NERVE[k].B, ctx);
  }
  ledger.same("CALL_FEE", spec.CALL_FEE, engine.CALL_FEE, ctx);
  ledger.same("CALL_EXACT", spec.CALL_EXACT, engine.CALL_EXACT, ctx);
  ledger.same("CALL_NEAR", spec.CALL_NEAR, engine.CALL_NEAR, ctx);
  ledger.same("CALL_NEAR_RANGE", spec.CALL_NEAR_RANGE, engine.CALL_NEAR_RANGE, ctx);
  for (let n = 0; n < spec.NUMBERS; n++) {
    for (let c = 0; c < spec.NUMBERS; c++) {
      ledger.same("scoreCall", spec.scoreCall(c, n), engine.scoreCall(n, c).delta, () => `N=${n} call=${c}`);
    }
  }
}

/** Malformed reveals must be refused by both sides. */
function compareRangeChecks(ledger: Ledger): void {
  const good: spec.Hidden = { n: 10, deals: [0, 1, 2].map(() => ({ gA: 5, gB: 6, cA: 1, cB: 2 })) };
  const goodMoves: spec.Moves = { stays: [true, false, true], calls: [1, 2, 3] };
  const bad: Array<[string, spec.Hidden, spec.Moves]> = [
    ["number 64", { ...good, n: 64 }, goodMoves],
    ["number -1", { ...good, n: -1 }, goodMoves],
    ["number 1.5", { ...good, n: 1.5 }, goodMoves],
    ["ghost 64", { ...good, deals: [{ gA: 64, gB: 0, cA: 0, cB: 0 }, ...good.deals.slice(1)] }, goodMoves],
    ["coin 4", { ...good, deals: [{ gA: 0, gB: 0, cA: 4, cB: 0 }, ...good.deals.slice(1)] }, goodMoves],
    ["call 64", good, { stays: [true, false, true], calls: [1, 2, 64] }],
    ["early call -1", good, { stays: [true, false, true], calls: [-1, 2, 3] }],
  ];
  for (const [name, h, m] of bad) {
    let oursThrew = false;
    let theirsThrew = false;
    try {
      spec.settle(h, m);
    } catch {
      oursThrew = true;
    }
    try {
      engine.settleNight({ number: h.n, deals: h.deals.map(toEngineDeal) }, toEngineMoves(m));
    } catch (e) {
      theirsThrew = e instanceof RangeError;
    }
    ledger.same(`refuses ${name}`, oursThrew, theirsThrew, () => name);
  }
}

// ---------------------------------------------------------------------------
// Teeth: the comparison must notice small deviations. Each mutant changes one
// thing on one side; each must produce mismatches within a few thousand nights.

interface Mutant {
  name: string;
  rules: engine.NightRules;
  expiry: spec.ExpiryRule;
}

function mutants(expiry: spec.ExpiryRule): Mutant[] {
  const base = engine.RULES;
  const nerve = base.nerve.map((x) => ({ ...x }));
  nerve[1] = { A: nerve[1].A + 1, B: nerve[1].B };
  const other: spec.ExpiryRule = expiry === "miss" ? "no call" : "miss";
  return [
    { name: "engine nerve A in room 1 off by one", rules: { ...base, nerve }, expiry },
    { name: "engine near range 3 instead of 4", rules: { ...base, callNearRange: 3 }, expiry },
    { name: "engine room 2 stay 3 instead of 2", rules: { ...base, stay: [base.stay[0], base.stay[1], 3] }, expiry },
    { name: "engine call exact 13 instead of 12", rules: { ...base, callExact: 13 }, expiry },
    { name: `simulator scores a missing call as "${other}"`, rules: base, expiry: other },
  ];
}

function runMutants(seed: number, expiry: spec.ExpiryRule): number {
  let undetected = 0;
  for (const m of mutants(expiry)) {
    const rng = spec.makeRng(seed + 1000);
    let differing = 0;
    const nights = 4000;
    for (let i = 0; i < nights; i++) {
      const c = makeCase(rng, i);
      const dealt = Math.min(c.moves.stays.length + 1, spec.ROOMS);
      const ours = spec.settle(c.hidden, c.moves, { expiry: m.expiry });
      const ownedOwed = ours.owed;
      const ownedRooms = ours.rooms.map((r) => `${r.result}${r.delta}`).join();
      const theirs = engine.settleNight(
        { number: c.hidden.n, deals: c.hidden.deals.slice(0, dealt).map(toEngineDeal) },
        toEngineMoves(c.moves),
        m.rules,
      );
      const theirRooms = theirs.rooms.map((r) => `${r.result}${r.delta}`).join();
      if (ownedOwed !== theirs.owed || ownedRooms !== theirRooms) differing++;
    }
    const caught = differing > 0;
    if (!caught) undetected++;
    console.log(`  ${caught ? "caught " : "MISSED "} ${m.name}: ${differing} of ${nights} nights differ`);
  }
  return undetected;
}

// ---------------------------------------------------------------------------

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const rng = spec.makeRng(args.seed);

  const constants = new Ledger();
  compareConstants(constants);
  compareRangeChecks(constants);
  constants.print("Constants, the call table and range checks");

  const nights = new Ledger();
  const beliefs = new Ledger();
  const allDeals = new Ledger();
  const actedHistogram = [0, 0, 0, 0];
  let owedMin = Infinity;
  let owedMax = -Infinity;
  for (let i = 0; i < args.nights; i++) {
    const c = makeCase(rng, i);
    const acted = c.moves.stays.length;
    actedHistogram[acted]++;
    const ours = spec.settle(c.hidden, c.moves, { expiry: args.expiry });
    owedMin = Math.min(owedMin, ours.owed);
    owedMax = Math.max(owedMax, ours.owed);

    // The deals the contract actually dealt: room 0 at enter, room k + 1 at the act of room k.
    const dealt = Math.min(acted + 1, spec.ROOMS);
    const hidden: engine.HiddenNight = { number: c.hidden.n, deals: c.hidden.deals.slice(0, dealt).map(toEngineDeal) };
    const moves = toEngineMoves(c.moves);
    compareNight(nights, c, ours, engine.settleNight(hidden, moves), "settleNight");
    compareNight(nights, c, ours, engine.replayNight({ ...hidden, moves }), "replayNight");

    // All three deals of an expired night (undealt rooms opened as zeros, or as unused draws): settling
    // them must not change owed, and replayNight, which takes only what the contract dealt, refuses them.
    if (dealt < spec.ROOMS) {
      const zeros = c.hidden.deals.map((d, k) => (k < dealt ? toEngineDeal(d) : { ghostA: 0, ghostB: 0, coinA: 0, coinB: 0 }));
      const draws = c.hidden.deals.map(toEngineDeal);
      allDeals.same("owed with zero deals for undealt rooms", ours.owed, engine.settleNight({ number: c.hidden.n, deals: zeros }, moves).owed, () => describe(c));
      allDeals.same("owed with all three draws", ours.owed, engine.settleNight({ number: c.hidden.n, deals: draws }, moves).owed, () => describe(c));
      allDeals.same("replayNight refuses undealt rooms", true, refuses(() => engine.replayNight({ number: c.hidden.n, deals: draws, moves })), () => describe(c));
    }

    if (i % 4 === 0) compareBelief(beliefs, c);
  }
  console.log(
    `\nNights: ${args.nights.toLocaleString("en-US")} (seed ${args.seed}, expired call scored as "${args.expiry}"); acts received 0/1/2/3: ${actedHistogram.join(" / ")}; owed ${owedMin} to ${owedMax} (bound 0 to ${spec.MAX_OWED})`,
  );
  nights.print("settleNight and replayNight against the simulator");
  allDeals.print("replayNight on expired nights given undealt rooms");
  beliefs.print("observe() and belief() against the simulator's posterior (every 4th night)");

  let formulaMismatches = 0;
  let roomMismatches = 0;
  if (args.exhaustive) {
    const rooms = new Ledger();
    const formulas = new Ledger();
    exhaustiveRooms(rooms, formulas);
    console.log("");
    rooms.print("Exhaustive rooms: engine resolveRoom against the simulator");
    formulas.print("Exhaustive rooms: ARCHITECTURE.md encrypted formulas against the simulator");
    formulaMismatches = formulas.mismatches;
    roomMismatches = rooms.mismatches;
  }

  console.log("\nTeeth: every mutant below must be caught");
  const undetected = runMutants(args.seed, args.expiry);

  const total =
    constants.mismatches +
    nights.mismatches +
    allDeals.mismatches +
    beliefs.mismatches +
    formulaMismatches +
    roomMismatches +
    undetected;
  console.log(`\n${total === 0 ? "AGREE" : "DISAGREE"}: ${total} mismatches in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  process.exitCode = total === 0 ? 0 : 1;
}

main();
