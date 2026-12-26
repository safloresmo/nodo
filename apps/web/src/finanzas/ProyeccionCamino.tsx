import { pesosToCents } from "@nodo/core";
import type { CSSProperties, ReactNode } from "react";
import { pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { mesLegible } from "./comun.tsx";
import "./camino.css";

interface Cuenta {
  clase: string;
  nombre: string;
  moneda: string;
  saldo: string;
  meses: { mes: string; saldo: string }[];
}
interface Entrada {
  mes: string;
  entradas: string;
}

const LIQUIDAS = ["efectivo", "corriente", "ahorro"];
const c = (v: string) => pesosToCents(v) ?? 0;
const dinero = (v: number) => (v < 0 ? `−${pesos(-v)}` : pesos(v));

export interface Bandera {
  indice: number;
  texto: string;
  tipo: "cobro" | "deuda";
}

/** El camino del dinero que tienes a mano, mes a mes, con una bandera donde algo cambia y el punto más bajo señalado. */
export function CaminoDelSaldo({ meses, cuentas, flujo, encabezado }: { meses: string[]; cuentas: Cuenta[]; flujo: Entrada[]; encabezado: ReactNode }) {
  const oculto = useOculto();
  const liquidas = cuentas.filter((x) => LIQUIDAS.includes(x.clase) && x.moneda === "MXN");
  if (liquidas.length === 0 || meses.length === 0) return null;
  const valores = [liquidas.reduce((a, x) => a + c(x.saldo), 0), ...meses.map((_, j) => liquidas.reduce((a, x) => a + c(x.meses[j]?.saldo ?? "0"), 0))];
  const etiquetas = ["Hoy", ...meses.map(mesLegible)];
  const banderas: Bandera[] = [];
  flujo.forEach((f, j) => {
    const antes = j === 0 ? null : c(flujo[j - 1]!.entradas);
    const ahora = c(f.entradas);
    if (ahora > 0 && (antes === null ? true : ahora !== antes)) banderas.push({ indice: j + 1, texto: antes === null ? `Entran ${dinero(ahora)} este mes` : `Lo que entra pasa a ${dinero(ahora)} al mes`, tipo: "cobro" });
  });
  for (const x of cuentas.filter((y) => !LIQUIDAS.includes(y.clase) && ["credito", "prestamo"].includes(y.clase))) {
    const antes = [c(x.saldo), ...x.meses.map((m) => c(m.saldo))];
    const i = antes.findIndex((v, k) => k > 0 && v >= 0 && antes[k - 1]! < 0);
    if (i > 0) banderas.push({ indice: i, texto: `${x.nombre} queda en cero`, tipo: "deuda" });
  }
  banderas.sort((a, b) => a.indice - b.indice);
  const bajo = Math.min(...valores);
  const iBajo = valores.indexOf(bajo);
  const tope = Math.max(...valores, 0);
  const piso = Math.min(bajo, 0);
  const rango = Math.max(tope - piso, 1);
  const pos = (v: number) => (oculto ? 50 : 8 + ((v - piso) / rango) * 78);
  const n = valores.length;
  const xs = (i: number) => ((i + 0.5) / n) * 100;
  const camino = valores.map((v, i) => `${i === 0 ? "M" : "L"}${xs(i).toFixed(2)} ${(100 - pos(v)).toFixed(2)}`).join("");
  const cero = 100 - pos(0);
  return (
    <section className="hoja pat cam" data-area="finanzas" aria-label="El camino de tu dinero">
      <div className="cam-cab">{encabezado}</div>
      <div className="cam-dibujo" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {!oculto && piso < 0 && <line className="cero" x1="0" x2="100" y1={cero} y2={cero} />}
          <path className="camino" d={camino} />
        </svg>
        {valores.map((v, i) => (
          <i key={i} className={`punto${i === iBajo && !oculto ? " bajo" : ""}${v < 0 ? " neg" : ""}`} style={{ left: `${xs(i)}%`, bottom: `${pos(v)}%` }} />
        ))}
        {banderas.map((b, k) => (
          <b key={k} className={`bandera ${b.tipo}`} style={{ left: `${xs(b.indice)}%`, "--k": banderas.slice(0, k).filter((o) => o.indice === b.indice).length } as CSSProperties}>{k + 1}</b>
        ))}
        {!oculto && iBajo >= 0 && valores.length > 2 && (
          <span className="rotulo-bajo" style={{ left: `${Math.min(Math.max(xs(iBajo), 12), 88)}%`, bottom: `${pos(bajo) - 14}%` }}>el más bajo</span>
        )}
      </div>
      <div className="cam-meses" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {etiquetas.map((e, i) => (
          <span key={i} className={i === iBajo ? "bajo" : undefined}>{n > 14 && i % 2 === 1 ? "" : e}</span>
        ))}
      </div>
      <ol className="cam-lista">
        {banderas.map((b, k) => (
          <li key={k} className={b.tipo}>
            <b className="bandera">{k + 1}</b>
            <span>{etiquetas[b.indice]}</span>
            <span>{oculto ? b.texto.replace(/[−\d$,.]+/g, "").replace(/\s{2,}/g, " ") : b.texto}</span>
          </li>
        ))}
        <li className="bajo">
          <b className="bandera" aria-hidden="true">↓</b>
          <span>{etiquetas[iBajo]}</span>
          <span>
            El punto más bajo de tu dinero a mano: <Mascara texto={dinero(bajo)} />
          </span>
        </li>
      </ol>
    </section>
  );
}
