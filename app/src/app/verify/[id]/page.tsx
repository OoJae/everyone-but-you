import type { Metadata } from "next";
import { VerifyNight } from "./VerifyNight.tsx";

type Params = { readonly params: Promise<{ readonly id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  return {
    title: `Verify night #${id}`,
    description: "Every hidden value of this night, opened with the key network's signatures and replayed by the rules engine.",
  };
}

/** /verify/[id]: replays one finished night from its opened values. Everything happens in the browser. */
export default async function VerifyNightPage({ params }: Params) {
  const { id } = await params;
  return <VerifyNight rawId={id} />;
}
