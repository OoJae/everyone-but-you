import type { Metadata } from "next";
import { DuelSplit } from "../../../components/duel/DuelSplit.tsx";
import styles from "../../../components/duel/duel.module.css";

export const metadata: Metadata = {
  title: "Duel split screen",
  description: "Both seats of one duel in one window: the same ciphertext decrypts on one side and is refused on the other.",
};

interface SplitProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** /duel/split, or /duel/split?table=12 to pick a table up again. */
export default async function DuelSplitRoute({ searchParams }: SplitProps) {
  const { table } = await searchParams;
  return (
    <div className={`page page--night ${styles.splitPage}`}>
      <DuelSplit rawTable={typeof table === "string" ? table : null} />
    </div>
  );
}
