/**
 * Retrying what can safely be retried. Pure, so the policy can be unit tested.
 *
 * Only idempotent steps go through here: reads, relayer requests (an input proof, a decryption),
 * rebroadcasting an already signed transaction, waiting for a receipt. A transaction is never signed
 * twice because a step failed: see tx.ts.
 */

export interface RetryOptions {
  /** Total attempts, the first included. */
  readonly attempts?: number;
  /** Delay before the second attempt; it doubles each time, up to `maxDelayMs`. */
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  /** Decides whether an error is worth another attempt. Defaults to `isTransientError`. */
  readonly isTransient?: (error: unknown) => boolean;
  /** Told about each failed attempt that will be retried. */
  readonly onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  /** Stops waiting between attempts. */
  readonly signal?: AbortSignal;
  /** Injected in tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const DEFAULT_RETRY = { attempts: 4, baseDelayMs: 1_000, maxDelayMs: 8_000 } as const;

/** Runs `task` until it succeeds, fails for a reason that is not transient, or runs out of attempts. */
export async function withRetry<T>(task: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_RETRY.attempts);
  const isTransient = options.isTransient ?? isTransientError;
  const sleep = options.sleep ?? defaultSleep;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      if (attempt >= attempts || !isTransient(error) || options.signal?.aborted) throw error;
      const delayMs = backoffDelay(attempt, options, retryAfterMs(error));
      options.onRetry?.(error, attempt, delayMs);
      await sleep(delayMs, options.signal);
    }
  }
}

/** The wait after failed attempt `attempt` (1-based): exponential, capped, or what the server asked. */
export function backoffDelay(attempt: number, options: RetryOptions = {}, serverAskedMs?: number): number {
  const base = options.baseDelayMs ?? DEFAULT_RETRY.baseDelayMs;
  const max = options.maxDelayMs ?? DEFAULT_RETRY.maxDelayMs;
  const exponential = Math.min(max, base * 2 ** (attempt - 1));
  return serverAskedMs === undefined ? exponential : Math.min(Math.max(exponential, serverAskedMs), 30_000);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** Errors that say the answer is final: retrying cannot change it. Checked before anything else. */
const FINAL_ERROR_NAMES = new Set([
  // The app's own
  "DecryptRefusedError",
  "InsufficientFundsError",
  "FeeTooHighError",
  "TxRevertedError",
  "TxNotConfirmedError",
  "ContractNotConfiguredError",
  "FundRequestError",
  // viem: the contract said no. (CallExecutionError is not here: it also wraps network failures,
  // and a revert always carries one of these underneath it.)
  "ContractFunctionRevertedError",
  "ExecutionRevertedError",
  "ContractFunctionZeroDataError",
  "NonceTooLowError",
  "UserRejectedRequestError",
  // The SDK: the access list said no, or the request was malformed
  "NotEntitledError",
  "ConfigurationError",
  "AbortError",
]);

/** Error names that mean "the network had a bad moment". */
const TRANSIENT_ERROR_NAMES = new Set([
  "HttpRequestError",
  "TimeoutError",
  "WebSocketRequestError",
  "SocketClosedError",
  "RpcRateLimitError",
  "LimitExceededRpcError",
  "ResourceUnavailableRpcError",
  "InternalRpcError",
  "UnknownNodeError",
  "TransactionReceiptNotFoundError",
  "BlockNotFoundError",
  "PermitCheckUnavailableError",
  "BalanceCheckUnavailableError",
]);

/** Phrases a fetch failure or an overloaded endpoint uses when it has no better error class. */
const TRANSIENT_MESSAGES =
  /failed to fetch|fetch failed|network ?error|networkerror|load failed|econnreset|econnrefused|etimedout|socket hang up|timed? ?out|too many requests|rate limit|service unavailable|bad gateway|gateway timeout|temporarily unavailable|header not found|missing trie node/i;

interface ErrorLike {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly cause?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
  readonly retryable?: unknown;
  readonly code?: unknown;
}

function causes(error: unknown): ErrorLike[] {
  const chain: ErrorLike[] = [];
  let current: unknown = error;
  for (let depth = 0; typeof current === "object" && current !== null && depth < 8; depth += 1) {
    chain.push(current as ErrorLike);
    current = (current as ErrorLike).cause;
  }
  return chain;
}

function isTransientStatus(status: unknown): boolean {
  return typeof status === "number" && (status === 408 || status === 425 || status === 429 || status >= 500);
}

/**
 * True when `error`, or anything in its cause chain, is a network or service hiccup that a later
 * attempt can get past. A refusal (a revert, an access-list "no", an empty sponsor) is never
 * transient, even when a transient error appears deeper in its chain.
 */
export function isTransientError(error: unknown): boolean {
  const chain = causes(error);
  if (chain.length === 0) return false;
  if (chain.some((link) => typeof link.name === "string" && FINAL_ERROR_NAMES.has(link.name))) return false;

  return chain.some((link) => {
    if (link.retryable === true) return true;
    if (typeof link.name === "string" && TRANSIENT_ERROR_NAMES.has(link.name)) return true;
    if (isTransientStatus(link.status) || isTransientStatus(link.statusCode)) return true;
    // JSON-RPC: -32005 limit exceeded, -32603 internal error (a node's bad moment, not a revert).
    if (link.code === -32005 || link.code === -32603) return true;
    return typeof link.message === "string" && TRANSIENT_MESSAGES.test(link.message);
  });
}

/** A server's `Retry-After`, in milliseconds, when an error in the chain carries one in seconds. */
function retryAfterMs(error: unknown): number | undefined {
  for (const link of causes(error)) {
    const value = (link as { retryAfter?: unknown }).retryAfter;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value * 1000;
  }
  return undefined;
}
