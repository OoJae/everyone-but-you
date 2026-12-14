/**
 * The six ghosts of a night as SVG silhouettes. One sheet-ghost body, six faces and props. The note on the
 * forehead is not drawn here: the screens lay an HTML note over the forehead so it can show a number or a
 * ciphertext handle.
 */

import type { GhostId } from "../night/cast.ts";

export type GhostPose = "seated" | "holding" | "bolted";

interface GhostProps {
  readonly id: GhostId;
  readonly pose?: GhostPose;
  /** Unique within the page: it scopes the gradient ids. */
  readonly uid: string;
  readonly className?: string;
}

/** Body shape: a dome, sloping shoulders, a wavy hem. Drawn in a 160 by 200 box. */
const BODY =
  "M80 20C47 20 33 47 33 82L29 148C27 163 25 175 21 186Q33 177 44 187Q55 196 66 185Q80 175 94 186Q106 196 117 186Q128 177 139 186C135 175 133 163 131 148L127 82C127 47 113 20 80 20Z";

export function Ghost({ id, pose = "seated", uid, className }: GhostProps) {
  const body = `ghost-body-${uid}`;
  const sheen = `ghost-sheen-${uid}`;
  const scale = SCALE[id];
  return (
    <svg
      className={className}
      viewBox="0 -14 160 214"
      role="img"
      aria-hidden="true"
      focusable="false"
      data-pose={pose}
      data-ghost={id}
    >
      <defs>
        <linearGradient id={body} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f2ec" />
          <stop offset="0.6" stopColor="#d9dbe4" />
          <stop offset="1" stopColor="#aeb5c8" stopOpacity="0.75" />
        </linearGradient>
        <radialGradient id={sheen} cx="0.38" cy="0.22" r="0.55">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.75" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g transform={`translate(80 200) scale(${scale.x} ${scale.y}) translate(-80 -200)`}>
        <BehindBody id={id} />
        <path d={BODY} fill={`url(#${body})`} />
        <path d={BODY} fill={`url(#${sheen})`} />
        <path d="M33 120Q22 128 18 140Q30 138 36 130Z" fill={`url(#${body})`} />
        <path d="M127 120Q138 128 142 140Q130 138 124 130Z" fill={`url(#${body})`} />
        <Face id={id} pose={pose} />
        <InFront id={id} />
      </g>
    </svg>
  );
}

const SCALE: Readonly<Record<GhostId, { x: number; y: number }>> = {
  pip: { x: 0.86, y: 0.84 },
  colonel: { x: 1.04, y: 1 },
  hollow: { x: 0.94, y: 0.98 },
  ashgrove: { x: 0.96, y: 1.06 },
  mortimer: { x: 1, y: 0.98 },
  widow: { x: 0.98, y: 1.04 },
};

const INK = "#141a2a";

function Eyes({ rx = 7, ry = 10, y = 92, gap = 16, look = 2 }: { rx?: number; ry?: number; y?: number; gap?: number; look?: number }) {
  return (
    <g className="ghost__eyes">
      <ellipse cx={80 - gap} cy={y} rx={rx} ry={ry} fill={INK} />
      <ellipse cx={80 + gap} cy={y} rx={rx} ry={ry} fill={INK} />
      <circle className="ghost__glint" cx={80 - gap + 2} cy={y - ry / 3 + look} r={Math.max(1.6, rx / 3.2)} fill="#fff" />
      <circle className="ghost__glint" cx={80 + gap + 2} cy={y - ry / 3 + look} r={Math.max(1.6, rx / 3.2)} fill="#fff" />
    </g>
  );
}

function Face({ id, pose }: { id: GhostId; pose: GhostPose }) {
  const startled = pose === "bolted";
  switch (id) {
    case "pip":
      return (
        <g>
          <Eyes rx={9.5} ry={12.5} gap={17} y={94} />
          <ellipse cx={80} cy={124} rx={startled ? 7 : 4.5} ry={startled ? 9 : 5.5} fill={INK} />
          {/* Worried brows: the inner ends high. */}
          <path d="M52 74l10 -6M108 74l-10 -6" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        </g>
      );
    case "colonel":
      return (
        <g>
          <path d="M55 77q9 -6 19 -1M86 76q10 -5 19 1" stroke="#8d8f98" strokeWidth="6" strokeLinecap="round" fill="none" />
          <Eyes rx={6} ry={7} y={90} gap={15} />
          <path
            d="M80 112c-6 -6 -16 -6 -22 0c-5 5 -12 6 -16 1c2 8 12 11 20 7c8 -4 13 -6 18 -4c5 -2 10 0 18 4c8 4 18 1 20 -7c-4 5 -11 4 -16 -1c-6 -6 -16 -6 -22 0Z"
            fill="#5d5f69"
          />
        </g>
      );
    case "hollow":
      return (
        <g>
          <path d="M58 78q7 -5 14 -1M88 77q7 -4 14 1" stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none" transform="rotate(0)" />
          <Eyes rx={6.5} ry={9} y={93} gap={15} />
          <path d="M72 124q8 -5 16 0" stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none" />
        </g>
      );
    case "ashgrove":
      return (
        <g>
          <Eyes rx={4.5} ry={6} y={92} gap={16} />
          <circle cx={64} cy={92} r={12} fill="none" stroke="#3a3426" strokeWidth="2.6" />
          <circle cx={96} cy={92} r={12} fill="none" stroke="#3a3426" strokeWidth="2.6" />
          <path d="M76 91q4 -3 8 0M52 90l-12 -4M108 90l12 -4" stroke="#3a3426" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <path d="M72 122h16" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        </g>
      );
    case "mortimer":
      return (
        <g>
          <Eyes rx={6} ry={8} y={93} gap={15} />
          <path d="M66 122q14 8 28 -2" stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none" />
          <path d="M116 72q5 8 0 11q-5 -3 0 -11Z" fill="#8fc0e8" opacity="0.9" />
        </g>
      );
    case "widow":
      return (
        <g>
          <path d="M57 93q7 4 14 0M89 93q7 4 14 0" stroke={INK} strokeWidth="3.2" strokeLinecap="round" fill="none" />
          <path d="M73 122h14" stroke={INK} strokeWidth="2.6" strokeLinecap="round" />
        </g>
      );
  }
}

/** Props drawn behind the body: Miss Hollow's bun. */
function BehindBody({ id }: { id: GhostId }) {
  if (id === "hollow") {
    return <circle cx={80} cy={22} r={13} fill="#c9ccd8" />;
  }
  return null;
}

/** Props drawn over the body: hats, veils, shawls, medals. */
function InFront({ id }: { id: GhostId }) {
  switch (id) {
    case "pip":
      return <path d="M80 21q-9 -14 3 -20q9 -4 8 6" stroke="#e8e8ef" strokeWidth="4" fill="none" strokeLinecap="round" />;
    case "colonel":
      return (
        <g>
          <path d="M98 138l5 12l5 -12Z" fill="#8a2f2a" />
          <circle cx={103} cy={154} r={6.5} fill="#d9a441" stroke="#8a6421" strokeWidth="1.5" />
        </g>
      );
    case "hollow":
      return (
        <path
          d="M30 118Q80 104 130 118L134 136Q108 128 80 160Q52 128 26 136Z"
          fill="#6b5a7d"
          opacity="0.88"
        />
      );
    case "ashgrove":
      return (
        <g>
          <rect x={92} y={136} width={30} height={22} rx={2} fill="#5b3b2a" transform="rotate(-8 107 147)" />
          <rect x={95} y={138} width={24} height={18} rx={1} fill="#e6dcc2" transform="rotate(-8 107 147)" />
        </g>
      );
    case "mortimer":
      return (
        <g>
          <ellipse cx={80} cy={26} rx={44} ry={7} fill="#1c1a20" />
          <rect x={56} y={-12} width={48} height={38} rx={4} fill="#1c1a20" />
          <rect x={56} y={14} width={48} height={7} fill="#8a2f2a" />
          <rect x={92} y={-4} width={11} height={15} rx={1.5} fill="#efe3c4" transform="rotate(12 97 4)" />
          <path d="M68 142l12 6l12 -6l-3 10l3 10l-12 -6l-12 6l3 -10Z" fill="#8a2f2a" />
        </g>
      );
    case "widow":
      return (
        <g>
          <path
            d="M40 64C44 30 62 16 80 16C98 16 116 30 120 64Q112 70 104 64Q96 72 88 66Q80 74 72 66Q64 72 56 64Q48 70 40 64Z"
            fill="#191621"
            opacity="0.82"
          />
          {[56, 66, 76, 86, 96, 106].map((x) => (
            <circle key={x} cx={x} cy={136 - Math.abs(x - 81) / 4} r={3.6} fill="#efe9dc" />
          ))}
        </g>
      );
  }
}
