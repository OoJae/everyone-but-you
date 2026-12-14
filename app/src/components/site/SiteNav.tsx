"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Mark } from "../brand/Mark.tsx";
import { Wordmark } from "../brand/Wordmark.tsx";

/** `short` replaces the label on a phone, so the links fit on one line. */
const LINKS: readonly { href: string; label: string; short?: string }[] = [
  { href: "/night", label: "Play" },
  { href: "/duel", label: "Duel" },
  { href: "/rules", label: "Rules" },
  { href: "/verify", label: "Verify" },
  { href: "/stats", label: "Stats" },
  { href: "/judges", label: "For judges", short: "Judges" },
];

interface Bar {
  readonly x: number;
  readonly w: number;
}

export function SiteNav() {
  const path = usePathname();
  const list = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<Bar | null>(null);

  const activeHref = LINKS.find((link) => path === link.href || path.startsWith(`${link.href}/`))?.href ?? null;

  /** Moves the candle line under a link, or hides it when no link is current. */
  const moveTo = useCallback((href: string | null) => {
    const anchor = href === null ? null : list.current?.querySelector<HTMLAnchorElement>(`a[data-href="${href}"]`);
    if (anchor === null || anchor === undefined) {
      setBar(null);
      return;
    }
    setBar({ x: anchor.offsetLeft + 6, w: Math.max(anchor.offsetWidth - 12, 8) });
  }, []);

  useLayoutEffect(() => {
    moveTo(activeHref);
    const onResize = () => moveTo(activeHref);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [activeHref, moveTo]);

  return (
    <header className="site-nav">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Link href="/" className="site-nav__brand" aria-label="Everyone But You, home">
        <BrandMark />
        <Wordmark />
      </Link>
      <nav aria-label="Main">
        <div className="site-nav__track" ref={list} onPointerLeave={() => moveTo(activeHref)}>
          <ul className="site-nav__links">
            {LINKS.map((link) => {
              const active = link.href === activeHref;
              return (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    data-href={link.href}
                    aria-current={active ? "page" : undefined}
                    onPointerEnter={() => moveTo(link.href)}
                    onFocus={() => moveTo(link.href)}
                    onBlur={() => moveTo(activeHref)}
                  >
                    {link.short === undefined ? (
                      link.label
                    ) : (
                      <>
                        <span className="site-nav__long">{link.label}</span>
                        <span className="site-nav__short">{link.short}</span>
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          <span
            className="site-nav__bar"
            aria-hidden="true"
            style={{
              opacity: bar === null ? 0 : 1,
              transform: bar === null ? "translateX(0) scaleX(0)" : `translateX(${bar.x}px) scaleX(${bar.w})`,
            }}
          />
        </div>
      </nav>
    </header>
  );
}

/** The mark of the game: your own note, from the only side you ever see. */
export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return <Mark className={className} uid="nav-mark" />;
}
