import type { Metadata } from "next";
import { DuelTablePage } from "../../../components/duel/DuelTablePage.tsx";
import styles from "../../../components/duel/duel.module.css";

type Params = { readonly params: Promise<{ readonly id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  return {
    title: `Duel table #${id}`,
    description: "One seat at a Duel table on Sepolia: the other seats' numbers in view, your own sealed.",
  };
}

/** /duel/[id]: one seat's view of a table on chain, played with this browser's guest key. */
export default async function DuelTableRoute({ params }: Params) {
  const { id } = await params;
  return (
    <div className={`page page--night ${styles.tablePage}`}>
      <DuelTablePage rawId={id} />
    </div>
  );
}
