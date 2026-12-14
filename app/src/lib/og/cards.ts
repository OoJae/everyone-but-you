/**
 * What a finished game's link preview says, from the chain's public record: a proven game's opened
 * values come out of its proof transaction's input, which the contract checked against the key
 * network's signatures. Anything else gets the game's id and an invitation to replay it. Pure: the
 * network reads are in read.ts, so the decoding and the wording are unit tested.
 *
 * Numbers are raw (0 to 63) until the wording shows them as raw + 1.
 */
import { NUMBER_COUNT, ROOM_COUNT } from "@rules";
import type { Hex } from "viem";
import { decodeOpened as decodeTable, openedLayout } from "../duel/opened.ts";
import { cleartextsFromProveDuelInput } from "../duel/proof.ts";
import type { TableFacts } from "../duel/types.ts";
import { decodeOpened as decodeNight, decodeWords, type OpenedCounts } from "../night/opened.ts";
import { cleartextsFromProveInput } from "../stats/proof.ts";

export type NightCard =
  | {
      readonly kind: "proven";
      readonly id: bigint;
      /** The player's number, raw. */
      readonly wore: number;
      /** The call sent with the last room, raw; null when the night ended before it. */
      readonly called: number | null;
      /** Chips paid back out of the escrow. */
      readonly owed: number;
    }
  /** Not proven yet, or its proof could not be read. */
  | { readonly kind: "open"; readonly id: bigint };

export type DuelCard =
  | {
      readonly kind: "proven";
      readonly id: bigint;
      /** Every seat's number, raw, in seat order. */
      readonly numbers: readonly number[];
    }
  /** Not proven yet, or its proof could not be read. */
  | { readonly kind: "open"; readonly id: bigint };

/** A preview's words: a title, the facts under it, and the line at the foot. */
export interface CardText {
  readonly title: string;
  readonly facts: readonly string[];
  /** A second line under the facts, or null. */
  readonly note: string | null;
  readonly foot: string;
  /** Everything on one line, for alt text and logs. */
  readonly line: string;
}

export const PROVEN_FOOT = "Proven on Sepolia";
export const OPEN_FOOT = "Replay it in your browser";

/**
 * A proven night's card from the input of its proof transaction and the night's public counters.
 * @throws when the input is not a `proveNight` call for this night or the values do not decode.
 */
export function nightCardFromProof(id: bigint, counts: OpenedCounts, input: Hex): NightCard {
  const words = decodeWords(cleartextsFromProveInput(input, id));
  const { revealed, owed } = decodeNight(words, counts);
  const last = revealed.moves[ROOM_COUNT - 1];
  const called = last === undefined ? null : last.call;
  if (revealed.number >= NUMBER_COUNT) throw new RangeError(`The opened number is ${revealed.number}, outside 0 to ${NUMBER_COUNT - 1}.`);
  if (called !== null && called >= NUMBER_COUNT) throw new RangeError(`The opened call is ${called}, outside 0 to ${NUMBER_COUNT - 1}.`);
  return { kind: "proven", id, wore: revealed.number, called, owed };
}

/** The facts a table's opened values are laid out by. */
export type CardTableFacts = Pick<TableFacts, "seats" | "staked" | "actedMasks" | "glanceLap">;

/**
 * A proven table's card from the input of its proof transaction and the table's public facts.
 * @throws when the input is not a `proveDuel` call for this table or the values do not fit its layout.
 */
export function duelCardFromProof(id: bigint, facts: CardTableFacts, input: Hex): DuelCard {
  const words = decodeWords(cleartextsFromProveDuelInput(input, id), openedLayout(facts).length);
  const { table } = decodeTable(words, facts);
  return { kind: "proven", id, numbers: table.numbers };
}

function shown(raw: number): number {
  return raw + 1;
}

function text(title: string, facts: readonly string[], note: string | null, foot: string): CardText {
  return { title, facts, note, foot, line: [title, ...facts, ...(note === null ? [] : [note]), foot].join(" · ") };
}

export function nightCardText(card: NightCard): CardText {
  const title = `Night #${card.id}`;
  if (card.kind === "open") return text(title, [], null, OPEN_FOOT);
  const called = card.called === null ? "no call" : `called ${shown(card.called)}`;
  return text(title, [`wore ${shown(card.wore)}`, called, `paid back ${card.owed}`], null, PROVEN_FOOT);
}

export function duelCardText(card: DuelCard): CardText {
  const title = `Duel #${card.id}`;
  if (card.kind === "open") return text(title, [], null, OPEN_FOOT);
  const facts = card.numbers.map((raw, seat) => `seat ${seat + 1} wore ${shown(raw)}`);
  const note = card.numbers.length === 2 ? "each read the other’s, never their own" : "each read the others’, never their own";
  return text(title, facts, note, PROVEN_FOOT);
}
