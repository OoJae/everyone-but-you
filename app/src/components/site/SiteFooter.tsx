import Link from "next/link";
import { Mark } from "../brand/Mark.tsx";
import { Wordmark } from "../brand/Wordmark.tsx";

/** The footer on every page, with the disclaimer the program requires, verbatim. */

export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk.";

/** The public repository, when NEXT_PUBLIC_REPO_URL is set to an http(s) URL. */
export function repoUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_REPO_URL?.trim();
  if (raw === undefined || raw === "") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? raw.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

const LINKS: readonly { href: string; label: string }[] = [
  { href: "/rules", label: "Rules" },
  { href: "/verify", label: "Verify a night" },
  { href: "/verify/duel", label: "Verify a duel" },
  { href: "/break-it", label: "Try to break it" },
  { href: "/brand", label: "Brand" },
];

export function SiteFooter() {
  const repo = repoUrl();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div>
          <p className="site-footer__brand">
            <Mark className="brand-mark" uid="footer-mark" />
            <Wordmark />
          </p>
          <p className="site-footer__disclaimer">{DISCLAIMER}</p>
          <p className="site-footer__meta">
            An onchain game on fully homomorphic encryption, on Sepolia testnet. Test tokens only.
          </p>
        </div>
        <nav aria-label="Footer">
          <ul className="site-footer__links">
            {LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href}>{link.label}</Link>
              </li>
            ))}
            {repo !== null && (
              <li>
                <a href={repo} target="_blank" rel="noreferrer">
                  Source code
                </a>
              </li>
            )}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
