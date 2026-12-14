/**
 * Fee arithmetic for EIP-1559 transactions. Pure, so the policy can be unit tested.
 *
 * The policy: tip the proposer a small fixed amount, and offer up to twice the current base fee on
 * top of it. The base fee can rise by at most 12.5% per block, so doubling keeps a transaction
 * includable for six full blocks in a row. Only the base fee actually charged is paid; the margin
 * costs nothing unless it is needed.
 */

export interface FeePolicy {
  /** Tip per gas paid to the block proposer. */
  readonly priorityFeeWei: bigint;
  /** Hard ceiling on the fee per gas. */
  readonly maxFeeCapWei: bigint;
}

export interface FeeQuote {
  /** Base fee of the block the quote was taken from. */
  readonly baseFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly maxFeePerGas: bigint;
}

/** The network's base fee alone is above the ceiling the app is willing to pay. */
export class FeeTooHighError extends Error {
  readonly code = "FEE_TOO_HIGH";
  readonly requiredWei: bigint;
  readonly capWei: bigint;

  constructor(requiredWei: bigint, capWei: bigint) {
    super(
      `The network wants at least ${requiredWei} wei per gas and the app pays at most ${capWei}. ` +
        "Nothing was sent. Try again when the network is quieter.",
    );
    this.name = "FeeTooHighError";
    this.requiredWei = requiredWei;
    this.capWei = capWei;
  }
}

const BASE_FEE_MARGIN = 2n;

/**
 * Fees for a transaction sent now.
 * @throws {FeeTooHighError} when even the next block's minimum is above the ceiling.
 */
export function quoteFees(baseFeePerGas: bigint, policy: FeePolicy): FeeQuote {
  if (baseFeePerGas < 0n || policy.priorityFeeWei < 0n) {
    throw new RangeError("Fees cannot be negative.");
  }
  const tip = policy.priorityFeeWei;
  const minimum = baseFeePerGas + tip;
  if (minimum > policy.maxFeeCapWei) throw new FeeTooHighError(minimum, policy.maxFeeCapWei);

  const withMargin = baseFeePerGas * BASE_FEE_MARGIN + tip;
  return {
    baseFeePerGas,
    maxPriorityFeePerGas: tip,
    maxFeePerGas: withMargin > policy.maxFeeCapWei ? policy.maxFeeCapWei : withMargin,
  };
}

/** The balance an account must hold for a node to accept the transaction: the worst case, not the charge. */
export function maxTxCost(gas: bigint, fees: FeeQuote, value: bigint = 0n): bigint {
  return gas * fees.maxFeePerGas + value;
}
