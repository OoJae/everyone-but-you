/**
 * The link-preview images (1200 x 630), drawn in the site's own look: the parlour's ink-blue night with
 * a candle glow, cream paper notes with the number written in marker, Fraunces headings and Inter text.
 *
 * Server only: the fonts are read from app/assets/fonts once per process and nothing is fetched over the
 * network while an image renders. Every glyph used here is in those fonts' Latin subsets (no arrows,
 * check marks or emoji), so the renderer never goes looking for a fallback font online. If the fonts
 * cannot be read, the images still render in the renderer's built-in font.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import type { CardText, DuelCard, NightCard } from "./cards.ts";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_CONTENT_TYPE = "image/png";

/** The site's tokens (globals.css), as plain values. */
const C = {
  ink: "#0a0e1a",
  cream: "#f2e8d0",
  paper: "#efe3c4",
  paper2: "#e3d3ad",
  paperInk: "#1d1a22",
  gold: "#e3b456",
  goldHi: "#f6d58a",
  moss: "#8fcf9f",
  text: "#ece4d0",
  dim: "#b4ad99",
  line: "rgba(227, 180, 86, 0.18)",
} as const;

type OgFont = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]>[number];

let fonts: Promise<OgFont[]> | null = null;

/** The site's fonts, static Latin subsets (OFL, see app/assets/fonts). Empty when they cannot be read. */
function loadFonts(): Promise<OgFont[]> {
  // Literal paths, so the bundler's file tracing can see exactly which files are read.
  fonts ??= Promise.all([
    readFile(join(process.cwd(), "assets/fonts/fraunces-latin-600-normal.woff")).then(
      (data): OgFont => ({ name: "Fraunces", data, weight: 600, style: "normal" }),
    ),
    readFile(join(process.cwd(), "assets/fonts/shantell-sans-latin-800-normal.woff")).then(
      (data): OgFont => ({ name: "Shantell Sans", data, weight: 800, style: "normal" }),
    ),
    readFile(join(process.cwd(), "assets/fonts/inter-latin-400-normal.woff")).then(
      (data): OgFont => ({ name: "Inter", data, weight: 400, style: "normal" }),
    ),
    readFile(join(process.cwd(), "assets/fonts/inter-latin-600-normal.woff")).then(
      (data): OgFont => ({ name: "Inter", data, weight: 600, style: "normal" }),
    ),
  ]).catch(() => []);
  return fonts;
}

/** Renders a card at the preview size with the site's fonts. */
export async function renderImage(card: ReactElement): Promise<ImageResponse> {
  const loaded = await loadFonts();
  return new ImageResponse(card, { ...OG_SIZE, fonts: loaded.length > 0 ? loaded : undefined });
}

// The renderer lays out flexbox only: every element with more than one child is a flex container, and
// pieces are plain elements, never fragments (a fragment would be laid out as a row of its own).

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function Frame({ notes, children }: { notes: ReactNode; children: ReactNode }) {
  return (
    <div
      style={{
        width: OG_SIZE.width,
        height: OG_SIZE.height,
        display: "flex",
        padding: 28,
        backgroundColor: C.ink,
        backgroundImage:
          "radial-gradient(circle at 24% 0%, rgba(227, 180, 86, 0.17) 0%, rgba(10, 14, 26, 0) 52%), radial-gradient(circle at 100% 100%, rgba(80, 100, 170, 0.16) 0%, rgba(10, 14, 26, 0) 50%)",
        fontFamily: "Inter",
        color: C.text,
      }}
    >
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          gap: 48,
          padding: "40px 60px 40px 48px",
          border: `2px solid ${C.line}`,
          borderRadius: 28,
        }}
      >
        <div style={{ width: 380, height: "100%", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          {notes}
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center" }}>{children}</div>
      </div>
    </div>
  );
}

/** A cream paper note with a strip of tape, like the ones on the table. 5:4, as on the site. */
function Note({ width, tilt, children }: { width: number; tilt: number; children: ReactNode }) {
  const height = Math.round(width * 0.8);
  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 4,
        backgroundColor: C.paper,
        backgroundImage: `linear-gradient(170deg, ${C.paper}, ${C.paper2})`,
        boxShadow: "0 28px 50px rgba(0, 0, 0, 0.55)",
        transform: `rotate(${tilt}deg)`,
        color: C.paperInk,
      }}
    >
      <div
        style={{
          position: "absolute",
          top: -Math.round(height * 0.09),
          left: Math.round(width * 0.3),
          width: Math.round(width * 0.4),
          height: Math.round(height * 0.2),
          backgroundColor: "rgba(240, 232, 205, 0.62)",
          boxShadow: "0 2px 4px rgba(0, 0, 0, 0.25)",
          transform: "rotate(-3deg)",
        }}
      />
      {children}
    </div>
  );
}

/** A number written on a note in marker, shown 1 to 64. */
function Numeral({ value, size }: { value: number; size: number }) {
  return (
    <div style={{ display: "flex", fontFamily: "Shantell Sans", fontWeight: 800, fontSize: size, lineHeight: 1, letterSpacing: -2, transform: "rotate(-2deg)" }}>
      {String(value)}
    </div>
  );
}

const WAX_SEAL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><radialGradient id="w" cx="0.4" cy="0.35" r="0.7"><stop offset="0" stop-color="#c8443a"/><stop offset="0.7" stop-color="#8e221d"/><stop offset="1" stop-color="#5e1411"/></radialGradient></defs><path d="M32 3c5 0 6 4 10 5s8 -1 10 3s-1 7 1 11s6 5 5 10s-5 5 -6 9s2 8 -2 11s-7 0 -11 2s-4 7 -9 7s-6 -5 -10 -6s-8 2 -10 -2s1 -7 -1 -11s-7 -4 -6 -9s5 -6 6 -10s-3 -8 1 -11s7 1 11 -1s5 -8 11 -8Z" fill="url(#w)"/><circle cx="32" cy="32" r="17" fill="none" stroke="#5e1411" stroke-width="2" opacity="0.7"/><path d="M21 32q11 9 22 0" stroke="#f0b4a4" stroke-width="2.4" fill="none" stroke-linecap="round" opacity="0.85"/><path d="M24 36l-3 4M32 39v5M40 36l3 4" stroke="#f0b4a4" stroke-width="2" stroke-linecap="round" opacity="0.85"/></svg>';

const WAX_SEAL_SRC = `data:image/svg+xml;utf8,${encodeURIComponent(WAX_SEAL_SVG)}`;

/** The back of the player's note: sealed, readable by everyone but its wearer. */
function SealedNote({ width, tilt }: { width: number; tilt: number }) {
  const seal = Math.round(width * 0.3);
  return (
    <Note width={width} tilt={tilt}>
      <img src={WAX_SEAL_SRC} width={seal} height={seal} alt="" />
      <div style={{ display: "flex", marginTop: Math.round(width * 0.05), fontSize: Math.round(width * 0.05), color: "#5a5048" }}>
        Everyone can read this side but you.
      </div>
    </Note>
  );
}

function Eyebrow({ children }: { children: string }) {
  return (
    <div style={{ display: "flex", fontSize: 19, fontWeight: 600, letterSpacing: 2, textTransform: "uppercase", color: C.gold, marginBottom: 14 }}>
      {children}
    </div>
  );
}

/** One line per string. */
function Title({ lines, size = 104 }: { lines: readonly string[]; size?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", fontFamily: "Fraunces", fontWeight: 600, fontSize: size, lineHeight: 1.02, letterSpacing: -1.5, color: C.cream }}>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}

function Line({ children, style }: { children: string; style?: CSSProperties }) {
  return <div style={{ display: "flex", fontSize: 36, lineHeight: 1.3, color: C.text, ...style }}>{children}</div>;
}

/** Facts separated by dots, wrapping between facts and never inside one; a dot ends its line. */
function Facts({ facts }: { facts: readonly string[] }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", columnGap: 14, rowGap: 2, fontSize: 34, lineHeight: 1.3, color: C.text, marginTop: 22 }}>
      {facts.map((fact, index) => (
        <div key={fact} style={{ display: "flex", gap: 14 }}>
          <span>{fact}</span>
          {index < facts.length - 1 && <span style={{ color: C.gold }}>·</span>}
        </div>
      ))}
    </div>
  );
}

function Foot({ children, proven }: { children: string; proven: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 34, fontSize: 26, fontWeight: proven ? 600 : 400, color: proven ? C.moss : C.dim }}>
      <div style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: proven ? C.moss : C.gold }} />
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

/** The site's card: the rule in one line, with a note that everyone but its wearer can read. */
export function SiteCard() {
  return (
    <Frame
      notes={
        <Note width={360} tilt={-4}>
          <Numeral value={43} size={180} />
        </Note>
      }
    >
      <Eyebrow>A late-night game of encrypted state</Eyebrow>
      <Title size={92} lines={["Everyone", "But You"]} />
      <Line style={{ marginTop: 26 }}>Everyone can read your number.</Line>
      <Line style={{ fontFamily: "Fraunces", fontWeight: 600, fontSize: 42, color: C.goldHi }}>Everyone but you.</Line>
      <Foot proven={false}>On Sepolia · encrypted with FHE</Foot>
    </Frame>
  );
}

function GameCopy({ eyebrow, text, proven }: { eyebrow: string; text: CardText; proven: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <Title lines={[text.title]} />
      {text.facts.length > 0 ? <Facts facts={text.facts} /> : <Line style={{ marginTop: 22 }}>{text.foot}</Line>}
      {text.note !== null && <Line style={{ marginTop: 10, fontFamily: "Fraunces", fontWeight: 600, fontSize: 32, color: C.goldHi }}>{text.note}</Line>}
      <Foot proven={proven}>{proven ? text.foot : "On Sepolia · encrypted with FHE"}</Foot>
    </div>
  );
}

/** A night: the number the player wore, the call and the payout once proven; sealed otherwise. */
export function NightImage({ card, text }: { card: NightCard; text: CardText }) {
  const notes =
    card.kind === "proven" ? (
      <Note width={360} tilt={-4}>
        <Numeral value={card.wore + 1} size={180} />
      </Note>
    ) : (
      <SealedNote width={360} tilt={-4} />
    );
  return (
    <Frame notes={notes}>
      <GameCopy eyebrow="Everyone But You · the Night" text={text} proven={card.kind === "proven"} />
    </Frame>
  );
}

const TILTS = [-5, 4, 3, -3] as const;

/** A table: every seat's number on its own note once proven; one sealed note otherwise. */
export function DuelImage({ card, text }: { card: DuelCard; text: CardText }) {
  let notes: ReactNode;
  if (card.kind === "proven") {
    const width = card.numbers.length <= 2 ? 168 : 150;
    notes = (
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", columnGap: 26, rowGap: 34 }}>
        {card.numbers.map((raw, seat) => (
          <div key={seat} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
            <Note width={width} tilt={TILTS[seat % TILTS.length] ?? 0}>
              <Numeral value={raw + 1} size={Math.round(width * 0.5)} />
            </Note>
            <div style={{ display: "flex", fontSize: 22, color: C.dim }}>seat {seat + 1}</div>
          </div>
        ))}
      </div>
    );
  } else {
    notes = <SealedNote width={360} tilt={-4} />;
  }
  return (
    <Frame notes={notes}>
      <GameCopy eyebrow="Everyone But You · the Duel" text={text} proven={card.kind === "proven"} />
    </Frame>
  );
}
