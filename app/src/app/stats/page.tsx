import type { Metadata } from "next";
import { Stats } from "./Stats.tsx";

export const metadata: Metadata = {
  title: "Stats",
  description:
    "Every finished night on Sepolia, opened and replayed in your browser: the numbers drawn, how often ghosts bolt, how calls land and what a night costs, next to the solver's figures.",
};

/** /stats: figures from every finished night. Everything is read and computed in the browser. */
export default function StatsPage() {
  return <Stats />;
}
