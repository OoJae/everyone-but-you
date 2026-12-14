import type { Metadata } from "next";
import { VerifyDuelIndex } from "./VerifyDuelIndex.tsx";

export const metadata: Metadata = {
  title: "Verify a Duel table",
  description: "Replay any settled Duel table from the values the key network opened, with no wallet.",
};

/** /verify/duel: pick a Duel table to replay. */
export default function VerifyDuelIndexPage() {
  return <VerifyDuelIndex />;
}
