/**
 * The one network the app talks to, and the read client every screen shares.
 *
 * Sepolia reads go through a failover transport: each endpoint is tried in order and the next one
 * takes over when a request fails for a reason other than a revert. A whole pass that fails is
 * retried with backoff before the error reaches the caller.
 */
import {
  createPublicClient,
  fallback,
  http,
  type Chain,
  type PublicClient,
  type Transport,
} from "viem";
import { hardhat, sepolia } from "viem/chains";
import { env } from "./env.ts";

/** How long one endpoint gets to answer before the next one is tried. */
const RPC_TIMEOUT_MS = 10_000;

export const isLocal = env.chainMode === "local";

export const rpcUrls: readonly string[] = isLocal ? [env.localRpcUrl] : env.sepoliaRpcUrls;

export const chain: Chain = {
  ...(isLocal ? hardhat : sepolia),
  rpcUrls: { default: { http: rpcUrls } },
};

/** A new transport over the configured endpoints. Clients do not share transport instances. */
export function createTransport(): Transport {
  const endpoints = rpcUrls.map((url) => http(url, { timeout: RPC_TIMEOUT_MS }));
  const [only] = endpoints;
  if (endpoints.length === 1 && only !== undefined) return only;
  return fallback(endpoints, { retryCount: 2, retryDelay: 400 });
}

export type AppPublicClient = PublicClient<Transport, Chain>;

/** Shared read client. Sepolia produces a block every 12 seconds; a local node mines on demand. */
export const publicClient: AppPublicClient = createPublicClient({
  chain,
  transport: createTransport(),
  pollingInterval: isLocal ? 250 : 2_000,
});

/** Link to a transaction on the block explorer, when the network has one. */
export function explorerTxUrl(hash: string): string | undefined {
  const base = chain.blockExplorers?.default.url;
  return isLocal || base === undefined ? undefined : `${base}/tx/${hash}`;
}

/** Link to an account or contract on the block explorer, when the network has one. */
export function explorerAddressUrl(address: string): string | undefined {
  const base = chain.blockExplorers?.default.url;
  return isLocal || base === undefined ? undefined : `${base}/address/${address}`;
}
