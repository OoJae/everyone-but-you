/**
 * Likelihood shapes.
 *
 * Everything the player sees says something about their own number: "had my
 * number been n, this is how likely I was to see that". Over the 64 numbers
 * that is a vector, and in this game it always has the same form: zero outside
 * one interval of numbers and positive inside it. The solver stores the two
 * parts apart: the interval, and a shape, which is the positive part stretched
 * to all 64 numbers and scaled to whole numbers with no common factor.
 *
 * A belief is then one shape and one interval, and the many ways a night can
 * lead to the same belief collapse into one entry. That keeps the dynamic
 * program small. Nothing in this file knows a rule of the game.
 */

/** A likelihood over own numbers: `scale * shape[n]` for lo <= n <= hi, zero elsewhere. */
export interface Likelihood {
  readonly shape: number;
  readonly lo: number;
  readonly hi: number;
  readonly scale: number;
}

/** Where a shape's vector changes value, and the clamped shapes found so far. */
interface Steps {
  /** Positions p with vector[p] != vector[p - 1], ascending. */
  readonly positions: number[];
  /** For each lo, the index of the first position above lo. */
  readonly firstAbove: Int32Array;
  /** For each hi, the index of the last position at or below hi. */
  readonly lastUpTo: Int32Array;
  /** Clamped shape for each run of positions i..j, at i * positions.length + j. */
  readonly clamped: Int32Array;
}

const UNKNOWN = -1;

export class Shapes {
  /** The shape that says nothing: every number equally likely. Always id 0. */
  static readonly FLAT = 0;

  /** How many numbers there are. */
  readonly size: number;
  /** The vector of each shape, by id. */
  readonly vectors: Float64Array[] = [];
  /** Running sums: `sums[id][n]` is the sum of the first n entries of the vector. */
  readonly sums: Float64Array[] = [];

  /** Shape ids by a hash of the vector; a bucket holds every shape with that hash. */
  private readonly ids = new Map<number, number[]>();
  private readonly products: Int32Array[] = [];
  private readonly productScales: Float64Array[] = [];
  private readonly steps: (Steps | undefined)[] = [];

  constructor(size: number) {
    this.size = size;
    this.intern(new Array<number>(size).fill(1));
  }

  get count(): number {
    return this.vectors.length;
  }

  /** The total weight a shape puts on the numbers lo to hi. */
  mass(shape: number, lo: number, hi: number): number {
    const sums = this.sums[shape];
    return sums[hi + 1] - sums[lo];
  }

  /**
   * Splits a vector of whole-number weights into interval, shape and scale.
   * Returns null when every weight is zero. Throws when the positive weights do
   * not form one interval, because the solver could not represent that.
   */
  split(weights: ArrayLike<number>): Likelihood | null {
    let lo = 0;
    let hi = this.size - 1;
    while (lo <= hi && weights[lo] === 0) lo++;
    while (hi >= lo && weights[hi] === 0) hi--;
    if (lo > hi) return null;
    for (let n = lo; n <= hi; n++) {
      if (!(weights[n] > 0)) throw new Error(`weights are not positive on one interval (hole at ${n})`);
    }
    return { lo, hi, ...this.internStretched(weights, lo, hi) };
  }

  /** The shape of the product of two shapes. */
  product(a: number, b: number): number {
    if (b === Shapes.FLAT) return a;
    if (a === Shapes.FLAT) return b;
    const known = this.products[a][b];
    return known === undefined || known === UNKNOWN ? this.multiply(a, b) : known;
  }

  /** The factor dropped when the product was scaled down: a * b = productScale * product. */
  productScale(a: number, b: number): number {
    if (a === Shapes.FLAT || b === Shapes.FLAT) return 1;
    this.product(a, b);
    return this.productScales[a][b];
  }

  /**
   * The canonical shape of a belief that lives on lo..hi: what the shape looks
   * like from inside the interval. Two beliefs are the same exactly when their
   * intervals and their clamped shapes are the same.
   */
  clamp(shape: number, lo: number, hi: number): number {
    if (shape === Shapes.FLAT) return shape;
    const steps = this.steps[shape] ?? this.findSteps(shape);
    const first = steps.firstAbove[lo];
    const last = steps.lastUpTo[hi];
    if (first > last) return Shapes.FLAT;
    const slot = first * steps.positions.length + last;
    if (steps.clamped[slot] === UNKNOWN) {
      // Only the steps inside the interval matter, so every interval that holds
      // the same run of steps shares one clamped shape.
      const from = steps.positions[first] - 1;
      const to = steps.positions[last];
      steps.clamped[slot] = this.internStretched(this.vectors[shape], from, to).shape;
    }
    return steps.clamped[slot];
  }

  private findSteps(shape: number): Steps {
    const vector = this.vectors[shape];
    const positions: number[] = [];
    for (let p = 1; p < this.size; p++) if (vector[p] !== vector[p - 1]) positions.push(p);
    const firstAbove = new Int32Array(this.size);
    const lastUpTo = new Int32Array(this.size);
    for (let n = 0; n < this.size; n++) {
      firstAbove[n] = positions.filter((p) => p <= n).length;
      lastUpTo[n] = firstAbove[n] - 1;
    }
    const clamped = new Int32Array(positions.length * positions.length).fill(UNKNOWN);
    const steps = { positions, firstAbove, lastUpTo, clamped };
    this.steps[shape] = steps;
    return steps;
  }

  private multiply(a: number, b: number): number {
    const va = this.vectors[a];
    const vb = this.vectors[b];
    const product = new Array<number>(this.size);
    for (let n = 0; n < this.size; n++) product[n] = va[n] * vb[n];
    const { shape, scale } = this.intern(product);
    this.remember(a, b, shape, scale);
    this.remember(b, a, shape, scale);
    return shape;
  }

  private remember(a: number, b: number, shape: number, scale: number): void {
    if (this.products[a].length <= b) {
      const length = Math.max(2 * this.products[a].length, b + 1);
      const ids = new Int32Array(length).fill(UNKNOWN);
      ids.set(this.products[a]);
      const scales = new Float64Array(length);
      scales.set(this.productScales[a]);
      this.products[a] = ids;
      this.productScales[a] = scales;
    }
    this.products[a][b] = shape;
    this.productScales[a][b] = scale;
  }

  /** Interns the weights on lo..hi, stretched outward from the two end values. */
  private internStretched(weights: ArrayLike<number>, lo: number, hi: number): { shape: number; scale: number } {
    let flat = true;
    for (let n = lo + 1; n <= hi && flat; n++) flat = weights[n] === weights[lo];
    if (flat) return { shape: Shapes.FLAT, scale: weights[lo] };
    const stretched = new Array<number>(this.size);
    for (let n = 0; n < this.size; n++) stretched[n] = weights[Math.min(Math.max(n, lo), hi)];
    return this.intern(stretched);
  }

  /** Scales positive whole-number weights down by their common factor and returns the shape's id. */
  private intern(weights: number[]): { shape: number; scale: number } {
    let scale = 0;
    for (const weight of weights) scale = gcd(scale, weight);
    let hash = 0;
    for (let n = 0; n < this.size; n++) {
      weights[n] /= scale;
      hash = (hash * 31 + weights[n]) % 4294967291;
    }
    let bucket = this.ids.get(hash);
    if (bucket === undefined) this.ids.set(hash, (bucket = []));
    let shape = bucket.find((id) => this.vectors[id].every((value, n) => value === weights[n]));
    if (shape === undefined) {
      shape = this.vectors.length;
      bucket.push(shape);
      this.vectors.push(Float64Array.from(weights));
      const sums = new Float64Array(this.size + 1);
      for (let n = 0; n < this.size; n++) sums[n + 1] = sums[n] + weights[n];
      this.sums.push(sums);
      this.products.push(new Int32Array(16).fill(UNKNOWN));
      this.productScales.push(new Float64Array(16));
      this.steps.push(undefined);
    }
    return { shape, scale };
  }
}

export function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

export function lcm(a: number, b: number): number {
  return (a / gcd(a, b)) * b;
}
