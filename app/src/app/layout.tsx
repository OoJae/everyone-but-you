import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, JetBrains_Mono, Shantell_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { SiteFooter } from "../components/site/SiteFooter.tsx";
import { SiteNav } from "../components/site/SiteNav.tsx";
import "./globals.css";
import "../styles/night.css";
import "../styles/pages.css";

/** Headings: a soft old-style serif for the parlour. */
const display = Fraunces({
  subsets: ["latin"],
  axes: ["SOFT", "opsz"],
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
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#0a0e1a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${marker.variable} ${mono.variable}`}>
      <body>
        <SiteNav />
        <main id="main" className="site-main">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  );
}
