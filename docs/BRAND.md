# Brand

The same guide, with live demos and every file to download, is at `/brand` on the site.

## The idea: one lit object in a dark room

The game is a parlour at night: a card table, a candle, a paper note stuck to your forehead with a number that
everyone can read but you. Underneath it is a chain of hex handles and access lists. The brand keeps both: a
cheap sticky note, lit like something precious, held up by cryptography.

Every screen is a dark room with one lit thing in it. On the landing page and at the Night table that thing is
the Note.

## The mark

Your own note, from the only side you ever see: blank paper stuck on a little crooked, sealed with wax that
carries a closed eye. It is the back of the note at the Night table, drawn small, and it holds up at 16 px.

- Component: `app/src/components/brand/Mark.tsx` (colour, or `variant="mono"` in `currentColor`).
- Files: `app/public/brand/mark.svg`, `mark-mono.svg` (dark), `mark-mono-light.svg` (light).
- Site icon: `app/src/app/icon.svg`; `apple-icon.png` and `public/brand/icon-{192,512}.png` for the manifest.

## The wordmark

"Everyone" upright; "*but you*" in Fraunces's wonky italic, lit by the candle. The name is the rule, and the
turn in the middle of it is the whole game.

- In the interface it is live text: `app/src/components/brand/Wordmark.tsx`, styled by `.wordmark` in
  `globals.css`.
- The files are outlined, so they need no font: `wordmark.svg` and `wordmark-ink.svg`, `lockup-horizontal.svg`
  and `lockup-horizontal-ink.svg`, and `lockup-stacked.svg`. The `-ink` files are for light grounds.

## Colour

Near-monochrome night. The brightest thing on any screen is the paper, never the gold.

| Name | Hex | Token | Role |
|---|---|---|---|
| Lampblack | `#07090F` | `--lampblack` | The room with the lights off: every page's ground |
| Cream | `#F2E8D0` | `--cream` | Words on the dark (16.3:1 on lampblack) |
| Paper | `#EFE3C4` | `--paper` | The note. Ink on it is `#1D1A22` (13.5:1) |
| Candle | `#E3B456` | `--candle` | Light: the main action, the focus ring, the italic (10.4:1). Never a decorative fill |
| Wax | `#9E2B25` | `--wax` | Sealed or refused, nothing else. As words it lightens to `#E8836F` (7.5:1) |
| Baize | `#1F4A3A` | `--baize` | The felt, on the game tables only. Its words are moss, `#8FCF9F` (5.5:1 on it): can read, proven |

The page has a static grain at 5%, and the candle is a soft radial glow behind whatever is lit.

## Type: four voices, one job each

| Voice | Face | Used for |
|---|---|---|
| The parlour | Fraunces, variable: light, `SOFT` 100; the italic with `WONK` 1, in the candle | Headings |
| The hand | Shantell Sans 800 | Numbers written on notes, and nothing else |
| The chain | JetBrains Mono, capitals, tracked out | Labels, handles, addresses, hashes. Every mono label states a true fact about the chain |
| The narrator | Inter | Body text and the game's figures (it has tabular numerals) |

The risk is deliberate: a scrappy marker numeral at billboard size inside an austere, gallery-dark frame. The
tension between a cheap sticky note and cryptographic rigour is the brand.

## The Note

1. **The note is the brightest thing.** Paper outshines everything, the candle included.
2. **Numbers are written by hand.** A number on a note is always in the marker.
3. **Mono states a fact.** A type, a handle, a list, a block: never decoration.
4. **Wax means sealed.** The red belongs to refusal and to the seal on the back of your note.
5. **One loud thing.** Each screen has one object that moves or glows; everything around it stays quiet.

The Note is one component, `app/src/components/brand/Note.tsx`, styled in `app/src/styles/brand.css`: a
sheet with two faces and a little thickness, turned in 3D with CSS. The landing page, the Night table and
every Duel seat draw it. With `morph`, it carries the view-transition name `your-note`, so the landing page's
note becomes the Night table's.

## Motion

Things arrive fast and settle slowly, like paper landing on felt.

| Token | Value | For |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Reveals and arrivals |
| `--ease-io` | `cubic-bezier(0.65, 0, 0.35, 1)` | Toggles and turns |
| Micro | 200 to 400 ms | A press, a hover |
| Reveal | 600 to 1000 ms | Words and receipts arriving |

- Only transform and opacity animate, so nothing reflows mid-move.
- Every `.btn` sinks a pixel when pressed, and a ring of candlelight leaves it
  (`app/src/components/brand/Press.tsx`).
- Pages cross-fade through React's `<ViewTransition>`: the old page lifts away and the new one rises.
- Under `prefers-reduced-motion`, every move becomes a cut or a short fade, and the landing page's scenes swap
  without scrubbing.

## On the timeline

- `public/brand/x-avatar.png` (400 × 400): the mark on lampblack, safe inside X's circle crop.
- `public/brand/x-header.png` (1500 × 500): the rule in one line, beside a note you can read and a note you
  cannot. The bottom-left corner is left empty for the profile picture.
- Link previews (`app/src/lib/og/image.tsx`): the lockup, a note, a light Fraunces title and mono facts. Each
  game's verify page shows its own numbers once it is proven.

## Regenerating the files

The SVGs, the outlined wordmark the link previews use (`app/src/lib/og/brand.ts`) and the static font
instances the previews need are all drawn by one script, from the fonts in `app/assets/fonts` and the mark's
paths in `Mark.tsx`:

```sh
python3 -m pip install uharfbuzz fonttools brotli
cd app && python3 scripts/brand-assets.py
```

HarfBuzz shapes the wordmark, so its kerning and wonky letters are the font's own. The PNGs (`apple-icon.png`,
`icon-192.png`, `icon-512.png`, `x-avatar.png` and `x-header.png`) were rendered from those SVGs and fonts in
headless Chrome at their exact sizes.

All four typefaces are under the SIL Open Font License (`app/assets/fonts/*-OFL.txt`).
