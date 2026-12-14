import type { Metadata } from "next";
import { Lab } from "./Lab.tsx";

export const metadata: Metadata = {
  title: "Lab",
  description: "The core claim in one contract: a number the wearer cannot read and a named reader can, end to end.",
  robots: { index: false },
};

/** /lab: a developer page that walks the Smoke contract from draw to on-chain proof with two guest keys. */
export default function LabPage() {
  return <Lab />;
}
