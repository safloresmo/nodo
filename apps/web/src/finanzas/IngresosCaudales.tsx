import { type CSSProperties, useSyncExternalStore } from "react";
import { pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type FuenteDeIngreso, alMes } from "./dibujos.ts";
import "./caudales.css";

export const TONOS_DE_INGRESO = ["var(--cat-1)", "var(--cat-5)", "var(--cat-4)", "var(--cat-3)", "var(--cat-6)", "var(--cat-2)"];
export const tonoDeIngreso = (i: number) => TONOS_DE_INGRESO[i % TONOS_DE_INGRESO.length]!;

const ANGOSTO = "(max-width: 520px)";
const alAngosto = (avisar: () => void) => {
  const m = window.matchMedia(ANGOSTO);
  m.addEventListener("change", avisar);
  return () => m.removeEventListener("change", avisar);
};
const MAXIMO = 48;

/** De dónde viene tu dinero: un caudal por fuente, tan grueso como lo que aporta al mes, todos hacia una sola caja. */
export function CaudalesDeIngreso({ fuentes }: { fuentes: FuenteDeIngreso[] }) {
  const oculto = useOculto();
  // en el teléfono cada fuente lleva tres renglones (nombre, frecuencia y monto): la fila es más alta
  const FILA = useSyncExternalStore(alAngosto, () => (window.matchMedia(ANGOSTO).matches ? 88 : 60), () => 60);
  const fluye = fuentes.map((f, i) => ({ f, i, v: f.moneda === "MXN" && (f.estado === "activo" || f.estado === "estimado") ? alMes(f) : null }));
  const con = fluye.filter((x): x is typeof x & { v: number } => x.v !== null && x.v > 0);
  const total = con.reduce((a, x) => a + x.v, 0);
  const mayor = Math.max(1, ...con.map((x) => x.v));
  const alto = fuentes.length * FILA;
  const grosor = (v: number) => (oculto ? 20 : Math.max(6, (v / mayor) * MAXIMO));
  const sumaGrosor = con.reduce((a, x) => a + grosor(x.v), 0) + Math.max(0, con.length - 1) * 4;
  let y = (alto - sumaGrosor) / 2;
  const bandas = con.map((x) => {
    const g = grosor(x.v);
    const centroIzq = x.i * FILA + FILA / 2;
    const finTop = y;
    y += g + 4;
    const a0 = centroIzq - g / 2;
    const b0 = finTop;
    // la banda sale a la izquierda con su grosor y llega apilada a la caja, con una curva suave
    const d = `M0 ${a0}C45 ${a0} 55 ${b0} 100 ${b0}V${b0 + g}C55 ${b0 + g} 45 ${a0 + g} 0 ${a0 + g}Z`;
    return { ...x, d };
  });
  const sinMonto = fluye.filter((x) => x.v === null && x.f.estado !== "cancelado");
  return (
    <div className="cau">
      <ul className="cau-fuentes" style={{ "--fila": `${FILA}px` } as CSSProperties}>
        {fuentes.map((f, i) => {
          const v = fluye[i]!.v;
          return (
            <li key={f.ingreso} style={{ "--tono": tonoDeIngreso(i) } as CSSProperties} className={v === null ? "sin" : undefined}>
              <span className="cau-nombre">{f.nombre}</span>
              <small>
                {f.estado === "pausado" || f.estado === "cancelado" ? (f.estado === "pausado" ? "Pausado" : "Cancelado") : v === null ? "sin monto o sin frecuencia" : f.estado === "estimado" ? "al mes, estimado" : "al mes"}
              </small>
              {v !== null && <b><Mascara texto={pesos(v)} /></b>}
            </li>
          );
        })}
      </ul>
      <svg className="cau-flujo" viewBox={`0 0 100 ${alto}`} preserveAspectRatio="none" style={{ height: alto }} aria-hidden="true" focusable="false">
        {bandas.map((b) => (
          <path key={b.f.ingreso} d={b.d} style={{ fill: tonoDeIngreso(b.i) }} className={b.f.estado === "estimado" ? "est" : undefined} />
        ))}
      </svg>
      <div className="cau-caja" style={{ minHeight: alto }}>
        <div className="cau-caja-dentro" style={{ height: Math.max(sumaGrosor + 16, 56) }}>
          <small>Entra al mes</small>
          <b><Mascara texto={pesos(total)} /></b>
        </div>
      </div>
      {sinMonto.length > 0 && <p className="pie cau-pie">Lo que no tiene monto o frecuencia no se suma.</p>}
    </div>
  );
}
