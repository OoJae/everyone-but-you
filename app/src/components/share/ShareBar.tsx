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

/** Small line icons for the two actions; decoration only, so the buttons' names stay their words. */
function ShareIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M8 10V2.5M5 5.2 8 2.2l3 3M3.5 8.5v4.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8.5" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M6.6 9.4 9.4 6.6M7.3 4.4l1.1-1.1a2.7 2.7 0 0 1 3.8 3.8l-1.1 1.1M8.7 11.6l-1.1 1.1a2.7 2.7 0 0 1-3.8-3.8l1.1-1.1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  );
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
        <a className={`btn btn--ghost ${styles.action}`} href={intent} target="_blank" rel="noopener noreferrer" onClick={onShare}>
          <ShareIcon />
          Share
        </a>
        <button type="button" className={`btn btn--ghost ${styles.action}`} onClick={() => void onCopy()}>
          {copied ? <CheckIcon /> : <LinkIcon />}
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
