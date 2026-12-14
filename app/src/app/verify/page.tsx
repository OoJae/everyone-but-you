import type { Metadata } from "next";
import { VerifyIndex } from "./VerifyIndex.tsx";

export const metadata: Metadata = {
  title: "Verify a night",
  description: "Replay any finished night from the values the key network opened, with no wallet.",
};

/** /verify: pick a night to replay. */
export default function VerifyPage() {
  return <VerifyIndex />;
}
