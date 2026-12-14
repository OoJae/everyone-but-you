/**
 * Everything the Duel's chain driver throws, as one error class with a sentence a player can read, and
 * the sentences for the contract's own refusals (IDuel's custom errors).
 */
import { BaseError, type Hex } from "viem";
import { ContractNotConfiguredError } from "../contracts.ts";
import { FeeTooHighError } from "../feeMath.ts";
import { DecryptRefusedError } from "../fhe/types.ts";
import { FundRequestError } from "../fund.ts";
import { isTransientError } from "../retry.ts";
import { formatRevert, revertOf } from "../revert.ts";
import { InsufficientFundsError, TxNotConfirmedError, TxRevertedError } from "../tx.ts";
import type { DuelAction } from "./types.ts";

export type DuelErrorCode =
  | "NOT_CONFIGURED"
  | "BUSY"
  | "NO_TABLE"
  | "AT_TABLE"
  | "NO_GAS"
  | "OUT_OF_CHIPS"
  | "FEE_TOO_HIGH"
  | "SPONSOR"
  | "REFUSED"
  | "REVERTED"
  | "NOT_CONFIRMED"
  | "NETWORK"
  | "UNEXPECTED";

export class DuelChainError extends Error {
  readonly code: DuelErrorCode;
  readonly action: DuelAction | "load";
  readonly txHash: Hex | undefined;
  readonly retryable: boolean;
  /** The contract's error name, when the contract refused. */
  readonly revert: string | undefined;
  /** The table the error is about, when it names one (for AT_TABLE: the table the guest is at). */
  readonly tableId: bigint | undefined;

  constructor(
    code: DuelErrorCode,
    action: DuelAction | "load",
    message: string,
    options?: { cause?: unknown; txHash?: Hex; retryable?: boolean; revert?: string; tableId?: bigint },
  ) {
    super(message, { cause: options?.cause });
    this.name = "DuelChainError";
    this.code = code;
    this.action = action;
    this.txHash = options?.txHash;
    this.retryable = options?.retryable ?? false;
    this.revert = options?.revert;
    this.tableId = options?.tableId;
  }
}

function at(seconds: unknown): string {
  return typeof seconds === "bigint" || typeof seconds === "number"
    ? new Date(Number(seconds) * 1000).toLocaleTimeString()
    : "later";
}

function seatOf(value: unknown): string {
  return typeof value === "number" || typeof value === "bigint" ? `seat ${Number(value) + 1}` : "this seat";
}

/** A sentence for each of the contract's refusals. Seats and laps are shown from 1. */
export function duelRevertSentence(name: string, args: readonly unknown[]): string | undefined {
  switch (name) {
    case "InvalidSeatCount":
      return `A table has 2 to 4 seats, not ${String(args[0])}.`;
    case "AlreadyAtATable":
      return `This guest is already at table #${String(args[1])}. Finish it, or cancel it while it is still filling, before joining another.`;
    case "UnknownTable":
      return `There is no table #${String(args[0])}.`;
    case "NotFilling":
      return `Table #${String(args[0])} is no longer taking seats.`;
    case "NotPlaying":
      return `Table #${String(args[0])} is not being played right now.`;
    case "NotSettling":
      return `Table #${String(args[0])} is not waiting to be settled.`;
    case "NotSettled":
      return `Table #${String(args[0])} is not settled yet, so its values are not open.`;
    case "AlreadyProven":
      return `Table #${String(args[0])} has already been proven on chain.`;
    case "NotAtATable":
      return "This guest is not seated at a table that is being played.";
    case "AlreadyPlayed":
      return `${capital(seatOf(args[2]))} already sealed its play for lap ${Number(args[1]) + 1}.`;
    case "LapStillOpen":
      return `The lap's clock has not run out yet. Anyone may close it from ${at(args[1])}.`;
    case "NotYetCancellable":
      return `Only the opener may cancel this table before ${at(args[1])}.`;
    case "AlreadyGlanced":
      return `${capital(seatOf(args[1]))} has already used its glance.`;
    case "AlreadyShowed":
      return `${capital(seatOf(args[1]))} has already used its Show.`;
    case "InvalidTarget":
      return `${capital(seatOf(args[1]))} is not another seat at this table.`;
    case "ReplayMismatch":
      return `The contract's own replay gives ${seatOf(args[1])} ${String(args[3])}, not the ${String(args[2])} it opened.`;
    case "InvalidCleartexts":
      return "The opened values do not fit this table's layout.";
    case "InvalidKMSSignatures":
    case "KMSInvalidSigner":
    case "KMSSignatureThresholdNotReached":
      return "The key network's signatures do not cover these values.";
    case "MissingInputProof":
      return `A play must come with the proof from its encryption, and this one had none, so it was refused for ${seatOf(args[2])} in lap ${Number(args[1]) + 1}. Seal it again.`;
    case "SealedMoveReused":
      return `That sealed play is already at the table, so it cannot be sent again for ${seatOf(args[2])} in lap ${Number(args[1]) + 1}. Seal a new one.`;
    case "SenderNotAllowedToUseHandle":
      return "The sealed play was encrypted for another account or contract, so the table cannot use it. Seal it again.";
    case "InvalidLap":
      return `Lap ${Number(args[0]) + 1} does not exist: a table has three laps.`;
    case "InvalidTable":
      return "The opened values are outside the rules' ranges, so the table cannot be replayed.";
    case "ZamaProtocolUnsupported":
      return "The encryption protocol is not configured for this network.";
    case "DripTooSoon":
      return `The faucet already gave this guest chips today. More from ${at(args[1])}.`;
    default:
      return undefined;
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Refusals that only say another seat got there first: someone else settled, proved or closed the lap,
 * or this seat's earlier attempt landed. The screens re-read the table instead of showing an error.
 */
const STALE: Readonly<Partial<Record<DuelAction, readonly string[]>>> = {
  play: ["AlreadyPlayed"],
  closeLap: ["LapStillOpen", "NotPlaying"],
  settle: ["NotSettling"],
  prove: ["AlreadyProven"],
};

export function isStaleRefusal(error: unknown, action: DuelAction): boolean {
  const name = error instanceof DuelChainError ? error.revert : revertOf(error)?.name;
  return name !== undefined && (STALE[action] ?? []).includes(name);
}

/** Turns anything thrown during an action into a `DuelChainError`. */
export function toDuelChainError(error: unknown, action: DuelAction | "load"): DuelChainError {
  if (error instanceof DuelChainError) return error;
  const options = { cause: error };

  if (error instanceof ContractNotConfiguredError) {
    return new DuelChainError("NOT_CONFIGURED", action, "The Duel is not deployed on this network yet.", options);
  }
  if (error instanceof InsufficientFundsError) {
    return new DuelChainError(
      "NO_GAS",
      action,
      "The guest key has run out of test ETH for gas, and the sponsor could not top it up. Try again later.",
      options,
    );
  }
  if (error instanceof FeeTooHighError) return new DuelChainError("FEE_TOO_HIGH", action, error.message, options);
  if (error instanceof FundRequestError) {
    return new DuelChainError("SPONSOR", action, `The gas sponsor said no: ${error.message}`, options);
  }
  if (error instanceof DecryptRefusedError) {
    return new DuelChainError(
      "REFUSED",
      action,
      `The key network refused a decryption this seat should be allowed: ${error.networkMessage}`,
      options,
    );
  }
  if (error instanceof TxNotConfirmedError) {
    return new DuelChainError(
      "NOT_CONFIRMED",
      action,
      "The transaction was sent but no block has included it yet. Wait a minute: the table is re-read from the chain before anything is sent again.",
      { ...options, txHash: error.hash, retryable: true },
    );
  }
  if (error instanceof TxRevertedError) {
    // The simulation passed just before sending, so a mined revert most often means the gas ran out.
    const mayBeGas = error.receipt.gasUsed > 0n && action !== "prove";
    return new DuelChainError(
      "REVERTED",
      action,
      `The transaction was mined and reverted${mayBeGas ? " (it may have run out of gas)" : ""}.`,
      { ...options, txHash: error.hash },
    );
  }
  const revert = revertOf(error);
  if (revert !== null) {
    const tableId = revert.name === "AlreadyAtATable" && typeof revert.args[1] === "bigint" ? revert.args[1] : undefined;
    return new DuelChainError(
      revert.name === "AlreadyAtATable" ? "AT_TABLE" : "REVERTED",
      action,
      duelRevertSentence(revert.name, revert.args) ?? `The contract refused: ${formatRevert(revert)}.`,
      { ...options, revert: revert.name, tableId },
    );
  }
  if (isTransientError(error)) {
    return new DuelChainError(
      "NETWORK",
      action,
      "Sepolia or the key network did not answer after several tries. Check the connection and try again.",
      { ...options, retryable: true },
    );
  }
  const detail = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
  return new DuelChainError("UNEXPECTED", action, `Something went wrong: ${detail}`, options);
}
