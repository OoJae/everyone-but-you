/**
 * What the share buttons post at the end of a game: one line of text and the link it points to. Pure,
 * so the wording, the links and the length are unit tested.
 *
 * Numbers come in raw (0 to 63), as everywhere in lib/, and are shown raw + 1.
 */
import { verifyDuelPath } from "./duel/invite.ts";

/** A finished game, as the share text needs it. */
export type SharedGame =
  | {
      readonly kind: "night";
      /** The night's id on chain; null for a practice night. */
      readonly nightId: bigint | null;
      /** The player's number, raw. */
      readonly wore: number;
      /** The call sent with the last room, raw; null when the night ended before it. */
      readonly called: number | null;
    }
  | {
      readonly kind: "duel";
      /** The table's id on chain; null for a practice table. */
      readonly tableId: bigint | null;
      /** This seat's number, raw. */
      readonly mine: number;
      /** Every other seat's number, raw, in seat order. */
      readonly others: readonly number[];
    };

export interface ShareMessage {
  readonly text: string;
  /** Absolute: the verify page of a chain game, the practice page otherwise. */
  readonly url: string;
}

/** The most characters a post on X may have. */
export const POST_LIMIT = 280;

/** X counts every link as this many characters, whatever its length (t.co). */
export const LINK_LENGTH = 23;

function shown(raw: number): number {
  return raw + 1;
}

/** "34", "34 and 17", "34, 17 and 9". */
function listNumbers(numbers: readonly number[]): string {
  const words = numbers.map((raw) => String(shown(raw)));
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The page a shared game links to, from the site's root. */
export function sharePath(game: SharedGame): string {
  if (game.kind === "night") return game.nightId === null ? "/night" : `/verify/${game.nightId}`;
  return game.tableId === null ? "/duel/practice" : verifyDuelPath(game.tableId);
}

function isPractice(game: SharedGame): boolean {
  return game.kind === "night" ? game.nightId === null : game.tableId === null;
}

function shareText(game: SharedGame): string {
  if (game.kind === "night") {
    const wore = `I wore ${shown(game.wore)}`;
    const called = game.called === null ? "" : ` and called ${shown(game.called)}`;
    return `${wore}${called}. Everyone could read my number but me.`;
  }
  const mine = shown(game.mine);
  if (game.others.length === 0) return `Everyone at the table could read my ${mine} but me.`;
  const nobody = game.others.length === 1 ? "Neither of us" : "None of us";
  return `I read their ${listNumbers(game.others)}. They read my ${mine}. ${nobody} could read our own.`;
}

/**
 * The text and link for a finished game. `origin` is the site's origin, such as
 * `https://example.org`; a trailing slash is ignored.
 */
export function shareMessage(game: SharedGame, origin: string): ShareMessage {
  const prefix = isPractice(game) ? (game.kind === "night" ? "Practice night: " : "Practice duel: ") : "";
  return {
    text: `${prefix}${shareText(game)}`,
    url: `${origin.replace(/\/+$/, "")}${sharePath(game)}`,
  };
}

/** X's compose window, filled in. Opens in a new tab on any device. */
export function xIntentUrl(message: ShareMessage): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(message.text)}&url=${encodeURIComponent(message.url)}`;
}

/** The length X counts for the post: the text, a space, and the link at its fixed length. */
export function postLength(message: ShareMessage): number {
  return [...message.text].length + 1 + LINK_LENGTH;
}
