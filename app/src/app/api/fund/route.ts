/**
 * POST /api/fund  { "address": "0x…" }
 *
 * Sends a small fixed amount of ETH from the sponsor account to a guest whose balance is below the
 * threshold. Answers as soon as the transfer is broadcast.
 *
 *   200 { "funded": true, "txHash": "0x…", "amountWei": "…" }
 *   200 { "funded": false, "reason": "BALANCE_SUFFICIENT", "balanceWei": "…" }
 *   4xx/5xx { "error": { "code": "…", "message": "…" } }
 */
import { clientIp } from "@/server/fundLimits";
import { FundError, fundGuest, trustedProxies } from "@/server/sponsor";

// The sponsor signs with a key and counts requests in memory: it needs one long-lived Node process.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 256;
const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(code: string, message: string, status: number): Response {
  return Response.json({ error: { code, message } }, { status, headers: NO_STORE });
}

async function readAddress(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new FundError("INVALID_REQUEST", "The request body is too large.");
  }
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null ? (body as { address?: unknown }).address : undefined;
  } catch {
    throw new FundError("INVALID_REQUEST", 'Send a JSON body of the form { "address": "0x…" }.');
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    // Browsers label every request with where it came from. Another site must not be able to spend
    // its visitors' allowance here; a request without the label (curl, a script) is let through.
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin" && site !== "none") {
      throw new FundError("CROSS_ORIGIN", "This endpoint only serves the app's own pages.");
    }

    const address = await readAddress(request);
    const ip = clientIp(request.headers.get("x-forwarded-for"), trustedProxies());
    return Response.json(await fundGuest(address, ip), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof FundError) {
      if (error.cause !== undefined) console.error(`[fund] ${error.code}`, error.cause);
      return errorResponse(error.code, error.message, error.status);
    }
    console.error("[fund] unexpected failure", error);
    return errorResponse("INTERNAL_ERROR", "The sponsor failed unexpectedly.", 500);
  }
}
