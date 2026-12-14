import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

/**
 * The repository keeps one .env at its root, shared with the contracts. Only the variables the app
 * owns are taken from it, so the deployer key never enters the web server's environment. A value
 * already set (by the host, or by a .env file inside app/) wins.
 */
function loadRootEnv(): void {
  const path = resolve(process.cwd(), "..", ".env");
  if (!existsSync(path)) return;

  const isAppVariable = (name: string) =>
    name.startsWith("NEXT_PUBLIC_") || name.startsWith("FUND_") || name === "SPONSOR_PRIVATE_KEY" || name === "HOUSE_KEYS";

  for (const [name, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
    if (isAppVariable(name) && value !== undefined && process.env[name] === undefined) {
      process.env[name] = value;
    }
  }
}

loadRootEnv();

/**
 * Cross-origin isolation. It lets the encryption WASM use threads (SharedArrayBuffer), which only
 * changes how fast an input proof is built. Every cross-origin request the app makes (RPC nodes, the
 * relayer, the key bucket) is a CORS fetch, which these headers allow. A future cross-origin image,
 * font or iframe would need CORS or a Cross-Origin-Resource-Policy header to load.
 */
const ISOLATION_HEADERS = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];

/**
 * The rules engine lives outside the app, in packages/rules, and is imported as `@rules` (see
 * tsconfig.json). The bundler's root is the repository so it may compile that file.
 */
const REPO_ROOT = resolve(process.cwd(), "..");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  turbopack: { root: REPO_ROOT },
  // The house seat (src/server/house.ts) encrypts and decrypts on the server with the SDK's Node
  // build, which loads its WASM from its own folder: it must stay a plain require, not a bundle.
  serverExternalPackages: ["@zama-fhe/relayer-sdk"],
  outputFileTracingRoot: REPO_ROOT,
  async headers() {
    return [{ source: "/:path*", headers: ISOLATION_HEADERS }];
  },
};

export default nextConfig;
