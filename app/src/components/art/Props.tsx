/**
 * Small pieces of the parlour: the candle, a coin, the wax seal on the player's note, an empty chair, and
 * the backdrop of each room. All plain SVG, no images.
 */

import type { RoomMood } from "../night/cast.ts";

export function Candle({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 60 120" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="candle-halo" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffd98a" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffd98a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="candle-wax" x1="0" x2="1">
          <stop offset="0" stopColor="#d8ccb0" />
          <stop offset="0.5" stopColor="#f3ead3" />
          <stop offset="1" stopColor="#bfb294" />
        </linearGradient>
        <linearGradient id="candle-flame" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ff8a2a" />
          <stop offset="0.45" stopColor="#ffd36b" />
          <stop offset="1" stopColor="#fff6d8" />
        </linearGradient>
      </defs>
      <circle className="candle__halo" cx="30" cy="30" r="30" fill="url(#candle-halo)" />
      <g className="candle__flame">
        <path d="M30 14C24 26 24 34 30 40C36 34 36 26 30 14Z" fill="url(#candle-flame)" />
        <path d="M30 26C28 31 28 35 30 38C32 35 32 31 30 26Z" fill="#fff" opacity="0.7" />
      </g>
      <path d="M30 38v6" stroke="#2b2320" strokeWidth="1.6" />
      <path d="M20 46q10 -4 20 0v52h-20Z" fill="url(#candle-wax)" />
      <path d="M36 46q2 8 0 14q-2 -4 0 -14Z" fill="#efe5cc" />
      <ellipse cx="30" cy="100" rx="24" ry="6" fill="#7a5a24" />
      <ellipse cx="30" cy="98" rx="20" ry="4.5" fill="#c99a45" />
      <path d="M50 98q8 2 6 8q-3 3 -8 0" fill="none" stroke="#c99a45" strokeWidth="2.4" />
    </svg>
  );
}

export function Coin({ className, label }: { className?: string; label?: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <ellipse cx="20" cy="23" rx="17" ry="12" fill="#6e4d17" />
      <ellipse cx="20" cy="20" rx="17" ry="12" fill="#e3b456" />
      <ellipse cx="20" cy="20" rx="12.5" ry="8.4" fill="none" stroke="#a97a26" strokeWidth="1.6" />
      <path d="M14 16q6 -4 12 0" stroke="#fbe5a8" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** The seal on the back of the player's note: a closed eye in red wax. */
export function WaxSeal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="wax" cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#c8443a" />
          <stop offset="0.7" stopColor="#8e221d" />
          <stop offset="1" stopColor="#5e1411" />
        </radialGradient>
      </defs>
      <path
        d="M32 3c5 0 6 4 10 5s8 -1 10 3s-1 7 1 11s6 5 5 10s-5 5 -6 9s2 8 -2 11s-7 0 -11 2s-4 7 -9 7s-6 -5 -10 -6s-8 2 -10 -2s1 -7 -1 -11s-7 -4 -6 -9s5 -6 6 -10s-3 -8 1 -11s7 1 11 -1s5 -8 11 -8Z"
        fill="url(#wax)"
      />
      <circle cx="32" cy="32" r="17" fill="none" stroke="#5e1411" strokeWidth="2" opacity="0.7" />
      <path d="M21 32q11 9 22 0" stroke="#f0b4a4" strokeWidth="2.4" fill="none" strokeLinecap="round" opacity="0.85" />
      <path d="M24 36l-3 4M32 39v5M40 36l3 4" stroke="#f0b4a4" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
    </svg>
  );
}

/** The player's sealed choice, on its way across the table: an envelope closed with the same wax. */
export function Envelope({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 80 56" aria-hidden="true" focusable="false">
      <rect x="2" y="4" width="76" height="50" rx="3" fill="#2a2016" opacity="0.35" />
      <rect x="0" y="0" width="76" height="50" rx="3" fill="#e9dcbb" />
      <path d="M0 50L30 24M76 50L46 24" stroke="#c9b68c" strokeWidth="1.6" fill="none" />
      <path d="M0 2L38 30L76 2" fill="#ddcca4" stroke="#c9b68c" strokeWidth="1.6" />
      <circle cx="38" cy="29" r="8.5" fill="#9e2b25" />
      <path d="M33 29q5 4 10 0" stroke="#f0b4a4" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** A dining chair seen from the front, behind each ghost. Visible when its ghost has bolted. */
export function Chair({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 160" aria-hidden="true" focusable="false">
      <path d="M22 150V30q0 -22 38 -24q38 2 38 24v120" fill="none" stroke="#3b2a1e" strokeWidth="9" strokeLinecap="round" />
      <path d="M34 40q26 -16 52 0v60q-26 8 -52 0Z" fill="#4a2c22" stroke="#2c1d15" strokeWidth="3" />
      <path d="M44 50q16 -8 32 0" stroke="#7a4c36" strokeWidth="3" fill="none" opacity="0.7" />
    </svg>
  );
}

/** The room behind the table. Low contrast, so the notes stay the brightest thing on screen. */
export function Backdrop({ mood, className }: { mood: RoomMood; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {mood === "parlour" && <Parlour />}
      {mood === "library" && <Library />}
      {mood === "cellar" && <Cellar />}
    </svg>
  );
}

function Parlour() {
  return (
    <g>
      <defs>
        <radialGradient id="fire" cx="0.5" cy="1" r="0.9">
          <stop offset="0" stopColor="#ff9a3c" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ff9a3c" stopOpacity="0" />
        </radialGradient>
        <pattern id="damask" width="48" height="56" patternUnits="userSpaceOnUse">
          <path d="M24 6c8 8 8 16 0 22c-8 -6 -8 -14 0 -22ZM24 34c6 6 6 12 0 16c-6 -4 -6 -10 0 -16Z" fill="#f3c27a" opacity="0.05" />
        </pattern>
      </defs>
      <rect width="800" height="450" fill="url(#damask)" />
      <rect y="300" width="800" height="150" fill="#000" opacity="0.18" />
      <path d="M0 300h800" stroke="#e3b456" strokeOpacity="0.12" strokeWidth="3" />
      <g opacity="0.85">
        <path d="M30 320V150h150v170" fill="#1a1210" stroke="#3a2a1e" strokeWidth="10" />
        <path d="M58 320V200q47 -40 94 0v120Z" fill="#090605" />
        <path className="backdrop__fire" d="M70 320q10 -40 26 -30q4 -30 20 -20q14 -26 24 10q10 -6 10 40Z" fill="#ff8c32" opacity="0.6" />
        <ellipse cx="105" cy="320" rx="110" ry="90" fill="url(#fire)" className="backdrop__fireglow" />
        <rect x="20" y="138" width="170" height="14" fill="#2a1d15" />
      </g>
      <g opacity="0.5">
        <rect x="560" y="70" width="120" height="150" rx="4" fill="none" stroke="#a9813c" strokeWidth="6" />
        <ellipse cx="620" cy="140" rx="30" ry="40" fill="#2b2230" />
        <path d="M600 200q20 -40 40 0" fill="#2b2230" />
      </g>
    </g>
  );
}

function Library() {
  const shelf = (x: number, flip: boolean) =>
    [80, 150, 220, 290].map((y, row) => (
      <g key={`${x}-${y}`}>
        <rect x={x} y={y + 52} width="200" height="7" fill="#2d2a33" />
        {Array.from({ length: 13 }, (_, i) => {
          const w = 9 + ((i * 7 + row * 3) % 6);
          const h = 34 + ((i * 11 + row * 5) % 18);
          const bx = x + 6 + i * 14.6;
          const tilt = (i + row) % 5 === 0 ? (flip ? -8 : 8) : 0;
          return (
            <rect
              key={i}
              x={bx}
              y={y + 52 - h}
              width={w}
              height={h}
              rx="1.5"
              fill={["#2a3448", "#3a2c38", "#283a36", "#40342a"][(i + row) % 4]}
              transform={tilt ? `rotate(${tilt} ${bx + w / 2} ${y + 52})` : undefined}
            />
          );
        })}
      </g>
    ));
  return (
    <g>
      <defs>
        <linearGradient id="moon" x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0" stopColor="#bcd4ff" stopOpacity="0.3" />
          <stop offset="1" stopColor="#bcd4ff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g opacity="0.75">{shelf(10, false)}</g>
      <g opacity="0.75">{shelf(590, true)}</g>
      <path d="M330 300V90q70 -70 140 0v210Z" fill="#0b1426" stroke="#2c3a55" strokeWidth="8" />
      <path d="M400 30v270M330 170h140" stroke="#2c3a55" strokeWidth="5" />
      <circle cx="430" cy="110" r="18" fill="#dfe9ff" opacity="0.55" />
      <path d="M330 300l-90 150h420l-90 -150Z" fill="url(#moon)" />
    </g>
  );
}

function Cellar() {
  return (
    <g>
      <defs>
        <pattern id="bricks" width="60" height="30" patternUnits="userSpaceOnUse">
          <path d="M0 0h60M0 15h60M15 0v15M45 15v15" stroke="#000" strokeOpacity="0.35" strokeWidth="2" fill="none" />
        </pattern>
        <radialGradient id="lantern" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ff7a4a" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ff7a4a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="800" height="450" fill="url(#bricks)" opacity="0.7" />
      <path d="M0 0h800v450h-60V180q-340 -230 -680 0v270H0Z" fill="#07060a" opacity="0.7" />
      <path d="M60 450V180q340 -230 680 0v270" fill="none" stroke="#2a1f22" strokeWidth="16" />
      <g opacity="0.8">
        <ellipse cx="110" cy="360" rx="62" ry="80" fill="#21150f" />
        <path d="M52 330h116M52 392h116" stroke="#4a3322" strokeWidth="6" />
        <ellipse cx="700" cy="370" rx="58" ry="74" fill="#21150f" />
        <path d="M646 340h108M646 398h108" stroke="#4a3322" strokeWidth="6" />
      </g>
      <path d="M400 0v58" stroke="#3a2c24" strokeWidth="3" />
      <rect x="386" y="58" width="28" height="36" rx="4" fill="#2a1f1a" stroke="#6a4a2a" strokeWidth="2" />
      <circle cx="400" cy="78" r="70" fill="url(#lantern)" className="backdrop__lantern" />
    </g>
  );
}
