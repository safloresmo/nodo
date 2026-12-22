import type { CSSProperties } from "react";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";

/** Un color de los del sistema por persona: el mismo nombre, siempre el mismo. */
export const colorDePersona = (nombres: string[], nombre: string): number => {
  const unicos = [...new Set(nombres.map((n) => n.trim().toLowerCase()))];
  return (Math.max(0, unicos.indexOf(nombre.trim().toLowerCase())) % 6) + 1;
};

export const inicial = (nombre: string) => (nombre.trim()[0] ?? "?").toLocaleUpperCase("es-MX");

/** El nombre de una persona, o la palabra que lo tapa si la persona ocultó sus datos. */
export const useNombre = () => {
  const oculto = useOculto();
  return (nombre: string) => (oculto ? PALABRA : nombre);
};

/** El círculo con la inicial; con los datos ocultos no dice ni la letra. */
export function Per({ nombre, color, tam }: { nombre: string; color: number; tam?: number }) {
  const oculto = useOculto();
  const estilo = { "--c": `var(--cat-${color})`, ...(tam ? { "--l": `${tam}px` } : {}) } as CSSProperties;
  return (
    <span className="tn-per" style={estilo} aria-hidden="true">
      {oculto ? "•" : inicial(nombre)}
    </span>
  );
}

const PUNTO = (k: number, n: number, r: number) => {
  const a = -Math.PI / 2 + (k * 2 * Math.PI) / n;
  return [50 + r * Math.cos(a), 50 + r * Math.sin(a)] as const;
};

export interface TurnoDeRueda {
  numero: number;
  nombre: string;
  tuyo: boolean;
  estado: "recibio" | "actual" | "espera";
}

/** Los turnos en rueda: el arco se llena hasta donde ya se recibió. */
export function Rueda({ turnos, nombres, centro, descripcion }: { turnos: TurnoDeRueda[]; nombres: string[]; centro: { grande: string; chico: string }; descripcion: string }) {
  const n = turnos.length;
  const radio = 40.5;
  const tam = n <= 12 ? 44 : n <= 24 ? 30 : 22;
  return (
    <div className="tn-rueda" role="img" aria-label={descripcion} style={{ "--lt": `${tam}px` } as CSSProperties}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {n > 1 &&
          turnos.map((t, k) => {
            const [x1, y1] = PUNTO(k, n, radio);
            const [x2, y2] = PUNTO(k + 1, n, radio);
            return <path key={t.numero} className={t.estado === "recibio" ? "hecho" : undefined} d={`M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radio} ${radio} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`} />;
          })}
      </svg>
      {turnos.map((t, k) => {
        const [x, y] = PUNTO(k, n, radio);
        const clases = ["tn-turno", t.estado === "recibio" ? "ya" : "", t.estado === "actual" ? "sigue" : "", t.tuyo ? "mio" : ""].filter(Boolean).join(" ");
        return (
          <span key={t.numero} className={clases} style={{ left: `${x.toFixed(2)}%`, top: `${y.toFixed(2)}%` }} aria-hidden="true">
            <Per nombre={t.tuyo ? "Tú" : t.nombre} color={colorDePersona(nombres, t.nombre)} />
            {n <= 24 && <em>{t.numero}</em>}
          </span>
        );
      })}
      <div className="tn-rueda-centro">
        <small>Cada turno</small>
        <strong>{centro.grande}</strong>
        <small>{centro.chico}</small>
      </div>
    </div>
  );
}

/** Para quien aún no tiene tandas: una rueda con una moneda en el centro. */
export function DibujoSinTandas() {
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label="Seis círculos en rueda alrededor de una moneda">
      <circle cx="100" cy="100" r="68" fill="none" stroke="var(--acento)" strokeOpacity=".3" strokeWidth="2" strokeDasharray="4 6" />
      {[0, 1, 2, 3, 4, 5].map((k) => {
        const a = -Math.PI / 2 + (k * Math.PI) / 3;
        return <circle key={k} cx={100 + 68 * Math.cos(a)} cy={100 + 68 * Math.sin(a)} r="15" fill="var(--suave)" stroke="var(--acento)" strokeWidth="2.5" />;
      })}
      <circle cx="100" cy="100" r="30" fill="var(--acento)" />
      <text x="100" y="111" textAnchor="middle" fontSize="32" fontWeight="600" fill="var(--sobre-acento)">
        $
      </text>
    </svg>
  );
}
