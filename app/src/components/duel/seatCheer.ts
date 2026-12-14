/** The call stamp for this seat at the flip, from the opened table and the rules engine's settlement. */
import { DUEL, type DuelSettlement } from "@rules/duel";
import { duelCheer, type Cheer } from "../../lib/cheer.ts";
import type { DuelSnapshot } from "../../lib/duel/types.ts";
import { seatName, unit } from "./cast.ts";

export function seatCheer(snapshot: DuelSnapshot, settlement: DuelSettlement | null): Cheer | null {
  const me = snapshot.me;
  const flip = snapshot.flip;
  if (me === null || flip === null || settlement === null) return null;
  const share = settlement.call.shares[me] ?? 0;
  return duelCheer({
    seat: me,
    number: flip.table.numbers[me] ?? 0,
    call: flip.table.plays[DUEL.lapCount - 1]?.[me]?.call ?? null,
    winners: settlement.call.winners,
    shares: settlement.call.shares,
    unit: unit(snapshot.facts, share),
    others: settlement.call.winners.filter((seat) => seat !== me).map((seat) => seatName(snapshot, seat)),
  });
}
