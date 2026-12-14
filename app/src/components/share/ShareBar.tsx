"use client";

/**
 * Share a finished game: Share (the phone's share sheet, or X's compose window on a computer), Copy link,
 * and a way into the other game. Rendered only once the game is over and its numbers are open. The link
 * is the game's verify page on chain, or the practice page; lib/share.ts writes the words.
 */
import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { env } from "../../lib/env.ts";
import { shareMessage, xIntentUrl, type SharedGame, type ShareMessage } from "../../lib/share.ts";
import styles from "./share.module.css";

/** The site's public origin; a local chain's games only exist on this machine, so they link here. */
function shareOrigin(): string {
  if (env.chainMode === "local" && typeof window !== "undefined") return window.location.origin;
  return env.siteUrl;
}

/** The system share sheet, on phones and tablets only: on a computer, X's compose window is the better default. */
function nativeShare(message: ShareMessage): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  if (typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: coarse)").matches) return false;
  const data = { text: message.text, url: message.url };
  return typeof navigator.canShare !== "function" || navigator.canShare(data);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API (an http page) or no permission: fall back to a selection.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

export function ShareBar({ game }: { game: SharedGame }) {
  const message = shareMessage(game, shareOrigin());
  const intent = xIntentUrl(message);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const onShare = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!nativeShare(message)) return; // The link opens X's compose window in a new tab.
    event.preventDefault();
    navigator.share({ text: message.text, url: message.url }).catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      setStatus("Could not open the share sheet. Copy the link instead.");
    });
  };

  const onCopy = async () => {
    const ok = await copyText(message.url);
    if (timer.current !== null) clearTimeout(timer.current);
    if (ok) {
      setCopied(true);
      setStatus("Link copied.");
      timer.current = setTimeout(() => {
        setCopied(false);
        setStatus("");
      }, 2_000);
    } else {
      setStatus(`Could not copy. The link: ${message.url}`);
    }
  };

  const other = game.kind === "night" ? { href: "/duel", label: "Try the Duel" } : { href: "/night", label: "Try the Night" };

  return (
    <div className={styles.bar}>
      <div className={styles.row}>
        <a className="btn btn--ghost" href={intent} target="_blank" rel="noopener noreferrer" onClick={onShare}>
          Share
        </a>
        <button type="button" className="btn btn--ghost" onClick={() => void onCopy()}>
          {copied ? "Copied" : "Copy link"}
        </button>
        <Link className={`link ${styles.other}`} href={other.href}>
          {other.label}
        </Link>
      </div>
      <p className={styles.status} role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
