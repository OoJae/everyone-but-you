/**
 * The link preview of /verify/duel/[id]: a proven table's numbers, every seat's, read from its proof
 * transaction (lib/og/read.ts); any other table, or any failure to read it, gets the table's id and an
 * invitation to replay it. Never throws.
 */
import { parseTableId } from "../../../../lib/duel/invite.ts";
import { duelCardText } from "../../../../lib/og/cards.ts";
import { DuelImage, OG_CONTENT_TYPE, OG_SIZE, renderImage, SiteCard } from "../../../../lib/og/image.tsx";
import { readDuelCard } from "../../../../lib/og/read.ts";

export const alt = "A Duel table of Everyone But You, opened and replayed from the chain";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

/** A table's card turns from open to proven once, then never changes; proven cards are also kept in memory. */
export const revalidate = 60;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const id = parseTableId((await params).id);
  if (id === null) return renderImage(<SiteCard />);
  try {
    const card = await readDuelCard(id);
    return await renderImage(<DuelImage card={card} text={duelCardText(card)} />);
  } catch {
    return renderImage(<SiteCard />);
  }
}
