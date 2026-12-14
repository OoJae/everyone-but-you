import type { Metadata } from "next";
import { VerifyDuel } from "./VerifyDuel.tsx";

type Params = { readonly params: Promise<{ readonly id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  return {
    title: `Verify Duel table #${id}`,
    description: "Every hidden value of this Duel table, opened with the key network's signatures and replayed lap by lap.",
  };
}

/** /verify/duel/[id]: replays one settled Duel table from public data. Everything happens in the browser. */
export default async function VerifyDuelPage({ params }: Params) {
  const { id } = await params;
  return <VerifyDuel rawId={id} />;
}
