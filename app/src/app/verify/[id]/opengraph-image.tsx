/**
 * The link preview of /verify/[id]: a proven night's number, call and payout, read from its proof
 * transaction (lib/og/read.ts); any other night, or any failure to read it, gets the night's id and an
 * invitation to replay it. Never throws.
 */
import { parseNightId } from "../../../lib/night/ids.ts";
import { nightCardText } from "../../../lib/og/cards.ts";
import { NightImage, OG_CONTENT_TYPE, OG_SIZE, renderImage, SiteCard } from "../../../lib/og/image.tsx";
import { readNightCard } from "../../../lib/og/read.ts";

export const alt = "A night of Everyone But You, opened and replayed from the chain";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

/** A night's card turns from open to proven once, then never changes; proven cards are also kept in memory. */
export const revalidate = 60;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const id = parseNightId((await params).id);
  if (id === null) return renderImage(<SiteCard />);
  try {
    const card = await readNightCard(id);
    return await renderImage(<NightImage card={card} text={nightCardText(card)} />);
  } catch {
    return renderImage(<SiteCard />);
  }
}
