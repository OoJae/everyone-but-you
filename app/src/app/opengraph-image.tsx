/**
 * The site's link preview: every page without its own (the per-game verify pages have theirs). Built
 * once at build time from local fonts; no network.
 */
import { OG_CONTENT_TYPE, OG_SIZE, renderImage, SiteCard } from "../lib/og/image.tsx";

export const alt = "Everyone But You: everyone can read your number, everyone but you. On Sepolia, encrypted with FHE.";
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default function Image() {
  return renderImage(<SiteCard />);
}
