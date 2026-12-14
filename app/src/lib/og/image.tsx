/**
 * The link-preview images (1200 x 630), drawn in the brand (docs/BRAND.md): one lit object in a dark room.
 * Lampblack, a candle glow behind a cream paper note with its number in marker, the lockup at the top,
 * light Fraunces for the title, JetBrains Mono for the chain's facts and Inter for the rest.
 *
 * Server only: the fonts are read from app/assets/fonts once per process and nothing is fetched over the
 * network while an image renders. Every glyph used here is in those fonts' Latin subsets (no arrows,
 * check marks or emoji), so the renderer never goes looking for a fallback font online. If the fonts
 * cannot be read, the images still render in the renderer's built-in font.
 *
 * The renderer reads static fonts only, so the Fraunces and JetBrains Mono files here are static
 * instances of the site's variable fonts, cut by scripts/brand-assets.py; the wordmark is outlined by the
 * same script (./brand.ts), since its wonky italic is a setting no static file carries.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { EYE_LASHES, EYE_LID, SEAL_PATH } from "../../components/brand/Mark.tsx";
import { WORDMARK } from "./brand.ts";
import type { CardText, DuelCard, NightCard } from "./cards.ts";

export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_CONTENT_TYPE = "image/png";

/** The brand's tokens (globals.css), as plain values. */
const C = {
  lampblack: "#07090f",
  cream: "#f2e8d0",
  paper: "#efe3c4",
  paper2: "#e3d3ad",
  paperInk: "#1d1a22",
  candle: "#e3b456",
  candleHi: "#f6d58a",
  moss: "#8fcf9f",
  text: "#ece4d0",
  dim: "#a39c8a",
} as const;

type OgFont = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]>[number];

let fonts: Promise<OgFont[]> | null = null;

/** The site's fonts, static Latin subsets (OFL, see app/assets/fonts). Empty when they cannot be read. */
function loadFonts(): Promise<OgFont[]> {
  // Literal paths, so the bundler's file tracing can see exactly which files are read.
  fonts ??= Promise.all([
    readFile(join(process.cwd(), "assets/fonts/fraunces-og-light-normal.woff")).then(
      (data): OgFont => ({ name: "Fraunces", data, weight: 300, style: "normal" }),
    ),
    readFile(join(process.cwd(), "assets/fonts/fraunces-og-light-italic.woff")).then(
      (data): OgFont => ({ name: "Fraunces", data, weight: 300, style: "italic" }),
    ),
    readFile(join(process.cwd(), "assets/fonts/jetbrains-mono-og-500.woff")).then(
      (data): OgFont => ({ name: "JetBrains Mono", data, weight: 500, style: "normal" }),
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
// The brand's drawings, as images
// ---------------------------------------------------------------------------

const svgSrc = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const SEAL_DEFS =
  '<radialGradient id="w" cx="0.4" cy="0.35" r="0.72"><stop offset="0" stop-color="#c8443a"/><stop offset="0.7" stop-color="#8e221d"/><stop offset="1" stop-color="#5e1411"/></radialGradient>';
const SEAL_BODY = `<path d="${SEAL_PATH}" fill="url(#w)"/><circle cx="32" cy="32" r="17" fill="none" stroke="#5e1411" stroke-width="2" opacity="0.7"/><g stroke="#f3c1b2" fill="none" stroke-linecap="round"><path d="${EYE_LID}" stroke-width="3.4"/><path d="${EYE_LASHES}" stroke-width="2.8"/></g>`;

/** The wax seal with the closed eye: the back of the player's note. */
const SEAL_SRC = svgSrc(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${SEAL_DEFS}</defs>${SEAL_BODY}</svg>`);

/** The mark (components/brand/Mark.tsx): the note from behind, sealed. */
const MARK_SRC = svgSrc(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${SEAL_DEFS}<linearGradient id="p" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#f6ecd2"/><stop offset="1" stop-color="#dfcda4"/></linearGradient></defs><g transform="rotate(-6 32 33)"><rect x="9" y="13" width="46" height="40" rx="2.5" fill="url(#p)"/><path d="M55 41.5V53H44.2Z" fill="#c9b78c" opacity="0.55"/></g><g transform="translate(32 33) scale(0.42) translate(-32 -32)">${SEAL_BODY}</g></svg>`,
);

/** The wordmark, outlined: "Everyone" in cream, "but you" in the candle. */
const WORDMARK_SRC = svgSrc(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WORDMARK.width} ${WORDMARK.height}"><g transform="translate(${WORDMARK.offset[0]} ${WORDMARK.offset[1]})"><path fill="${C.cream}" d="${WORDMARK.everyone}"/><path fill="${C.candleHi}" d="${WORDMARK.butYou}"/></g></svg>`,
);

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function Lockup() {
  const height = 30;
  return (
    <div style={{ position: "absolute", top: 44, left: 56, display: "flex", alignItems: "center", gap: 14 }}>
      <img src={MARK_SRC} width={50} height={50} alt="" />
      <img src={WORDMARK_SRC} height={height} width={Math.round((height * WORDMARK.width) / WORDMARK.height)} alt="" />
    </div>
  );
}

function Frame({ notes, children }: { notes: ReactNode; children: ReactNode }) {
  return (
    <div
      style={{
        position: "relative",
        width: OG_SIZE.width,
        height: OG_SIZE.height,
        display: "flex",
        backgroundColor: C.lampblack,
        backgroundImage:
          "radial-gradient(circle at 22% 56%, rgba(227, 180, 86, 0.24) 0%, rgba(227, 180, 86, 0.06) 26%, rgba(7, 9, 15, 0) 50%), radial-gradient(circle at 100% 0%, rgba(31, 74, 58, 0.32) 0%, rgba(7, 9, 15, 0) 44%)",
        fontFamily: "Inter",
        color: C.text,
      }}
    >
      <Lockup />
      <div style={{ width: 500, height: "100%", display: "flex", alignItems: "center", justifyContent: "center", paddingTop: 50, flexShrink: 0 }}>
        {notes}
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "70px 72px 40px 8px" }}>{children}</div>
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
        backgroundImage: `linear-gradient(168deg, #f6ecd2, ${C.paper2})`,
        boxShadow: "0 34px 60px rgba(0, 0, 0, 0.7)",
        transform: `rotate(${tilt}deg)`,
        color: C.paperInk,
      }}
    >
      <div
        style={{
          position: "absolute",
          top: -Math.round(height * 0.08),
          left: Math.round(width * 0.32),
          width: Math.round(width * 0.36),
          height: Math.round(height * 0.16),
          backgroundImage: "linear-gradient(180deg, rgba(246, 239, 216, 0.9), rgba(226, 214, 180, 0.8))",
          boxShadow: "0 1px 3px rgba(0, 0, 0, 0.25)",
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

/** The back of the player's note: sealed, readable by everyone but its wearer. */
function SealedNote({ width, tilt }: { width: number; tilt: number }) {
  const seal = Math.round(width * 0.3);
  return (
    <Note width={width} tilt={tilt}>
      <img src={SEAL_SRC} width={seal} height={seal} alt="" />
      <div
        style={{
          display: "flex",
          marginTop: Math.round(width * 0.05),
          fontFamily: "Fraunces",
          fontStyle: "italic",
          fontWeight: 300,
          fontSize: Math.round(width * 0.062),
          color: "#3a3329",
        }}
      >
        Everyone can read this side but you.
      </div>
    </Note>
  );
}

/** The chain's voice: mono capitals, tracked out. */
function Eyebrow({ children, color = C.candle }: { children: string; color?: string }) {
  return (
    <div style={{ display: "flex", fontFamily: "JetBrains Mono", fontWeight: 500, fontSize: 19, letterSpacing: 3, textTransform: "uppercase", color, marginBottom: 18 }}>
      {children}
    </div>
  );
}

/** One line per string; an italic line is lit by the candle. */
function Title({ lines, italic, size = 120 }: { lines: readonly string[]; italic?: string; size?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", fontFamily: "Fraunces", fontWeight: 300, fontSize: size, lineHeight: 1.0, letterSpacing: -size * 0.025, color: C.cream }}>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {italic !== undefined && <span style={{ fontStyle: "italic", color: C.candleHi }}>{italic}</span>}
    </div>
  );
}

function Line({ children, style }: { children: string; style?: CSSProperties }) {
  return <div style={{ display: "flex", fontSize: 34, lineHeight: 1.3, color: C.text, ...style }}>{children}</div>;
}

/** Facts separated by dots, wrapping between facts and never inside one; a dot ends its line. */
function Facts({ facts }: { facts: readonly string[] }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", columnGap: 14, rowGap: 2, fontSize: 32, lineHeight: 1.3, color: C.text, marginTop: 24 }}>
      {facts.map((fact, index) => (
        <div key={fact} style={{ display: "flex", gap: 14 }}>
          <span>{fact}</span>
          {index < facts.length - 1 && <span style={{ color: C.candle }}>·</span>}
        </div>
      ))}
    </div>
  );
}

function Foot({ children, proven }: { children: string; proven: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        marginTop: 34,
        fontFamily: "JetBrains Mono",
        fontWeight: 500,
        fontSize: 19,
        letterSpacing: 2.5,
        textTransform: "uppercase",
        color: proven ? C.moss : C.dim,
      }}
    >
      <div style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: proven ? C.moss : C.candle }} />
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
        <Note width={340} tilt={-5}>
          <Numeral value={43} size={176} />
        </Note>
      }
    >
      <Eyebrow>An onchain game · Sepolia</Eyebrow>
      <Title size={84} lines={["Everyone can read", "your number."]} italic="Everyone but you." />
      <Foot proven={false}>Encrypted with FHE · every seat but yours</Foot>
    </Frame>
  );
}

function GameCopy({ eyebrow, text, proven }: { eyebrow: string; text: CardText; proven: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <Title lines={[text.title]} />
      {text.facts.length > 0 ? <Facts facts={text.facts} /> : <Line style={{ marginTop: 22 }}>{text.foot}</Line>}
      {text.note !== null && (
        <Line style={{ marginTop: 10, fontFamily: "Fraunces", fontStyle: "italic", fontWeight: 300, fontSize: 36, color: C.candleHi }}>{text.note}</Line>
      )}
      <Foot proven={proven}>{proven ? text.foot : "On Sepolia · encrypted with FHE"}</Foot>
    </div>
  );
}

/** A night: the number the player wore, the call and the payout once proven; sealed otherwise. */
export function NightImage({ card, text }: { card: NightCard; text: CardText }) {
  const notes =
    card.kind === "proven" ? (
      <Note width={340} tilt={-5}>
        <Numeral value={card.wore + 1} size={176} />
      </Note>
    ) : (
      <SealedNote width={340} tilt={-5} />
    );
  return (
    <Frame notes={notes}>
      <GameCopy eyebrow="The Night · Sepolia" text={text} proven={card.kind === "proven"} />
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
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", columnGap: 26, rowGap: 34, width: 420 }}>
        {card.numbers.map((raw, seat) => (
          <div key={seat} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 18 }}>
            <Note width={width} tilt={TILTS[seat % TILTS.length] ?? 0}>
              <Numeral value={raw + 1} size={Math.round(width * 0.5)} />
            </Note>
            <div style={{ display: "flex", fontFamily: "JetBrains Mono", fontWeight: 500, fontSize: 17, letterSpacing: 2, textTransform: "uppercase", color: C.dim }}>
              {`seat ${seat + 1}`}
            </div>
          </div>
        ))}
      </div>
    );
  } else {
    notes = <SealedNote width={340} tilt={-5} />;
  }
  return (
    <Frame notes={notes}>
      <GameCopy eyebrow="The Duel · Sepolia" text={text} proven={card.kind === "proven"} />
    </Frame>
  );
}
