/**
 * What a contract said when it refused a call: the custom error's name and arguments when the ABI
 * knows it, the raw revert data otherwise. Used to word errors for players and to show judges the
 * exact refusal.
 */
import { BaseError, ContractFunctionRevertedError, type Hex } from "viem";

export interface Revert {
  /** The custom error's name, `Error` for a reason string, or `unknown` for an undecoded selector. */
  readonly name: string;
  readonly args: readonly unknown[];
  /** The 4-byte selector, when the data had one. */
  readonly selector: Hex | undefined;
  /** The revert data exactly as the node returned it. */
  readonly raw: Hex | undefined;
}

/** The revert inside `error`, or null when the error is not a contract refusal. */
export function revertOf(error: unknown): Revert | null {
  if (!(error instanceof BaseError)) return null;
  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  if (!(reverted instanceof ContractFunctionRevertedError)) return null;

  const raw = reverted.raw;
  const selector = raw !== undefined && raw.length >= 10 ? (raw.slice(0, 10) as Hex) : reverted.signature;
  if (reverted.data !== undefined) {
    return { name: reverted.data.errorName, args: reverted.data.args ?? [], selector, raw };
  }
  if (reverted.reason !== undefined) return { name: "Error", args: [reverted.reason], selector, raw };
  return { name: "unknown", args: [], selector, raw };
}

function formatArg(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  return JSON.stringify(value, (_key, inner: unknown) => (typeof inner === "bigint" ? inner.toString() : inner));
}

/** `NoNightInProgress(0x12…)`, as Solidity would write it. */
export function formatRevert(revert: Revert): string {
  if (revert.name === "unknown") return `unknown error ${revert.selector ?? "(no data)"}`;
  return `${revert.name}(${revert.args.map(formatArg).join(", ")})`;
}
