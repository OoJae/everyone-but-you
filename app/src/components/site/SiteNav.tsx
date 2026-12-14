"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/night", label: "Play" },
  { href: "/duel", label: "Duel" },
  { href: "/rules", label: "Rules" },
  { href: "/verify", label: "Verify" },
  { href: "/stats", label: "Stats" },
  { href: "/judges", label: "For judges" },
] as const;

export function SiteNav() {
  const path = usePathname();
  return (
    <header className="site-nav">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Link href="/" className="site-nav__brand" aria-label="Everyone But You, home">
        <BrandMark />
        <span>Everyone But You</span>
      </Link>
      <nav aria-label="Main">
        <ul className="site-nav__links">
          {LINKS.map((link) => {
            const active = path === link.href || path.startsWith(`${link.href}/`);
            return (
              <li key={link.href}>
                <Link href={link.href} aria-current={active ? "page" : undefined}>
                  {link.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </header>
  );
}

/** A note with its back to you: the mark of the game. */
export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="5" y="6" width="22" height="20" rx="2" fill="#efe3c4" transform="rotate(-6 16 16)" />
      <circle cx="16" cy="16.5" r="5.2" fill="#9e2b25" />
      <path d="M12.6 16.6q3.4 2.6 6.8 0" stroke="#f0b4a4" strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}
