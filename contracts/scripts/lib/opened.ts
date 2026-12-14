/**
 * The values a finished night opens, as `Night.handlesToOpen` lists them and `Night.proveNight` decodes
 * them (docs/ARCHITECTURE.md, "Canonical order of opened values"). Shared by the scripts and the tests.
 */
import { AbiCoder } from "ethers";

import type * as engine from "../../../packages/rules/src/index";

/** ABI types of the 21 opened values, in canonical order. */
export const OPENED_TYPES = ["uint8", "uint8[6]", "uint8[6]", "bool[3]", "uint8[3]", "bool", "uint8"] as const;

/** The opened values, decoded, with every slot including the zeros of rooms never dealt or never acted in. */
export type OpenedValues = {
  number: number;
  ghosts: number[];
  coins: number[];
  stays: boolean[];
  calls: number[];
  funded: boolean;
  owed: number;
};

/** Decodes the ABI-encoded cleartexts of `handlesToOpen`. */
export function decodeValues(cleartexts: string): OpenedValues {
  const [number, ghosts, coins, stays, calls, funded, owed] = AbiCoder.defaultAbiCoder().decode(
    [...OPENED_TYPES],
    cleartexts,
  );
  return {
    number: Number(number),
    ghosts: (ghosts as bigint[]).map(Number),
    coins: (coins as bigint[]).map(Number),
    stays: [...(stays as boolean[])],
    calls: (calls as bigint[]).map(Number),
    funded: funded as boolean,
    owed: Number(owed),
  };
}

/** Encodes opened values the way the key network signs them. */
export function encodeValues(values: OpenedValues): string {
  return AbiCoder.defaultAbiCoder().encode(
    [...OPENED_TYPES],
    [values.number, values.ghosts, values.coins, values.stays, values.calls, values.funded, values.owed],
  );
}

/**
 * The night as the rules engine's `replayNight` takes it: the first `dealt` deals and the first `acted`
 * moves, which are the real ones.
 */
export function toRevealed(values: OpenedValues, dealt: number, acted: number): engine.RevealedNight {
  const deals: engine.Deal[] = [];
  for (let room = 0; room < dealt; room++) {
    deals.push({
      ghostA: values.ghosts[2 * room],
      ghostB: values.ghosts[2 * room + 1],
      coinA: values.coins[2 * room],
      coinB: values.coins[2 * room + 1],
    });
  }
  const moves: engine.Move[] = [];
  for (let room = 0; room < acted; room++) {
    moves.push({ choice: values.stays[room] ? "stay" : "pass", call: values.calls[room] });
  }
  return { number: values.number, deals, moves };
}
