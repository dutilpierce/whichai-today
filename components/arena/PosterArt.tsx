// Static poster for the stage: renders instantly, works without JavaScript or WebGL, and doubles as the fallback.
// Pure SVG in the arena palette, with each fighter's faction colors.
import type { Faction } from "@/lib/arena/factions";

function Figure({ x, faction, flip, weapon }: { x: number; faction: Faction; flip: boolean; weapon: Faction["weapon"] }) {
  const s = flip ? -1 : 1;
  const id = `${faction.id}-${flip ? "r" : "l"}`;
  return (
    <g transform={`translate(${x} 0) scale(${s} 1)`}>
      <defs>
        <radialGradient id={`aura-${id}`}>
          <stop offset="0" stopColor={faction.glow} stopOpacity="0.55" />
          <stop offset="1" stopColor={faction.glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`armor-${id}`} x1="0" x2="1">
          <stop offset="0" stopColor={faction.primary} />
          <stop offset="1" stopColor={faction.secondary} />
        </linearGradient>
      </defs>
      <ellipse cx="0" cy="372" rx="70" ry="14" fill="#000" opacity="0.45" />
      <circle cx="0" cy="270" r="120" fill={`url(#aura-${id})`} />
      {faction.cape ? <path d="M-34 214 Q-60 300 -48 362 L30 362 Q34 300 20 214 Z" fill={faction.secondary} opacity="0.95" /> : null}
      {/* legs */}
      <path d="M-24 300 L-34 362 L-12 362 L-6 304 Z M10 300 L22 362 L42 362 L26 300 Z" fill={faction.secondary} />
      <rect x="-40" y="354" width="30" height="12" rx="5" fill="#2b2520" />
      <rect x="18" y="354" width="30" height="12" rx="5" fill="#2b2520" />
      {/* tassets and torso */}
      <path d="M-30 288 L30 288 L38 318 L-38 318 Z" fill={faction.secondary} />
      <path d="M-34 218 Q0 206 34 218 L28 292 L-28 292 Z" fill={`url(#armor-${id})`} />
      <rect x="-30" y="282" width="60" height="9" rx="4" fill={faction.trim} />
      <polygon points="0,236 7,247 0,258 -7,247" fill={faction.glow} />
      {/* pauldrons */}
      <ellipse cx="-36" cy="222" rx={22 * faction.bulk} ry="15" fill={faction.primary} stroke={faction.trim} strokeWidth="3" />
      <ellipse cx="36" cy="222" rx={22 * faction.bulk} ry="15" fill={faction.primary} stroke={faction.trim} strokeWidth="3" />
      {/* arms */}
      <path d="M-44 230 L-52 280 L-38 284 L-32 236 Z" fill={faction.secondary} />
      <path d="M40 230 L62 262 L72 252 L50 226 Z" fill={faction.secondary} />
      {/* head / helm */}
      {faction.helm === "hood" ? (
        <path d="M-26 214 Q-30 160 0 150 Q30 160 26 214 Z" fill={faction.secondary} />
      ) : faction.helm === "visor" ? (
        <rect x="-24" y="160" width="48" height="54" rx="12" fill={faction.primary} />
      ) : (
        <ellipse cx="0" cy="188" rx="25" ry="29" fill={faction.primary} />
      )}
      <rect x="-15" y="186" width="30" height="6" rx="3" fill={faction.glow} />
      {faction.helm === "halo" ? <ellipse cx="-6" cy="170" rx="38" ry="10" fill="none" stroke={faction.glow} strokeWidth="3" /> : null}
      {faction.helm === "horned" ? <path d="M-22 170 Q-40 150 -36 132 Q-28 152 -14 162 Z M22 170 Q40 150 36 132 Q28 152 14 162 Z" fill={faction.trim} /> : null}
      {faction.helm === "crest" ? <path d="M0 158 Q-10 136 -44 140 Q-16 148 -4 168 Z" fill={faction.trim} /> : null}
      {faction.helm === "crown" ? <path d="M-20 162 L-14 146 L-6 158 L0 140 L6 158 L14 146 L20 162 Z" fill={faction.trim} /> : null}
      {/* weapon */}
      {weapon === "staff" || weapon === "halberd" || weapon === "glaive" ? (
        <>
          <line x1="66" y1="330" x2="86" y2="130" stroke={faction.trim} strokeWidth="5" strokeLinecap="round" />
          <circle cx="87" cy="124" r="9" fill={faction.glow} />
        </>
      ) : weapon === "hammer" ? (
        <>
          <line x1="66" y1="300" x2="78" y2="170" stroke="#2b2520" strokeWidth="6" />
          <rect x="58" y="146" width="42" height="30" rx="6" fill={faction.primary} stroke={faction.trim} strokeWidth="3" />
        </>
      ) : weapon === "crescent" ? (
        <path d="M68 260 Q120 200 80 140 Q104 200 62 252 Z" fill={faction.primary} stroke={faction.glow} strokeWidth="2" />
      ) : (
        <>
          <path d="M66 258 L96 150 L102 154 L74 262 Z" fill={faction.primary} stroke={faction.glow} strokeWidth="1.5" />
          <rect x="56" y="254" width="26" height="6" rx="2" fill={faction.trim} transform="rotate(-15 69 257)" />
        </>
      )}
    </g>
  );
}

export function PosterArt({ a, b, title }: { a: Faction; b: Faction; title: string }) {
  return (
    <svg viewBox="0 0 960 540" preserveAspectRatio="xMidYMid slice" className="h-full w-full" role="img" aria-label={title}>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#05070d" />
          <stop offset="0.55" stopColor="#13233a" />
          <stop offset="1" stopColor="#22364a" />
        </linearGradient>
        <radialGradient id="moon">
          <stop offset="0" stopColor="#e8eeff" />
          <stop offset="0.25" stopColor="#b9c8ef" stopOpacity="0.8" />
          <stop offset="1" stopColor="#5f7fae" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="crown">
          <stop offset="0" stopColor="#ffd27a" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffd27a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="dais" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a5260" />
          <stop offset="1" stopColor="#232831" />
        </linearGradient>
      </defs>
      <rect width="960" height="540" fill="url(#sky)" />
      <circle cx="210" cy="90" r="120" fill="url(#moon)" />
      {/* arches */}
      {[0, 1, 2, 3, 4, 5, 6].map((k) => {
        const x = 40 + k * 140;
        return (
          <g key={k} fill="#1a2230">
            <path d={`M${x} 360 L${x} 150 L${x + 120} 150 L${x + 120} 360 Z M${x + 30} 330 L${x + 30} 230 Q${x + 30} 180 ${x + 60} 165 Q${x + 90} 180 ${x + 90} 230 L${x + 90} 330 Z`} fillRule="evenodd" />
          </g>
        );
      })}
      {/* crowd silhouettes */}
      {Array.from({ length: 46 }, (_, k) => (
        <circle key={k} cx={20 + k * 21} cy={330 + ((k * 37) % 13)} r="9" fill="#0f141c" />
      ))}
      {/* throne and crown */}
      <path d="M440 330 L440 250 Q480 200 520 250 L520 330 Z" fill="#2a1f19" />
      <circle cx="480" cy="232" r="56" fill="url(#crown)" />
      <path d="M458 240 L464 222 L472 236 L480 214 L488 236 L496 222 L502 240 Z" fill="#e2bf6e" />
      {/* dais */}
      <ellipse cx="480" cy="430" rx="460" ry="96" fill="#14181f" />
      <ellipse cx="480" cy="410" rx="420" ry="80" fill="url(#dais)" stroke="#b99a63" strokeWidth="3" />
      <ellipse cx="480" cy="410" rx="300" ry="56" fill="none" stroke="#4fd1c5" strokeOpacity="0.35" strokeWidth="2" />
      <ellipse cx="480" cy="410" rx="150" ry="28" fill="none" stroke="#0a0c10" strokeOpacity="0.7" strokeWidth="2" />
      <g transform="translate(0 38)">
        <Figure x={300} faction={a} flip={false} weapon={a.weapon} />
        <Figure x={660} faction={b} flip weapon={b.weapon} />
      </g>
    </svg>
  );
}
