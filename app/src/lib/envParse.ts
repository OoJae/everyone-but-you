/**
 * Parsers for environment variables. Pure, so they can be unit tested and shared by the browser
 * bundle and the server. Every parser throws a message that names the variable: a bad value should
 * stop the build, not surface later as a confusing runtime failure.
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";

export type ChainMode = "sepolia" | "local";

/** Next.js inlines an unset `NEXT_PUBLIC_*` variable as an empty string, so empty means unset. */
function present(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function parseChainMode(raw: string | undefined): ChainMode {
  const value = present(raw);
  if (value === undefined || value === "sepolia") return "sepolia";
  if (value === "local") return "local";
  throw new Error(`NEXT_PUBLIC_CHAIN must be "sepolia" or "local", got "${value}".`);
}

function assertHttpUrl(name: string, value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} contains "${value}", which is not a URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} contains "${value}", which is not an http(s) URL.`);
  }
  return value;
}

/** A comma-separated list of http(s) URLs, in order of preference. */
export function parseUrlList(
  name: string,
  raw: string | undefined,
  fallback: readonly string[],
): readonly string[] {
  const urls = (present(raw) ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => assertHttpUrl(name, part));
  return urls.length > 0 ? urls : fallback;
}

export function parseUrl(name: string, raw: string | undefined, fallback: string): string {
  const value = present(raw);
  return value === undefined ? fallback : assertHttpUrl(name, value);
}

/** An http(s) URL, or undefined when the variable is unset or empty. */
export function parseOptionalUrl(name: string, raw: string | undefined): string | undefined {
  const value = present(raw);
  return value === undefined ? undefined : assertHttpUrl(name, value);
}

export function parseOptionalAddress(name: string, raw: string | undefined): Address | undefined {
  const value = present(raw);
  if (value === undefined) return undefined;
  if (!isAddress(value, { strict: false })) {
    throw new Error(`${name} is "${value}", which is not an address.`);
  }
  return getAddress(value);
}

/** A non-negative amount of wei written as a decimal integer. */
export function parseWei(name: string, raw: string | undefined, fallback: bigint): bigint {
  const value = present(raw);
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be a whole number of wei, got "${value}".`);
  }
  return BigInt(value);
}

export function parsePositiveInt(name: string, raw: string | undefined, fallback: number): number {
  const value = present(raw);
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${name} must be a positive whole number, got "${value}".`);
  }
  return Number(value);
}

/** A 32-byte private key, with or without the 0x prefix. The value never appears in an error. */
export function parseOptionalPrivateKey(name: string, raw: string | undefined): Hex | undefined {
  const value = present(raw);
  if (value === undefined) return undefined;
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(`${name} is set but is not a 32-byte hex private key.`);
  }
  return (value.startsWith("0x") ? value : `0x${value}`) as Hex;
}
