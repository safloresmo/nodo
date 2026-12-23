import { type ReactNode, useId } from "react";
import "./botiquin.css";

// Los dibujos del botiquín, hechos con lo que la persona anotó: cada cosa tiene el dibujo de su forma, se vacía según lo que queda
// y se marca (rojo y una raya) si ya caducó o (un punto) si caduca pronto. Los colores salen de variables en botiquin.css.

export interface CosaDibujada {
  forma: string | null;
  tipo: string;
  /** De 0 a 1; null si no se anotó cuánto hay. */
  nivel: number | null;
  estado: "caducado" | "pronto" | "bien" | "sin_fecha";
}

/** Cuánto llena el dibujo: con «mínimo», lleno al doble de ese mínimo; una medicina que ya tomas, contra lo que trae su caja; sin nada de eso, lleno mientras haya algo. */
export function nivelDe(c: { cantidad: number | null; minimo: number | null; trae: number | null }): number | null {
  if (c.cantidad === null) return null;
  if (c.trae) return Math.min(1, c.cantidad / c.trae);
  if (c.minimo) return Math.min(1, c.cantidad / (c.minimo * 2));
  return c.cantidad > 0 ? 1 : 0;
}

type Cuerpo = (clase: string) => ReactNode;
const CUERPOS: Record<string, Cuerpo> = {
  Redonda: (k) => <circle className={k} cx="24" cy="24" r="14" />,
  Ovalada: (k) => <rect className={k} x="8" y="16" width="32" height="16" rx="8" transform="rotate(-20 24 24)" />,
  Cápsula: (k) => <rect className={k} x="6" y="16" width="36" height="16" rx="8" transform="rotate(-30 24 24)" />,
  Perla: (k) => <ellipse className={k} cx="24" cy="24" rx="16" ry="11" transform="rotate(-16 24 24)" />,
  Jarabe: (k) => <path className={k} d="M19 6h10v6l5 5v22a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V17l5-5Z" />,
  Frasco: (k) => <path className={k} d="M14 12h20v4l3 4v18a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V20l3-4Z" />,
  Venda: (k) => <path className={k} d="M8 16a16 7 0 0 1 32 0v16a16 7 0 0 1-32 0Z" />,
  Gasa: (k) => <path className={k} d="M10 8h28v32H10Z" />,
  Curita: (k) => <rect className={k} x="4" y="16" width="40" height="16" rx="8" transform="rotate(-35 24 24)" />,
  Pomada: (k) => <path className={k} d="M12 8h24l-3 26H15Z" />,
  Termómetro: (k) => <path className={k} d="M30 6a4 4 0 0 1 4 4v15a8 8 0 1 1-8 0V10a4 4 0 0 1 4-4Z" transform="rotate(35 24 24)" />,
  Otra: (k) => <rect className={k} x="9" y="9" width="30" height="30" rx="9" />,
};
/** Los trazos de dentro que dan carácter a cada forma. */
const DETALLE: Record<string, ReactNode> = {
  Redonda: <path d="M13 24h22" />,
  Ovalada: <path d="M24 14v20" transform="rotate(-20 24 24)" />,
  Cápsula: <path d="M24 12v24" transform="rotate(-30 24 24)" />,
  Jarabe: <path d="M18 24h12M18 30h8" />,
  Frasco: <path d="M18 26h12M18 32h8" />,
  Venda: <path d="M8 24a16 7 0 0 0 32 0M8 31a16 7 0 0 0 32 0" />,
  Gasa: <path d="M10 18h28M10 26h28M10 34h28M19 8v32M29 8v32" />,
  Curita: <path d="M19 24h10" transform="rotate(-35 24 24)" />,
  Pomada: <path d="M14 14h20M16 20h16" />,
  Termómetro: <path d="M24 24v-8" transform="rotate(35 24 24)" />,
};

/** Una cosa dibujada por su forma. `neutra` la dibuja como una caja sin forma, sin nivel ni marcas: para cuando se ocultan los datos. */
export function Glifo({ cosa, neutra = false, className = "bq-glifo" }: { cosa: CosaDibujada; neutra?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  const forma = !neutra && cosa.forma && CUERPOS[cosa.forma] ? cosa.forma : "Otra";
  const cuerpo = CUERPOS[forma]!;
  const nivel = neutra ? null : cosa.nivel;
  const estado = neutra ? "bien" : cosa.estado;
  return (
    <svg className={className} viewBox="0 0 48 48" data-estado={estado} data-desconocido={nivel === null || undefined} aria-hidden="true" focusable="false">
      {nivel !== null && (
        <clipPath id={id}>
          <rect x="0" y={48 - 48 * nivel} width="48" height={48 * nivel} />
        </clipPath>
      )}
      {cuerpo("bq-vacio")}
      {nivel !== null && <g clipPath={`url(#${id})`}>{cuerpo("bq-lleno")}</g>}
      {cuerpo("bq-borde")}
      {!neutra && DETALLE[forma] && <g className="bq-trazo">{DETALLE[forma]}</g>}
      {estado === "caducado" && <path className="bq-raya" d="M6 42L42 6" />}
      {estado === "pronto" && <circle className="bq-punto" cx="39" cy="9" r="6" />}
    </svg>
  );
}

const REPISAS = [
  { clave: "Medicamento", tipos: ["Medicamento"] },
  { clave: "Curación", tipos: ["Curación"] },
  { clave: "Instrumento", tipos: ["Instrumento", "Otro"] },
];
const PESO = { caducado: 0, pronto: 1, bien: 2, sin_fecha: 2 };
const POR_REPISA = 6;

/** El botiquín abierto, con una repisa por tipo y lo que hay en cada una (lo caducado y lo próximo, primero). Vacío, sus repisas se ven punteadas. */
export function Botiquin({ cosas, neutro = false }: { cosas: CosaDibujada[]; neutro?: boolean }) {
  return (
    <svg className="bq-botiquin" viewBox="0 0 360 250" aria-hidden="true" focusable="false" data-vacio={cosas.length === 0 || undefined}>
      <rect className="bq-caja" x="14" y="8" width="332" height="234" rx="18" />
      <path className="bq-cruz" d="M180 14v10M175 19h10" />
      {REPISAS.map((r, i) => {
        const y = 40 + i * 68;
        const suyas = cosas.filter((c) => r.tipos.includes(c.tipo)).sort((a, b) => PESO[a.estado] - PESO[b.estado]);
        const vistas = suyas.slice(0, POR_REPISA);
        return (
          <g key={r.clave}>
            <rect className="bq-fondo" x="26" y={y} width="308" height="52" rx="8" />
            {vistas.map((c, j) => (
              <svg key={j} x={32 + j * 49} y={y + 1} width="50" height="50" viewBox="0 0 48 48" overflow="visible">
                <Glifo cosa={c} neutra={neutro} className="bq-en-repisa" />
              </svg>
            ))}
            {suyas.length > POR_REPISA && <text className="bq-mas" x="326" y={y + 31} textAnchor="end">+{suyas.length - POR_REPISA}</text>}
            <path className={suyas.length === 0 && cosas.length === 0 ? "bq-tabla bq-punteada" : "bq-tabla"} d={`M22 ${y + 56}H338`} />
          </g>
        );
      })}
    </svg>
  );
}
