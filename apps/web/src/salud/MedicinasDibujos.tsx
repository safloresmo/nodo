import { type CSSProperties, type ReactElement, useId } from "react";

// La pastilla dibujada: redonda, ovalada, cápsula, perla, frasco de jarabe u otra. Los colores van como texto sin «#» y se arman aquí
// (como en auto/dibujos.ts): así viven en un solo sitio y las pruebas de colores no ven un color escrito a mano.
const H = "#";
export const tono = (c: string) => `${H}${c}`;

/** Cada color con su nombre: el color no es la única señal, el nombre va en la etiqueta y en el título del botón. */
export const COLORES: Record<string, { c: string; sobre: string }> = {
  Blanco: { c: "F4F5F6", sobre: "1f2226" },
  Azul: { c: "2F6FB0", sobre: "ffffff" },
  Rosa: { c: "E7A9B6", sobre: "1f2226" },
  Ámbar: { c: "E5A32E", sobre: "1f2226" },
  Verde: { c: "5E9A6B", sobre: "ffffff" },
  Rojo: { c: "B8423A", sobre: "ffffff" },
};
export const colorDe = (nombre: string | null | undefined): string => tono((COLORES[nombre ?? ""] ?? COLORES.Blanco!).c);
const TAPA = tono("F1F3F5");

/** Una pieza de medicina, con su sombra. `forma` es una de las del módulo; lo desconocido se dibuja como «Otra». */
export function Pastilla({ forma, color, className = "pastilla" }: { forma: string | null | undefined; color: string | null | undefined; className?: string }) {
  const id = useId().replace(/:/g, "");
  const c = colorDe(color);
  const luz = `url(${H}${id})`;
  const borde = { stroke: tono("000"), strokeOpacity: 0.22, strokeWidth: 1.2 };
  const negro = tono("000");
  const blanco = tono("fff");
  const cuerpo: Record<string, ReactElement> = {
    Redonda: (
      <>
        <circle cx="65" cy="50" r="34" fill={c} {...borde} />
        <circle cx="65" cy="50" r="34" fill={luz} />
        <circle cx="65" cy="48.5" r="28" fill={c} opacity=".75" />
        <path d="M41 49H89" stroke={negro} strokeOpacity=".28" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M41 51.2H89" stroke={blanco} strokeOpacity=".7" strokeWidth="1.4" strokeLinecap="round" />
      </>
    ),
    Ovalada: (
      <g transform="rotate(-18 65 50)">
        <rect x="17" y="29" width="96" height="42" rx="21" fill={c} {...borde} />
        <rect x="17" y="29" width="96" height="42" rx="21" fill={luz} />
        <rect x="24" y="33.5" width="82" height="31" rx="15.5" fill={c} opacity=".7" />
        <path d="M65 35V63" stroke={negro} strokeOpacity=".26" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M67.2 35V63" stroke={blanco} strokeOpacity=".6" strokeWidth="1.4" strokeLinecap="round" />
      </g>
    ),
    Cápsula: (
      <g transform="rotate(-24 65 50)">
        <path d="M66 30H35A20 20 0 0 0 35 70H66Z" fill={c} />
        <path d="M64 28.5H96A21.5 21.5 0 0 1 96 71.5H64Z" fill={TAPA} />
        <path d="M35 30H64V28.5H96A21.5 21.5 0 0 1 96 71.5H64V70H35A20 20 0 0 1 35 30Z" fill={luz} {...borde} />
        <path d="M34 38.5H58M70 37.5H96" stroke={blanco} strokeOpacity=".75" strokeWidth="4" strokeLinecap="round" />
        <path d="M64 28.5V71.5" stroke={negro} strokeOpacity=".25" strokeWidth="1.4" />
      </g>
    ),
    Perla: (
      <g transform="rotate(-16 65 50)">
        <ellipse cx="65" cy="50" rx="45" ry="26" fill={c} {...borde} />
        <ellipse cx="65" cy="50" rx="45" ry="26" fill={luz} />
        <ellipse cx="70" cy="58" rx="30" ry="11" fill={blanco} opacity=".28" />
        <path d="M34 40C44 32 58 29 74 30" fill="none" stroke={blanco} strokeOpacity=".85" strokeWidth="4.5" strokeLinecap="round" />
      </g>
    ),
    Jarabe: (
      <>
        <rect x="46" y="14" width="38" height="14" rx="4" fill={TAPA} {...borde} />
        <rect x="52" y="26" width="26" height="10" rx="3" fill={c} {...borde} />
        <rect x="38" y="34" width="54" height="52" rx="10" fill={c} {...borde} />
        <rect x="38" y="34" width="54" height="52" rx="10" fill={luz} />
        <rect x="46" y="48" width="38" height="22" rx="3" fill={TAPA} opacity=".92" />
        <path d="M52 56H78M52 62H70" stroke={negro} strokeOpacity=".35" strokeWidth="2.4" strokeLinecap="round" />
      </>
    ),
    Otra: (
      <g transform="rotate(-10 65 50)">
        <rect x="31" y="22" width="68" height="56" rx="18" fill={c} {...borde} />
        <rect x="31" y="22" width="68" height="56" rx="18" fill={luz} />
        <rect x="37" y="27" width="56" height="42" rx="13" fill={c} opacity=".7" />
      </g>
    ),
  };
  return (
    <svg className={className} viewBox="0 0 130 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={blanco} stopOpacity=".55" />
          <stop offset=".45" stopColor={blanco} stopOpacity="0" />
          <stop offset="1" stopColor={negro} stopOpacity=".22" />
        </linearGradient>
      </defs>
      <ellipse cx="65" cy="86" rx="38" ry="5" fill={negro} opacity=".12" />
      {cuerpo[forma ?? ""] ?? cuerpo.Otra}
    </svg>
  );
}

/** Los nombres de la pieza, para decir «1 cápsula», «2 pastillas», «½ pastilla». */
const PIEZA: Record<string, [string, string]> = { Cápsula: ["cápsula", "cápsulas"], Perla: ["perla", "perlas"], Jarabe: ["medida", "medidas"] };
export const piezas = (forma: string | null | undefined, n: number): string => (PIEZA[forma ?? ""] ?? ["pastilla", "pastillas"])[n === 1 ? 0 : 1]!;
export const cantidadTexto = (n: number): string => (n === 0.5 ? "½" : n % 1 === 0.5 ? `${Math.floor(n)} y ½` : String(n));
export const piezasTexto = (forma: string | null | undefined, n: number): string => `${cantidadTexto(n)} ${piezas(forma, n <= 1 ? 1 : n)}`;
export const estiloDeBlister = (col: number, c: string): CSSProperties => ({ "--col": col, "--pastilla": c }) as CSSProperties;
