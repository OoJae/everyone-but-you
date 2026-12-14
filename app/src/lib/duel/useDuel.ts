"use client";

/**
 * `useDuel` runs one seat of a table on any `DuelDriver` and derives what the screens show.
 *
 * The table changes on its own (other seats sit, play, glance and show), so the driver keeps a
 * snapshot and the hook subscribes to it; on chain it also polls `refresh()` while the table is live.
 * One action runs at a time per seat. Two things happen by themselves: once the last lap has closed
 * the seat settles the table (if `autoSettle`), and once it is settled the seat opens every value.
 *
 * A refusal that only says another seat got there first (someone else settled, or this seat's earlier
 * attempt landed) is not an error: the hook re-reads the table and carries on.
 */
import { DUEL } from "@rules/duel";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isStaleRefusal } from "./errors.ts";
import { isLive } from "./facts.ts";
import type { DuelAction, DuelDriver, DuelSnapshot, DuelStage, OwnAnswer, ProofOutcome } from "./types.ts";
import { seatKnowledge, type SeatKnowledge } from "./view.ts";

/** Sepolia makes a block every 12 seconds; a third of that keeps the other seats' moves prompt. */
export const POLL_MS = 4_000;

export interface DuelOptions {
  /** Settle the table once its last lap closes. Default true; the split screen lets one pane do it. */
  readonly autoSettle?: boolean;
}

export interface DuelController extends SeatKnowledge {
  readonly mode: DuelDriver["mode"];
  readonly snapshot: DuelSnapshot;
  /** The action in flight, or null. */
  readonly busy: DuelAction | null;
  readonly stage: DuelStage | null;
  readonly error: string | null;
  /** The action that failed, so `retry()` can run it again. */
  readonly failed: DuelAction | null;
  /** Why the last background read failed, while it keeps trying. */
  readonly readError: string | null;
  /** Seconds since the epoch, ticking while the table is live: for the lap clock. */
  readonly now: number;
  /** Opens a table and takes seat 0. Resolves to its id, or null when it failed (see `error`). */
  open(seats: number): Promise<bigint | null>;
  /** Each action resolves to true when it completed, false when it failed or another was running. */
  sit(): Promise<boolean>;
  play(stay: boolean, call: number): Promise<boolean>;
  glance(): Promise<boolean>;
  show(target: number): Promise<boolean>;
  closeLap(): Promise<boolean>;
  settle(): Promise<boolean>;
  prove(): Promise<boolean>;
  cancel(): Promise<boolean>;
  retry(): void;
  dismiss(): void;
  askOwn(): Promise<OwnAnswer>;
}

type Pending = { readonly action: DuelAction; readonly run: () => Promise<unknown> };

export function useDuel(driver: DuelDriver, options: DuelOptions = {}): DuelController {
  const autoSettle = options.autoSettle ?? true;
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => driver.subscribe(listener), [driver]),
    useCallback(() => driver.snapshot(), [driver]),
    useCallback(() => driver.snapshot(), [driver]),
  );
  const [busy, setBusy] = useState<DuelAction | null>(null);
  const [stage, setStage] = useState<DuelStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<Pending | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const running = useRef(false);

  const run = useCallback(
    async <T,>(action: DuelAction, task: () => Promise<T>): Promise<T | null> => {
      if (running.current) return null;
      running.current = true;
      setBusy(action);
      setStage(null);
      setError(null);
      setFailed(null);
      try {
        return await task();
      } catch (caught) {
        if (isStaleRefusal(caught, action)) {
          await driver.refresh().catch(() => undefined);
          return null;
        }
        setError(messageOf(caught));
        setFailed({ action, run: task });
        return null;
      } finally {
        running.current = false;
        setBusy(null);
        setStage(null);
      }
    },
    [driver],
  );

  const facts = snapshot.facts;
  const live = isLive(facts);

  // Other seats move on their own: poll the chain while the table can still change.
  useEffect(() => {
    if (driver.mode !== "chain" || !live) return;
    let stopped = false;
    const tick = () => {
      if (stopped || document.visibilityState === "hidden") return;
      driver.refresh().then(
        () => setReadError(null),
        (caught: unknown) => setReadError(messageOf(caught)),
      );
    };
    const timer = setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [driver, live]);

  // The lap clock.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, [live]);

  // Settle once the last lap has closed; open everything once settled.
  const status = facts?.status ?? null;
  const seated = snapshot.me !== null;
  const hasFlip = snapshot.flip !== null;
  useEffect(() => {
    if (busy !== null || failed !== null) return;
    if (status === "settling" && autoSettle && seated) void run("settle", () => driver.settle(setStage));
    else if (status === "settled" && !hasFlip) void run("flip", () => driver.flip(setStage));
  }, [status, autoSettle, seated, hasFlip, busy, failed, run, driver]);

  const knowledge = useMemo(() => seatKnowledge(snapshot), [snapshot]);

  const open = useCallback((seats: number) => run("open", () => driver.open(seats, setStage)), [run, driver]);
  const sit = useCallback(() => completed(run("sit", () => driver.sit(setStage).then(() => true))), [run, driver]);
  const play = useCallback(
    (stay: boolean, call: number) => {
      const lap = facts?.lap ?? 0;
      // Every play looks the same: the call counts only in the last lap, and 0 is sent before it.
      const sealedCall = lap === DUEL.lapCount - 1 ? clampCall(call) : 0;
      return completed(run("play", () => driver.play(stay, sealedCall, setStage).then(() => true)));
    },
    [run, driver, facts?.lap],
  );
  const glance = useCallback(() => completed(run("glance", () => driver.glance(setStage).then(() => true))), [run, driver]);
  const show = useCallback((target: number) => completed(run("show", () => driver.show(target, setStage).then(() => true))), [run, driver]);
  const closeLap = useCallback(() => completed(run("closeLap", () => driver.closeLap(setStage).then(() => true))), [run, driver]);
  const settle = useCallback(() => completed(run("settle", () => driver.settle(setStage).then(() => true))), [run, driver]);
  const prove = useCallback(
    () =>
      completed(
        run("prove", async (): Promise<ProofOutcome> => {
          const outcome = await driver.prove(setStage);
          if (outcome.status === "failed") throw new Error(outcome.message);
          return outcome;
        }),
      ),
    [run, driver],
  );
  const cancel = useCallback(() => completed(run("cancel", () => driver.cancel(setStage).then(() => true))), [run, driver]);
  const retry = useCallback(() => {
    if (failed === null) return;
    void run(failed.action, failed.run);
  }, [failed, run]);
  const dismiss = useCallback(() => {
    setError(null);
    setFailed(null);
  }, []);
  const askOwn = useCallback(() => driver.askOwn(), [driver]);

  return {
    ...knowledge,
    mode: driver.mode,
    snapshot,
    busy,
    stage,
    error,
    failed: failed?.action ?? null,
    readError,
    now,
    open,
    sit,
    play,
    glance,
    show,
    closeLap,
    settle,
    prove,
    cancel,
    retry,
    dismiss,
    askOwn,
  };
}

export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return typeof error === "string" && error !== "" ? error : "Something went wrong.";
}

/** True when an action ran to the end; `run` resolves to null when it failed or could not start. */
function completed(result: Promise<unknown>): Promise<boolean> {
  return result.then((value) => value !== null);
}

function clampCall(call: number): number {
  if (!Number.isFinite(call)) return 0;
  return Math.min(DUEL.numberCount - 1, Math.max(0, Math.round(call)));
}
