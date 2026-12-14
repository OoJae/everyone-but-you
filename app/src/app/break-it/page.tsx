import type { Metadata } from "next";
import { BreakIt } from "./BreakIt.tsx";

export const metadata: Metadata = {
  title: "Try to break it",
  description:
    "Five ways to cheat the Night, each tried for real against the contracts and the key network, each refused, with the raw refusal shown.",
};

/** /break-it: a judge tries to cheat and watches each attempt fail. Everything runs in the browser. */
export default function BreakItPage() {
  return <BreakIt />;
}
