import type { Metadata } from "next";
import { DuelLobby } from "../../components/duel/DuelLobby.tsx";
import styles from "../../components/duel/duel.module.css";

export const metadata: Metadata = {
  title: "The Duel",
  description: "Two to four seats. Every seat's number is readable by every other seat and refused to its own.",
};

/** /duel: the rule, practice, opening a table on Sepolia, and the invite box. */
export default function DuelLobbyRoute() {
  return (
    <div className={`page page--night ${styles.lobbyPage}`}>
      <DuelLobby />
    </div>
  );
}
