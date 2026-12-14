"use client";

/** /duel/practice: the table against the house bot, in the browser. Each "Another table" remounts it. */
import { useCallback, useState } from "react";
import { PracticeDuelDriver } from "../../lib/duel/practice.ts";
import { useDuel } from "../../lib/duel/useDuel.ts";
import { DuelSeat } from "./DuelSeat.tsx";

export function DuelPractice({ seats }: { seats: number }) {
  const [table, setTable] = useState(() => ({ key: 0, driver: new PracticeDuelDriver() }));
  const again = useCallback(() => {
    setTable((current) => ({ key: current.key + 1, driver: new PracticeDuelDriver() }));
    window.scrollTo({ top: 0 });
  }, []);
  return <PracticeTable key={table.key} driver={table.driver} seats={seats} onAgain={again} />;
}

function PracticeTable({ driver, seats, onAgain }: { driver: PracticeDuelDriver; seats: number; onAgain: () => void }) {
  const duel = useDuel(driver);
  return <DuelSeat duel={duel} keyboard practiceSeats={seats} onAgain={onAgain} />;
}
