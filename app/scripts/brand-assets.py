#!/usr/bin/env python3
"""
Draws the brand files in public/brand, and the outlined wordmark the share cards use (src/lib/og/brand.ts).

    python3 -m pip install uharfbuzz fonttools brotli
    python3 scripts/brand-assets.py

The wordmark is set in Fraunces exactly as the site sets it (see .wordmark in src/app/globals.css): "Everyone"
upright, "but you" in the wonky italic. HarfBuzz shapes it, so the kerning and the WONK alternates are the font's
own, and then each glyph is drawn at the chosen axis values and written out as plain paths. The files need no font.

The mark's drawing is read from src/components/brand/Mark.tsx, so the files cannot drift from the component.
"""

from __future__ import annotations

import io
import re
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

APP = Path(__file__).resolve().parent.parent
FONTS = APP / "assets" / "fonts"
OUT = APP / "public" / "brand"
OG_MODULE = APP / "src" / "lib" / "og" / "brand.ts"

# The palette, as named in docs/BRAND.md.
CREAM = "#f2e8d0"
CANDLE_HI = "#f6d58a"
INK = "#1d1a22"
# The candle as text on paper or white: darkened until it passes 4.5:1 on #ffffff.
CANDLE_INK = "#8a5a0c"
LAMPBLACK = "#07090f"

# The two voices of the wordmark. opsz 30 is the size the files are most often shown at (a header, a slide).
UPRIGHT = {"wght": 480, "opsz": 30, "SOFT": 100, "WONK": 0}
ITALIC = {"wght": 420, "opsz": 30, "SOFT": 100, "WONK": 1}
TRACKING_EM = -0.01


def load_face(name: str) -> hb.Face:
    font = TTFont(FONTS / name)
    font.flavor = None
    data = io.BytesIO()
    font.save(data)
    return hb.Face(data.getvalue())


def shape(face: hb.Face, variations: dict, text: str):
    font = hb.Font(face)
    font.set_variations(variations)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    return font, buf.glyph_infos, buf.glyph_positions


def set_line(runs, size: float):
    """Lays out runs of (face, variations, text) on one baseline at y = 0. Returns per-run path data and bounds."""
    pen_x = 0.0
    out = []
    left = top = float("inf")
    right = bottom = float("-inf")
    for face, variations, text in runs:
        font, infos, positions = shape(face, variations, text)
        scale = size / face.upem
        svg = SVGPathPen(None, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
        for info, pos in zip(infos, positions):
            x = pen_x + pos.x_offset * scale
            y = -pos.y_offset * scale
            # Font units are y-up; SVG is y-down.
            transform = (scale, 0, 0, -scale, x, y)
            font.draw_glyph_with_pen(info.codepoint, TransformPen(svg, transform))
            bounds = BoundsPen(None)
            font.draw_glyph_with_pen(info.codepoint, TransformPen(bounds, transform))
            if bounds.bounds:
                x0, y0, x1, y1 = bounds.bounds
                left, top, right, bottom = min(left, x0), min(top, y0), max(right, x1), max(bottom, y1)
            pen_x += pos.x_advance * scale + TRACKING_EM * size
        out.append(svg.getCommands())
    return out, (left, top, right, bottom)


def mark_source() -> dict:
    """The mark's constants, read from the component."""
    tsx = (APP / "src" / "components" / "brand" / "Mark.tsx").read_text()
    found = {}
    for name in ("SEAL_PATH", "EYE_LID", "EYE_LASHES"):
        match = re.search(rf'export const {name} =\s*"([^"]+)"', tsx)
        if not match:
            raise SystemExit(f"Mark.tsx no longer exports {name}")
        found[name] = match.group(1)
    return found


def mark_group(m: dict, uid: str) -> tuple[str, str]:
    """The colour mark on its 64-unit square: (defs, body)."""
    defs = f"""<linearGradient id="{uid}-paper" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#f6ecd2"/><stop offset="1" stop-color="#dfcda4"/></linearGradient><radialGradient id="{uid}-wax" cx="0.4" cy="0.35" r="0.72"><stop offset="0" stop-color="#c8443a"/><stop offset="0.7" stop-color="#8e221d"/><stop offset="1" stop-color="#5e1411"/></radialGradient>"""
    seal = "translate(32 33) scale(0.42) translate(-32 -32)"
    body = (
        f'<g transform="rotate(-6 32 33)"><rect x="9" y="13" width="46" height="40" rx="2.5" fill="url(#{uid}-paper)"/>'
        f'<path d="M55 41.5V53H44.2Z" fill="#c9b78c" opacity="0.55"/></g>'
        f'<g transform="{seal}"><path d="{m["SEAL_PATH"]}" fill="url(#{uid}-wax)"/>'
        f'<circle cx="32" cy="32" r="17" fill="none" stroke="#5e1411" stroke-width="2" opacity="0.7"/>'
        f'<g stroke="#f3c1b2" fill="none" stroke-linecap="round"><path d="{m["EYE_LID"]}" stroke-width="3.4"/>'
        f'<path d="{m["EYE_LASHES"]}" stroke-width="2.8"/></g></g>'
    )
    return defs, body


def mark_mono(m: dict, color: str) -> str:
    seal = "translate(32 33) scale(0.42) translate(-32 -32)"
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">'
        f'<title>Everyone but you</title>'
        f'<defs><mask id="cut"><rect width="64" height="64" fill="#fff"/><path d="{m["SEAL_PATH"]}" transform="{seal}" fill="#000"/></mask></defs>'
        f'<rect x="9" y="13" width="46" height="40" rx="2.5" transform="rotate(-6 32 33)" fill="{color}" mask="url(#cut)"/>'
        f'<g transform="{seal}" stroke="{color}" fill="none" stroke-linecap="round">'
        f'<path d="{m["EYE_LID"]}" stroke-width="4.2"/><path d="{m["EYE_LASHES"]}" stroke-width="3.6"/></g></svg>\n'
    )


def fmt(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    upright = load_face("fraunces-latin-var-normal.woff2")
    italic = load_face("fraunces-latin-var-italic.woff2")
    m = mark_source()

    size = 100.0
    (everyone, but_you), (x0, y0, x1, y1) = set_line(
        [(upright, UPRIGHT, "Everyone "), (italic, ITALIC, "but you")], size
    )
    pad = 2.0
    word_w, word_h = (x1 - x0) + pad * 2, (y1 - y0) + pad * 2
    shift = f"translate({fmt(pad - x0)} {fmt(pad - y0)})"

    def wordmark(upright_fill: str, italic_fill: str) -> str:
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(word_w)} {fmt(word_h)}" '
            f'width="{fmt(word_w)}" height="{fmt(word_h)}"><title>Everyone but you</title>'
            f'<g transform="{shift}"><path fill="{upright_fill}" d="{everyone}"/>'
            f'<path fill="{italic_fill}" d="{but_you}"/></g></svg>\n'
        )

    (OUT / "wordmark.svg").write_text(wordmark(CREAM, CANDLE_HI))
    (OUT / "wordmark-ink.svg").write_text(wordmark(INK, CANDLE_INK))

    # The mark, alone.
    defs, body = mark_group(m, "m")
    (OUT / "mark.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">'
        f"<title>Everyone but you</title><defs>{defs}</defs>{body}</svg>\n"
    )
    (OUT / "mark-mono.svg").write_text(mark_mono(m, LAMPBLACK))
    (OUT / "mark-mono-light.svg").write_text(mark_mono(m, CREAM))

    # The horizontal lockup, in the nav's proportions: the mark 1.62 x the type size, a gap of 0.3 em (the mark
    # carries its own margin around the tilted paper), the mark centred on the lower-case height.
    mark_px = size * 1.62
    gap = size * 0.3
    x_height_mid = -size * 0.26
    mark_top = x_height_mid - mark_px / 2
    top = min(mark_top, y0)
    bottom = max(mark_top + mark_px, y1)
    width = mark_px + gap + (x1 - x0)
    height = bottom - top

    def lockup_h(upright_fill: str, italic_fill: str) -> str:
        defs_, body_ = mark_group(m, "lh")
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(width + pad * 2)} {fmt(height + pad * 2)}" '
            f'width="{fmt(width + pad * 2)}" height="{fmt(height + pad * 2)}"><title>Everyone but you</title>'
            f"<defs>{defs_}</defs>"
            f'<g transform="translate({fmt(pad)} {fmt(pad + mark_top - top)}) scale({fmt(mark_px / 64)})">{body_}</g>'
            f'<g transform="translate({fmt(pad + mark_px + gap - x0)} {fmt(pad - top)})">'
            f'<path fill="{upright_fill}" d="{everyone}"/><path fill="{italic_fill}" d="{but_you}"/></g></svg>\n'
        )

    (OUT / "lockup-horizontal.svg").write_text(lockup_h(CREAM, CANDLE_HI))
    (OUT / "lockup-horizontal-ink.svg").write_text(lockup_h(INK, CANDLE_INK))

    # The stacked lockup: a larger mark centred over the wordmark.
    big = size * 2.6
    s_gap = size * 0.34
    s_w = max(big, x1 - x0)
    s_h = big + s_gap + (y1 - y0)
    defs_, body_ = mark_group(m, "ls")
    (OUT / "lockup-stacked.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(s_w + pad * 2)} {fmt(s_h + pad * 2)}" '
        f'width="{fmt(s_w + pad * 2)}" height="{fmt(s_h + pad * 2)}"><title>Everyone but you</title>'
        f"<defs>{defs_}</defs>"
        f'<g transform="translate({fmt(pad + (s_w - big) / 2)} {fmt(pad)}) scale({fmt(big / 64)})">{body_}</g>'
        f'<g transform="translate({fmt(pad + (s_w - (x1 - x0)) / 2 - x0)} {fmt(pad + big + s_gap - y0)})">'
        f'<path fill="{CREAM}" d="{everyone}"/><path fill="{CANDLE_HI}" d="{but_you}"/></g></svg>\n'
    )

    # The outlined wordmark for the share cards, which cannot load a variable font's wonky italic.
    OG_MODULE.write_text(
        "// Generated by scripts/brand-assets.py. Do not edit: run the script.\n"
        "\n"
        "/** The wordmark, outlined at a type size of 100: its box, and its two paths (upright, then italic). */\n"
        "export const WORDMARK = {\n"
        f"  width: {fmt(x1 - x0)},\n"
        f"  height: {fmt(y1 - y0)},\n"
        f"  /** Translate by this to put the ink's top-left corner at the origin. */\n"
        f"  offset: [{fmt(-x0)}, {fmt(-y0)}] as const,\n"
        f'  everyone: "{everyone}",\n'
        f'  butYou: "{but_you}",\n'
        "} as const;\n"
    )

    for path in sorted(OUT.glob("*.svg")):
        print(f"{path.relative_to(APP)}  {path.stat().st_size / 1024:.1f} KB")
    print(f"{OG_MODULE.relative_to(APP)}  {OG_MODULE.stat().st_size / 1024:.1f} KB")
    og_fonts()


def og_fonts() -> None:
    """
    Static fonts for the share cards' renderer, which reads static fonts only: Fraunces light and soft as the
    site's headings (upright with the plain letters, italic with the wonky ones), and JetBrains Mono.
    """
    from fontTools.varLib.instancer import instantiateVariableFont

    jobs = [
        ("fraunces-latin-var-normal.woff2", {"wght": 340, "opsz": 96, "SOFT": 100, "WONK": 0}, "fraunces-og-light-normal.woff"),
        ("fraunces-latin-var-italic.woff2", {"wght": 360, "opsz": 96, "SOFT": 100, "WONK": 1}, "fraunces-og-light-italic.woff"),
        # The chain's voice: eyebrows and handles.
        ("jetbrains-mono-latin-var.woff2", {"wght": 500}, "jetbrains-mono-og-500.woff"),
    ]
    for source, location, target in jobs:
        font = instantiateVariableFont(TTFont(FONTS / source), location)
        # WONK 0 swaps letters through the 'rvrn' feature, which a renderer without full shaping never applies.
        # Write those swaps into the character map so every renderer draws the intended letters.
        gsub = font["GSUB"].table if "GSUB" in font else None
        if gsub is not None:
            swaps = {}
            for record in gsub.FeatureList.FeatureRecord:
                if record.FeatureTag != "rvrn":
                    continue
                for index in record.Feature.LookupListIndex:
                    lookup = gsub.LookupList.Lookup[index]
                    for sub in lookup.SubTable:
                        sub = getattr(sub, "ExtSubTable", sub)
                        swaps.update(getattr(sub, "mapping", {}) or {})
            if swaps:
                for table in font["cmap"].tables:
                    table.cmap = {code: swaps.get(glyph, glyph) for code, glyph in table.cmap.items()}
        font.flavor = "woff"
        font.save(FONTS / target)
        print(f"assets/fonts/{target}  {(FONTS / target).stat().st_size / 1024:.1f} KB  ({len(swaps) if gsub else 0} letters swapped)")


if __name__ == "__main__":
    main()
