/**
 * The house seat (see src/server/house.ts).
 *
 *   GET  /api/house              { enabled, free, addresses }
 *   GET  /api/house?table=7      the same, plus { state } for that table
 *   POST /api/house { "table": "7" }
 *        202 { "address": "0x…" }  the house is taking the empty seat of two-seat table 7
 *        4xx/5xx { "error": { "code": "…", "message": "…" } }
 */
import { clientIp } from "@/server/fundLimits";
import { HouseError, houseStatus, houseTableState, inviteHouse } from "@/server/house";
import { trustedProxies } from "@/server/sponsor";

// The house signs with server keys and plays in the background: it needs one long-lived Node process.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 128;
const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(code: string, message: string, status: number): Response {
  return Response.json({ error: { code, message } }, { status, headers: NO_STORE });
}

function tableId(value: unknown): bigint | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (!/^[0-9]{1,12}$/.test(text)) return null;
  const id = BigInt(text);
  return id > 0n ? id : null;
}

export function GET(request: Request): Response {
  const status = houseStatus();
  const id = tableId(new URL(request.url).searchParams.get("table"));
  return Response.json({ ...status, state: id === null ? null : houseTableState(id) }, { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin" && site !== "none") {
      return errorResponse("CROSS_ORIGIN", "This endpoint only serves the app's own pages.", 403);
    }
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return errorResponse("INVALID_REQUEST", "The request body is too large.", 400);
    let id: bigint | null = null;
    try {
      const body: unknown = JSON.parse(text);
      id = typeof body === "object" && body !== null ? tableId((body as { table?: unknown }).table) : null;
    } catch {
      id = null;
    }
    if (id === null) return errorResponse("INVALID_REQUEST", 'Send a JSON body of the form { "table": "7" }.', 400);

    const ip = clientIp(request.headers.get("x-forwarded-for"), trustedProxies());
    const seat = await inviteHouse(id, ip);
    return Response.json(seat, { status: 202, headers: NO_STORE });
  } catch (error) {
    if (error instanceof HouseError) return errorResponse(error.code, error.message, error.status);
    console.error("[house] unexpected failure", error);
    return errorResponse("INTERNAL_ERROR", "The house failed unexpectedly.", 500);
  }
}
