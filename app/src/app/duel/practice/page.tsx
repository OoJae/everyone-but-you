import type { Metadata } from "next";
import { DUEL } from "@rules/duel";
import { DuelPractice } from "../../../components/duel/DuelPractice.tsx";
import styles from "../../../components/duel/duel.module.css";

export const metadata: Metadata = {
  title: "Duel practice",
  description: "A Duel table against the house bot, in the browser. Same rules engine, no chain.",
};

interface PracticeProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Seats from `?seats=2..4`; anything else is a two-seat table. */
function seatsFrom(raw: string | string[] | undefined): number {
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(value) && value >= DUEL.minSeats && value <= DUEL.maxSeats ? value : DUEL.minSeats;
}

/** /duel/practice: the table against the house, instant and free. */
export default async function DuelPracticeRoute({ searchParams }: PracticeProps) {
  const { seats } = await searchParams;
  return (
    <div className={`page page--night ${styles.tablePage}`}>
      <DuelPractice key={seatsFrom(seats)} seats={seatsFrom(seats)} />
    </div>
  );
}
