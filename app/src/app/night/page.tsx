import type { Metadata } from "next";
import { NightScreen, type NightMode } from "../../components/night/NightScreen.tsx";

export const metadata: Metadata = {
  title: "The Night",
  description: "Three rooms, six ghosts, one number you cannot see. Practice in the browser or play on Sepolia.",
};

interface NightPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** `/night` plays practice; `/night?mode=chain` plays on Sepolia with a guest key. */
export default async function NightPage({ searchParams }: NightPageProps) {
  const { mode } = await searchParams;
  const chosen: NightMode = mode === "chain" ? "chain" : "practice";
  return (
    <div className="page page--night page--bleed">
      <NightScreen mode={chosen} />
    </div>
  );
}
