import type { Metadata } from "next";
import Link from "next/link";
import { EaseDemo, NoteDemo } from "../../components/brand/BrandDemos.tsx";
import { Mark } from "../../components/brand/Mark.tsx";
import "../../styles/brand-page.css";

export const metadata: Metadata = {
  title: "Brand",
  description: "The mark, the wordmark, the colours, the type and the motion of Everyone But You, with every file to download.",
};

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** The contrast ratio of two colours, as WCAG defines it. */
function contrast(a: string, b: string): string {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return `${((hi + 0.05) / (lo + 0.05)).toFixed(1)}:1`;
}

interface Swatch {
  readonly name: string;
  readonly token: string;
  readonly hex: string;
  readonly role: string;
  /** The pair whose contrast is quoted: [text, ground, what the pair is]. */
  readonly pair: readonly [string, string, string];
}

/** The palette (src/app/globals.css). Near-monochrome night; the brightest thing is always the paper. */
const SWATCHES: readonly Swatch[] = [
  { name: "Lampblack", token: "--lampblack", hex: "#07090f", role: "The room with the lights off. Every page's ground.", pair: ["#f2e8d0", "#07090f", "cream on it"] },
  { name: "Cream", token: "--cream", hex: "#f2e8d0", role: "Words on the dark.", pair: ["#f2e8d0", "#07090f", "on lampblack"] },
  { name: "Paper", token: "--paper", hex: "#efe3c4", role: "The note. The brightest object on any screen.", pair: ["#1d1a22", "#efe3c4", "ink on it"] },
  { name: "Candle", token: "--candle", hex: "#e3b456", role: "Light: the main action, the focus ring, the italic. Never a fill for decoration.", pair: ["#e3b456", "#07090f", "on lampblack"] },
  { name: "Wax", token: "--wax", hex: "#9e2b25", role: "Sealed, or refused. Nothing else. As words it lightens to #e8836f.", pair: ["#e8836f", "#07090f", "as words, on lampblack"] },
  { name: "Baize", token: "--baize", hex: "#1f4a3a", role: "The felt, on the game tables only. Its words are moss, #8fcf9f: can read, proven.", pair: ["#8fcf9f", "#1f4a3a", "moss on it"] },
];

const FILES = {
  marks: [
    { file: "mark.svg", label: "Mark, colour" },
    { file: "mark-mono.svg", label: "Mark, one colour, dark" },
    { file: "mark-mono-light.svg", label: "Mark, one colour, light" },
  ],
  lockups: [
    { file: "lockup-horizontal.svg", label: "Lockup, for dark grounds" },
    { file: "lockup-horizontal-ink.svg", label: "Lockup, for light grounds" },
    { file: "lockup-stacked.svg", label: "Lockup, stacked" },
    { file: "wordmark.svg", label: "Wordmark, for dark grounds" },
    { file: "wordmark-ink.svg", label: "Wordmark, for light grounds" },
  ],
  raster: [
    { file: "x-avatar.png", label: "Profile picture, 400 × 400" },
    { file: "x-header.png", label: "Header, 1500 × 500" },
    { file: "icon-512.png", label: "App icon, 512 × 512" },
  ],
} as const;

function Download({ file, label }: { file: string; label: string }) {
  return (
    <li>
      <a className="brand-file" href={`/brand/${file}`} download>
        <span>{label}</span>
        <span className="brand-file__name">{file}</span>
      </a>
    </li>
  );
}

const RULES: readonly (readonly [string, string])[] = [
  ["The note is the brightest thing.", "Paper outshines everything, the candle included. Nothing else on a screen is lit as brightly."],
  ["Numbers are written by hand.", "A number on a note is always in Shantell Sans 800, the marker. Nothing else is ever set in it."],
  ["Mono states a fact.", "Every label in JetBrains Mono says something true about the chain: a type, a handle, a list, a block."],
  ["Wax means sealed.", "The red belongs to refusal and to the seal on the back of your note. It is never a warning or a decoration."],
  ["One loud thing.", "Each screen has one object that moves or glows. Everything around it is quiet: hairlines, ink, small type."],
];

export default function BrandPage() {
  return (
    <div className="page page--read page--brand">
      <header className="page-head">
        <p className="eyebrow">Brand · the mark, the type, the motion · every file below</p>
        <h1 className="page-head__title">
          One lit object <em>in a dark room.</em>
        </h1>
        <p className="page-head__lede">
          The game is a parlour at night: a card table, a candle, a paper note stuck to your forehead with a number everyone can read but
          you. Underneath it is a chain of hex handles and access lists. The brand keeps both: a cheap sticky note, lit like something
          precious, held up by cryptography.
        </p>
      </header>

      <section className="brand-section" aria-labelledby="mark-title">
        <h2 className="section-title" id="mark-title">
          The mark
        </h2>
        <div className="brand-split">
          <div className="brand-plate brand-plate--lit">
            <Mark className="brand-plate__mark" uid="brand-big" title="The mark of Everyone But You" />
          </div>
          <div className="brand-copy">
            <p>
              Your own note, from the only side you ever see. Blank paper, stuck on a little crooked, sealed with wax that carries a closed eye.
              It is the back of the note at the Night table, drawn small.
            </p>
            <p>It is drawn to be read at 16 pixels: the paper, the seal and the eye survive at every size below.</p>
            <div className="brand-sizes" aria-label="The mark at 64, 32, 24 and 16 pixels">
              {[64, 32, 24, 16].map((size) => (
                <span key={size} className="brand-sizes__item">
                  <span className="brand-sizes__box" style={{ width: size, height: size }}>
                    <Mark className="brand-sizes__mark" uid={`brand-size-${size}`} />
                  </span>
                  <span>{size}</span>
                </span>
              ))}
            </div>
            <ul className="brand-files">
              {FILES.marks.map((item) => (
                <Download key={item.file} {...item} />
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="brand-section" aria-labelledby="lockup-title">
        <h2 className="section-title" id="lockup-title">
          The wordmark
        </h2>
        <p className="brand-copy brand-copy--wide">
          &ldquo;Everyone&rdquo; upright; &ldquo;but you&rdquo; in Fraunces&rsquo;s wonky italic, lit by the candle. The name is the rule, and the
          turn in the middle of it is the whole game. In the interface it is live text; the files are outlined, so they need no font.
        </p>
        <div className="brand-lockups">
          <figure className="brand-plate">
            <img src="/brand/lockup-horizontal.svg" alt="The lockup: the mark beside the wordmark" width={966} height={166} />
          </figure>
          <figure className="brand-plate brand-plate--paper">
            <img src="/brand/lockup-horizontal-ink.svg" alt="The lockup for light grounds" width={966} height={166} />
          </figure>
          <figure className="brand-plate brand-plate--tall">
            <img src="/brand/lockup-stacked.svg" alt="The stacked lockup: the mark over the wordmark" width={774} height={395} />
          </figure>
        </div>
        <ul className="brand-files brand-files--row">
          {FILES.lockups.map((item) => (
            <Download key={item.file} {...item} />
          ))}
        </ul>
      </section>

      <section className="brand-section" aria-labelledby="colour-title">
        <h2 className="section-title" id="colour-title">
          Colour
        </h2>
        <ul className="brand-swatches">
          {SWATCHES.map((swatch) => (
            <li key={swatch.token} className="brand-swatch">
              <span className="brand-swatch__chip" style={{ background: swatch.hex }} />
              <span className="brand-swatch__name">{swatch.name}</span>
              <code className="brand-swatch__hex">
                {swatch.hex} · var({swatch.token})
              </code>
              <span className="brand-swatch__role">{swatch.role}</span>
              <span className="brand-swatch__contrast">
                <span className="brand-swatch__pair" style={{ color: swatch.pair[0], background: swatch.pair[1] }}>
                  Aa
                </span>
                {contrast(swatch.pair[0], swatch.pair[1])} {swatch.pair[2]}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="brand-section" aria-labelledby="type-title">
        <h2 className="section-title" id="type-title">
          Type: four voices, one job each
        </h2>
        <dl className="brand-type">
          <div className="brand-type__row">
            <dt>
              <span className="brand-type__who">The parlour</span>
              <code>Fraunces · light, soft, the italic wonky</code>
            </dt>
            <dd className="brand-type__fraunces">
              Everyone can read your number. <em>Everyone but you.</em>
            </dd>
          </div>
          <div className="brand-type__row">
            <dt>
              <span className="brand-type__who">The hand</span>
              <code>Shantell Sans 800 · numbers on notes, nothing else</code>
            </dt>
            <dd className="brand-type__hand">
              <span>43</span>
              <span>7</span>
              <span>36</span>
            </dd>
          </div>
          <div className="brand-type__row">
            <dt>
              <span className="brand-type__who">The chain</span>
              <code>JetBrains Mono · labels, handles, facts</code>
            </dt>
            <dd className="brand-type__mono">euint8 0x8f3a…a70200 · access list: every seat but yours</dd>
          </div>
          <div className="brand-type__row">
            <dt>
              <span className="brand-type__who">The narrator</span>
              <code>Inter · body text and the game&rsquo;s figures</code>
            </dt>
            <dd className="brand-type__inter">
              A number from 1 to 64 is stuck to your forehead. Ghosts react to it, opponents read it, and the chain refuses you alone.
            </dd>
          </div>
        </dl>
      </section>

      <section className="brand-section" aria-labelledby="note-title">
        <h2 className="section-title" id="note-title">
          The Note
        </h2>
        <div className="brand-split brand-split--note">
          <NoteDemo />
          <ol className="brand-rules">
            {RULES.map(([rule, why]) => (
              <li key={rule}>
                <strong>{rule}</strong> {why}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="brand-section" aria-labelledby="motion-title">
        <h2 className="section-title" id="motion-title">
          Motion
        </h2>
        <div className="brand-split brand-split--motion">
          <div className="brand-copy">
            <p>
              Things arrive fast and settle slowly, like paper landing on felt. Only position, size, turn and opacity move, so nothing
              reflows while it does. With reduced motion asked for, every move becomes a cut or a short fade.
            </p>
            <table className="brand-tokens">
              <tbody>
                <tr>
                  <th scope="row">--ease-out</th>
                  <td>cubic-bezier(0.16, 1, 0.3, 1)</td>
                  <td>reveals and arrivals</td>
                </tr>
                <tr>
                  <th scope="row">--ease-io</th>
                  <td>cubic-bezier(0.65, 0, 0.35, 1)</td>
                  <td>toggles and turns</td>
                </tr>
                <tr>
                  <th scope="row">micro</th>
                  <td>200–400 ms</td>
                  <td>a press, a hover</td>
                </tr>
                <tr>
                  <th scope="row">reveal</th>
                  <td>600–1000 ms</td>
                  <td>words and receipts arriving</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="brand-copy">
            <EaseDemo />
            <p className="brand-press">
              Every button answers a press: it sinks a pixel, and a ring of candlelight leaves it.
              <span className="brand-press__row">
                <button type="button" className="btn btn--gold">
                  Press me
                </button>
                <button type="button" className="btn btn--ghost">
                  Or me
                </button>
              </span>
            </p>
          </div>
        </div>
      </section>

      <section className="brand-section" aria-labelledby="social-title">
        <h2 className="section-title" id="social-title">
          On the timeline
        </h2>
        <div className="brand-social">
          <figure className="brand-social__avatar">
            <img src="/brand/x-avatar.png" alt="The profile picture: the mark on lampblack" width={400} height={400} />
          </figure>
          <figure className="brand-social__header">
            <img src="/brand/x-header.png" alt="The header: the rule in one line, beside a note you can read and a note you cannot" width={1500} height={500} />
          </figure>
          <figure className="brand-social__card">
            <img src="/opengraph-image" alt="The link preview for the site" width={1200} height={630} />
            <figcaption>
              The link preview. Each game&rsquo;s page has its own, with its numbers once proven: <Link href="/verify/3">night #3</Link>,{" "}
              <Link href="/verify/duel/5">duel #5</Link>.
            </figcaption>
          </figure>
        </div>
        <ul className="brand-files brand-files--row">
          {FILES.raster.map((item) => (
            <Download key={item.file} {...item} />
          ))}
        </ul>
      </section>
    </div>
  );
}
