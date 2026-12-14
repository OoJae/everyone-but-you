import type { MetadataRoute } from "next";

/** Lets a phone keep the game on its home screen, under the mark, in the room's own dark. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Everyone But You",
    short_name: "Everyone But You",
    description: "An onchain game where everyone can read your number but you. On Sepolia.",
    start_url: "/",
    display: "standalone",
    background_color: "#07090f",
    theme_color: "#07090f",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      // The mark sits inside the middle 66%, so the same files are safe to crop as maskable icons.
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
