import { useId } from "react";
import { NIVELES_DE_ANIMO } from "@nodo/core";

// Los dibujos de «Cómo te sientes»: un sol y su horizonte. La altura del sol dice lo mismo que el color y que la palabra: el nivel
// nunca se distingue solo por color.

export const tonoDe = (nivel: number) => `var(--sol-${nivel})`;
export const nombreDeNivel = (nivel: number) => NIVELES_DE_ANIMO[nivel - 1] ?? "";
const ALTURA = [0, 38, 34, 28.5, 18, 15] as const;
const POSICION = ["", "bajo el horizonte", "apenas asoma", "a la mitad del horizonte", "sobre el horizonte", "en lo alto"] as const;

/** El sol pequeño de la escala: 1 bajo el horizonte, 3 a la mitad, 5 arriba y con rayos. */
export function Sol({ nivel }: { nivel: number }) {
  const id = useId();
  const y = ALTURA[nivel as 1];
  const r = nivel === 1 ? 7 : nivel === 5 ? 8.5 : 10;
  const t = tonoDe(nivel);
  return (
    <svg className="sol" viewBox="0 0 48 48" aria-hidden="true">
      <clipPath id={`${id}a`}>
        <rect width="48" height="28.5" />
      </clipPath>
      <clipPath id={`${id}b`}>
        <rect y="29.5" width="48" height="19" />
      </clipPath>
      {nivel < 4 && <circle cx="24" cy={y} r={r} fill={t} fillOpacity=".16" stroke={t} strokeWidth="1.8" strokeDasharray="2.6 2.6" clipPath={`url(#${id}b)`} />}
      <circle cx="24" cy={y} r={r} fill={t} clipPath={`url(#${id}a)`} />
      {nivel === 5 && (
        <g stroke={t} strokeWidth="2.6" strokeLinecap="round">
          {Array.from({ length: 8 }, (_, i) => (
            <path key={i} d="M24 1.8V3.5" transform={`rotate(${i * 45} 24 15)`} />
          ))}
        </g>
      )}
      <path d="M4 29H44" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** El paisaje de la captura: el mismo sol, con cerros y agua. Va a la derecha para no quedar bajo el texto. Sin nivel, un sol tenue que aún no sale. */
export function Paisaje({ nivel }: { nivel: number | null }) {
  const id = useId();
  const k = nivel ?? 3;
  const y = [0, 212, 176, 150, 106, 84][k]!;
  const t = nivel ? tonoDe(k) : "var(--paisaje-cerro-lejos)";
  return (
    <svg className="paisaje" viewBox="0 0 640 240" preserveAspectRatio="xMidYMax slice" role="img" aria-label={nivel ? `${nombreDeNivel(k)}: el sol ${POSICION[k]}` : "Todavía no eliges cómo te sientes"}>
      <defs>
        <radialGradient id={`${id}g`}>
          <stop offset="0" stopColor={t} stopOpacity=".5" />
          <stop offset="1" stopColor={t} stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}h`}>
          <rect width="640" height="150" />
        </clipPath>
      </defs>
      <rect width="640" height="240" className="cielo" />
      <circle cx="446" cy={y} r="150" fill={`url(#${id}g)`} clipPath={`url(#${id}h)`} />
      <g clipPath={`url(#${id}h)`}>
        <circle cx="446" cy={y} r="42" fill={t} />
      </g>
      <path className="cerro-lejos" d="M0 150V118C50 96 92 104 138 122S214 150 262 150ZM378 150C430 146 470 112 520 104S610 100 640 112V150Z" />
      <path className="cerro" d="M0 150V136C44 124 96 130 140 142L176 150ZM470 150C520 140 566 124 640 128V150Z" />
      <rect y="150" width="640" height="90" className="agua" />
      <g stroke={t} strokeWidth="5" strokeLinecap="round" opacity=".75">
        <path d="M410 164H482M424 179H468M400 194H456M434 209H478" />
      </g>
      <g className="brillo" strokeWidth="3" strokeLinecap="round">
        <path d="M60 176H130M170 200H214M300 172H354M540 196H606M250 214H288M80 218H120" />
      </g>
    </svg>
  );
}

/** Tres barritas que crecen: cuántas están llenas dice la fuerza (1 leve, 2 medio, 3 fuerte). */
export function Fuerza({ nivel }: { nivel: number }) {
  return (
    <svg className="fuerza" viewBox="0 0 20 16" aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <rect key={i} x={(i - 1) * 7} y={16 - i * 5} width="5" height={i * 5} rx="1.5" className={i <= nivel ? "si" : ""} />
      ))}
    </svg>
  );
}
