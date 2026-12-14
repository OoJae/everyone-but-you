/**
 * The mark: your own note, seen from the only side you ever see. Blank paper, tilted as if just stuck on,
 * sealed with wax that carries a closed eye. It is the back of the note at the Night table, drawn small.
 *
 * The same drawing is exported as files by scripts/brand-assets.py (public/brand/mark.svg) and as the
 * site icon (src/app/icon.svg); keep the three in step.
 */

/** The wax seal's outline, on a 64-unit square (the same blob as the seal on the table). */
export const SEAL_PATH =
  "M32 3c5 0 6 4 10 5s8 -1 10 3s-1 7 1 11s6 5 5 10s-5 5 -6 9s2 8 -2 11s-7 0 -11 2s-4 7 -9 7s-6 -5 -10 -6s-8 2 -10 -2s1 -7 -1 -11s-7 -4 -6 -9s5 -6 6 -10s-3 -8 1 -11s7 1 11 -1s5 -8 11 -8Z";

/** The closed eye pressed into the wax: a lid and three lashes, on the same 64-unit square. */
export const EYE_LID = "M20 31q12 10 24 0";
export const EYE_LASHES = "M23.5 35.5l-3 4.2M32 38.6v5.2M40.5 35.5l3 4.2";

interface MarkProps {
  readonly className?: string;
  /** Distinguishes the gradient ids when the mark appears twice on a page. */
  readonly uid?: string;
  /** "mono" draws it in currentColor only, for stamps and watermarks. */
  readonly variant?: "color" | "mono";
  /** An accessible name; without one the mark is decoration. */
  readonly title?: string;
}

export function Mark({ className = "brand-mark", uid = "m", variant = "color", title }: MarkProps) {
  const paper = `${uid}-paper`;
  const wax = `${uid}-wax`;
  const a11y = title === undefined ? { "aria-hidden": true as const } : { role: "img" as const, "aria-label": title };
  if (variant === "mono") {
    return (
      <svg className={className} viewBox="0 0 64 64" focusable="false" {...a11y}>
        <defs>
          <mask id={paper}>
            <rect width="64" height="64" fill="white" />
            <path d={SEAL_PATH} transform="translate(32 33) scale(0.42) translate(-32 -32)" fill="black" />
          </mask>
        </defs>
        <rect x="9" y="13" width="46" height="40" rx="2.5" transform="rotate(-6 32 33)" fill="currentColor" mask={`url(#${paper})`} />
        <g transform="translate(32 33) scale(0.42) translate(-32 -32)" stroke="currentColor" fill="none" strokeLinecap="round">
          <path d={EYE_LID} strokeWidth="4.2" />
          <path d={EYE_LASHES} strokeWidth="3.6" />
        </g>
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 64 64" focusable="false" {...a11y}>
      <defs>
        <linearGradient id={paper} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#f6ecd2" />
          <stop offset="1" stopColor="#dfcda4" />
        </linearGradient>
        <radialGradient id={wax} cx="0.4" cy="0.35" r="0.72">
          <stop offset="0" stopColor="#c8443a" />
          <stop offset="0.7" stopColor="#8e221d" />
          <stop offset="1" stopColor="#5e1411" />
        </radialGradient>
      </defs>
      <g transform="rotate(-6 32 33)">
        <rect x="9" y="13" width="46" height="40" rx="2.5" fill={`url(#${paper})`} />
        {/* The bottom corner lifts off the skin, the way a stuck note does. */}
        <path d="M55 41.5V53H44.2Z" fill="#c9b78c" opacity="0.55" />
      </g>
      <g transform="translate(32 33) scale(0.42) translate(-32 -32)">
        <path d={SEAL_PATH} fill={`url(#${wax})`} />
        <circle cx="32" cy="32" r="17" fill="none" stroke="#5e1411" strokeWidth="2" opacity="0.7" />
        <g stroke="#f3c1b2" fill="none" strokeLinecap="round">
          <path d={EYE_LID} strokeWidth="3.4" />
          <path d={EYE_LASHES} strokeWidth="2.8" />
        </g>
      </g>
    </svg>
  );
}
