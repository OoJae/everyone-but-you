/**
 * The public history of a duel: what both seats did in each closed lap.
 *
 * A seat writes the history from its own side. Lap i's pair is the code
 * 2 * own + opponent (STAY = 1, PASS = 0), and a history of k laps is the
 * base-4 number with lap i in digit i. The same history seen from the other
 * seat swaps the two bits of every digit.
 *
 * A decision node is a lap and a history of the laps before it. Nodes are
 * numbered lap by lap: lap 0 is node 0, lap 1 is nodes 1 to 4, lap 2 is nodes
 * 5 to 20, and so on.
 */

export const PASS = 0;
export const STAY = 1;

/** The digit of one lap: 2 * own + opponent. */
export function pairCode(own: number, opponent: number): number {
  return 2 * own + opponent;
}

/** The first node of lap k. */
export function nodeOffset(lap: number): number {
  return (4 ** lap - 1) / 3;
}

/** Decision nodes in a duel of `lapCount` laps. */
export function nodeCount(lapCount: number): number {
  return nodeOffset(lapCount);
}

/** The node of lap `lap` after history `history` (a base-4 number of `lap` digits). */
export function nodeOf(lap: number, history: number): number {
  return nodeOffset(lap) + history;
}

/** The history after `history` (of `lap` laps) and one more lap with this pair. */
export function extend(history: number, lap: number, own: number, opponent: number): number {
  return history + pairCode(own, opponent) * 4 ** lap;
}

/** The same history of `laps` laps seen from the other seat. */
export function swapHistory(history: number, laps: number): number {
  let swapped = 0;
  for (let lap = 0; lap < laps; lap++) {
    const digit = Math.floor(history / 4 ** lap) % 4;
    swapped += (((digit & 1) << 1) | (digit >> 1)) * 4 ** lap;
  }
  return swapped;
}

/** Who stayed in each lap of a history, from the writer's side. */
export function staysOf(history: number, laps: number): { own: boolean[]; opponent: boolean[] } {
  const own: boolean[] = [];
  const opponent: boolean[] = [];
  for (let lap = 0; lap < laps; lap++) {
    const digit = Math.floor(history / 4 ** lap) % 4;
    own.push(digit >> 1 === STAY);
    opponent.push((digit & 1) === STAY);
  }
  return { own, opponent };
}
