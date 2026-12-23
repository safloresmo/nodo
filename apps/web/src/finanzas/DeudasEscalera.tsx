import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { accion } from "../lib/api.ts";
import { hoyLocal, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type DeudaDeEscalera, type Fila, serieDeDeuda } from "./dibujos.ts";
import "./escalera.css";

export const TONOS_DE_DEUDA = ["var(--cat-3)", "var(--cat-2)", "var(--cat-1)", "var(--cat-4)", "var(--cat-5)", "var(--cat-6)"];
export const tonoDeDeuda = (i: number) => TONOS_DE_DEUDA[i % TONOS_DE_DEUDA.length]!;

const cents = (m: string) => Math.round(Number(m) * 100);
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesAnio = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const MAX_COLUMNAS = 48;

/** Las deudas como una escalera que baja a cero, un escalón por mes, cada deuda con su tono. */
export function EscaleraDeDeudas({ areaId, deudas, encabezado }: { areaId: string; deudas: DeudaDeEscalera[]; encabezado: ReactNode }) {
  const oculto = useOculto();
  const hoy = hoyLocal();
  const [tablas, setTablas] = useState<Record<string, Fila[]> | null>(null);
  const clave = deudas.map((d) => `${d.cuenta}:${d.debe}:${d.pago_mensual}`).join("|");
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const salida: Record<string, Fila[]> = {};
      for (const d of deudas) {
        if (!d.pago_mensual || !d.liquidacion || d.liquidacion.sin_fin || cents(d.debe) <= 0) continue;
        try {
          const r = await accion<{ deudas: { amortizacion?: Fila[] }[] }>("finanzas.deudas", { area: areaId, cuenta: d.cuenta });
          if (r.deudas[0]?.amortizacion) salida[d.cuenta] = r.deudas[0].amortizacion;
        } catch {
          // sin su tabla, esa deuda baja en partes iguales o no sale
        }
      }
      if (vivo) setTablas(salida);
    })();
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaId, clave]);

  const pesosSolo = deudas.filter((d) => d.moneda === "MXN");
  const series = pesosSolo.map((d) => ({ d, i: deudas.indexOf(d), s: tablas ? serieDeDeuda(d, tablas[d.cuenta], hoy) : null }));
  const conSerie = series.filter((x): x is typeof x & { s: number[] } => x.s !== null);
  const sinFin = series.filter((x) => x.d.liquidacion?.sin_fin && cents(x.d.debe) > 0);
  const sinCalcular = series.filter((x) => x.s === null && !x.d.liquidacion?.sin_fin && cents(x.d.debe) > 0);
  const largo = Math.max(1, ...conSerie.map((x) => x.s.length));
  // los que no se liquidan se quedan quietos todo el tramo
  const horizonte = largo;
  const columnas = Math.min(horizonte, MAX_COLUMNAS);
  const paso = horizonte / columnas;
  const filasDeLaDeuda = (x: { s: number[] }, j: number) => x.s[Math.min(j, x.s.length - 1)] ?? 0;
  const mes0 = (j: number) => Math.min(horizonte - 1, Math.round(j * paso));
  const total = (j: number) => conSerie.reduce((a, x) => a + (j < x.s.length ? filasDeLaDeuda(x, j) : 0), 0) + sinFin.reduce((a, x) => a + cents(x.d.debe), 0);
  const tope = Math.max(1, total(0));
  const finMeses = conSerie.length ? largo - 1 : 0;
  const fechaFin = (() => {
    const [a, m] = [Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 1 + finMeses];
    return `${a + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
  })();
  if (deudas.every((d) => cents(d.debe) <= 0)) return null;
  const cols = Array.from({ length: columnas }, (_, c) => mes0(c));
  return (
    <div className="esc-hoja">
      <div className="esc-texto">{encabezado}</div>
      <div className="esc-pie-leyenda">
        <ul className="esc-leyenda">
          {series.map((x) => (
            <li key={x.d.cuenta} style={{ "--tono": tonoDeDeuda(x.i) } as CSSProperties}>
              <i aria-hidden="true" />
              <span>{x.d.nombre}</span>
              <small>
                {cents(x.d.debe) <= 0 ? "Sin deuda" : x.s ? `en cero ${x.s.length - 1 === 0 ? "este mes" : mesAnio(fechaDeMes(hoy, x.s.length - 1))}` : x.d.liquidacion?.sin_fin ? "no baja con ese pago" : "sin fecha: faltan datos"}
              </small>
              <b><Mascara texto={pesos(cents(x.d.debe))} /></b>
            </li>
          ))}
        </ul>
        {sinCalcular.length > 0 && <p className="pie esc-pie">Lo que no tiene fecha no entra en la escalera.</p>}
      </div>
      <div className="esc">
      <div className="esc-dibujo" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${columnas}, minmax(0, 1fr))` }}>
        {cols.map((j, c) => (
          <div key={c} className="esc-col">
            {[...conSerie.map((x) => ({ i: x.i, v: j < x.s.length ? filasDeLaDeuda(x, j) : 0, mal: false })), ...sinFin.map((x) => ({ i: x.i, v: cents(x.d.debe), mal: true }))].map((p) => (
              <i key={p.i} className={p.mal ? "mal" : undefined} style={{ height: `${oculto ? (conSerie.length + sinFin.length === 0 ? 0 : 100 * (1 - j / horizonte) / Math.max(1, conSerie.length + sinFin.length)) : (p.v / tope) * 100}%`, background: tonoDeDeuda(p.i) }} />
            ))}
          </div>
        ))}
      </div>
      <div className="esc-eje" aria-hidden="true">
        <span>hoy</span>
        <span>{conSerie.length ? mesAnio(fechaFin) : ""}</span>
      </div>
      </div>
    </div>
  );
}

function fechaDeMes(hoy: string, n: number) {
  const m = Number(hoy.slice(5, 7)) - 1 + n;
  return `${Number(hoy.slice(0, 4)) + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
}
