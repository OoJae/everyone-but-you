/**
 * The snapshot-and-listeners part every Duel driver shares: one immutable snapshot, replaced whole on
 * each change, so React can read it with `useSyncExternalStore`.
 */
import type { DuelSnapshot } from "./types.ts";

export class SnapshotStore {
  #snapshot: DuelSnapshot;
  readonly #listeners = new Set<() => void>();

  constructor(initial: DuelSnapshot) {
    this.#snapshot = initial;
  }

  get(): DuelSnapshot {
    return this.#snapshot;
  }

  /** Replaces the snapshot with `change` applied, and tells every listener. */
  update(change: Partial<DuelSnapshot> | ((current: DuelSnapshot) => Partial<DuelSnapshot>)): void {
    const patch = typeof change === "function" ? change(this.#snapshot) : change;
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        console.error("[duel] a snapshot listener threw", error);
      }
    }
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

/** The snapshot of a seat that has no table yet. */
export function emptySnapshot(mode: DuelSnapshot["mode"], account: DuelSnapshot["account"] = null): DuelSnapshot {
  return {
    mode,
    facts: null,
    me: null,
    account,
    numbers: [],
    numberHandles: [],
    shownToMe: null,
    glance: null,
    stays: [],
    mine: [],
    flip: null,
    proof: null,
    txs: [],
    loaded: false,
  };
}
