import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, JetBrains_Mono, Shantell_Sans } from "next/font/google";
import { ViewTransition, type ReactNode } from "react";
import { Press } from "../components/brand/Press.tsx";
import { SiteFooter } from "../components/site/SiteFooter.tsx";
import { SiteNav } from "../components/site/SiteNav.tsx";
import { env } from "../lib/env.ts";
import "./globals.css";
import "../styles/brand.css";
import "../styles/night.css";
import "../styles/pages.css";

/**
 * The parlour's voice, for headings: a soft old-style serif, variable in weight, optical size, softness
 * and wonk. Display sizes set it light and soft; "but you" takes the wonky italic.
 */
const display = Fraunces({
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["SOFT", "opsz", "WONK"],
  variable: "--font-display",
  display: "swap",
});

/** Body and controls. */
const sans = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

/** The numbers written on the notes: hand-drawn, but every digit unmistakable (a 5 never reads as an S). */
const marker = Shantell_Sans({ subsets: ["latin"], weight: "800", variable: "--font-marker", display: "swap" });

/** Ciphertext handles and addresses. */
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: {
    default: "Everyone But You",
    template: "%s · Everyone But You",
  },
  description:
    "A late-night game on encrypted state: you wear a number every ghost at the table can read, except you. Read it in their nerve, stake on it, name it. On Sepolia.",
  applicationName: "Everyone But You",
    /** Makes the preview images' URLs absolute, as Open Graph requires. */
  metadataBase: new URL(env.siteUrl),
  /*
   * og:title and og:description are left to each page: Next.js fills them from the page's own title
   * (through the template above) and description, so /verify/3 unfurls as "Verify night #3 · Everyone But
   * You" and the home page as "Everyone But You" with the description above. Setting them here would
   * pin every page's preview to the home page's words. The images come from the opengraph-image files.
   */
  openGraph: {
    type: "website",
    siteName: "Everyone But You",
    locale: "en_US",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: "#07090f",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${marker.variable} ${mono.variable}`}>
      <body>
        <SiteNav />
        <main id="main" className="site-main">
          {/* Every page change runs one transition: the old page lifts away, the new one rises (globals.css). */}
          <ViewTransition default="page">
            <div className="page-swap">{children}</div>
          </ViewTransition>
        </main>
        <SiteFooter />
        <Press />
      </body>
    </html>
  );
}
