import { pesosToCents } from "@nodo/core";
import { useRef } from "react";
import { Lectura, TablaAccesible, useActivo } from "../bloques/graficas/Comunes.tsx";
import { compacto, marcas, useAncho } from "../bloques/graficas/util.ts";
import "../bloques/graficas.css";
import { useAccion } from "../lib/api.ts";
import { conMenos, pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area } from "../marco/areas.tsx";

interface Dia {
  fecha: string;
  saldo: string;
  movimientos: { concepto: string; monto: string; tipo: string }[];
}
interface Saldo {
  desde: string;
  hasta: string;
  dias: Dia[];
  mas_bajo: { fecha: string; saldo: string };
  primer_negativo: string | null;
  sin_contar_otras_monedas: boolean;
  ingresos_sin_cuenta: string[];
}

const centavos = (v: string) => pesosToCents(v) ?? 0;
const DIA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" });
/** «14 de enero» */
const diaLargo = (iso: string) => DIA.format(new Date(`${iso}T00:00:00Z`));
const cortoDia = (iso: string) => `${Number(iso.slice(8))}/${iso.slice(5, 7)}`;
const dia = (iso: string, base: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${base}T00:00:00Z`)) / 86_400_000);

/** Cómo quedará el dinero de diario los próximos 30 días con lo que ya está anotado; sin movimientos anotados, no sale. */
export function SaldoPorDia({ area }: { area: Area }) {
  const lectura = useAccion<{ saldo_por_dia: Saldo | null }>("finanzas.resumen", { area: area.area, campos: ["saldo_por_dia"] });
  const s = lectura.datos?.saldo_por_dia;
  if (!s || !s.dias.some((d) => d.movimientos.length)) return null;
  return <Tarjeta s={s} />;
}

function Tarjeta({ s }: { s: Saldo }) {
  const caja = useRef<HTMLDivElement>(null);
  const ancho = useAncho(caja);
  const n = s.dias.length;
  const { activo, sobre, lienzo } = useActivo(n);
  const valores = s.dias.map((d) => centavos(d.saldo));
  const bajo = centavos(s.mas_bajo.saldo);
  const eje = marcas(Math.min(0, ...valores), Math.max(0, ...valores), 3);
  const etiquetasY = eje.ticks.map((t) => compacto(t, "dinero"));
  const alto = ancho < 480 ? 180 : 210;
  const M = { t: 14, r: 10, b: 26, l: Math.max(...etiquetasY.map((e) => e.length)) * 6.6 + 10 };
  const w = Math.max(ancho - M.l - M.r, 40);
  const h = alto - M.t - M.b;
  const largo = dia(s.hasta, s.desde) || 1;
  const x = (i: number) => M.l + (dia(s.dias[i]!.fecha, s.desde) / largo) * w;
  const y = (v: number) => M.t + h - ((v - eje.min) / (eje.max - eje.min)) * h;
  // escalones: el saldo se mantiene hasta el siguiente día con movimiento
  const trazo = s.dias.map((_, i) => (i === 0 ? `M${x(0)},${y(valores[0]!)}` : `H${x(i)}V${y(valores[i]!)}`)).join("");
  const iBajo = s.dias.findIndex((d) => d.fecha === s.mas_bajo.fecha);
  const frase =
    bajo < 0 ? (
      <>El {diaLargo(s.mas_bajo.fecha)} te faltarían <b><Mascara texto={pesos(-bajo)} /></b>.</>
    ) : (
      <>El día más bajo es el {diaLargo(s.mas_bajo.fecha)}, con <b><Mascara texto={pesos(bajo)} /></b>.</>
    );
  const movimiento = (m: Dia["movimientos"][number]) => `${m.concepto} ${centavos(m.monto) < 0 ? "−" : "+"}${pesos(Math.abs(centavos(m.monto)))}`;
  const d = activo !== null ? s.dias[activo]! : null;
  return (
    <section className="hoja fin-saldo" data-area="finanzas" aria-label="¿Te alcanza los próximos 30 días?">
      <h2>¿Te alcanza los próximos 30 días?</h2>
      <p className="fin-saldo-frase">{frase}</p>
      <div className="grafica">
        <div ref={caja} className="plano" {...lienzo} aria-label={`Saldo de los próximos 30 días: ${n} días con cambios. Usa las flechas para recorrerlos.`}>
          <svg width={ancho} height={alto} role="presentation">
            {eje.ticks.map((t, k) => (
              <g key={t}>
                <line className="rejilla-y" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)} />
                <text className="eje-texto" x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">{etiquetasY[k]}</text>
              </g>
            ))}
            <line className="linea-cero" x1={M.l} x2={M.l + w} y1={y(0)} y2={y(0)} />
            <path className="linea-trazo" d={trazo} />
            <text className="eje-texto" x={M.l} y={alto - 6} textAnchor="start">{cortoDia(s.desde)}</text>
            <text className="eje-texto" x={M.l + w} y={alto - 6} textAnchor="end">{cortoDia(s.hasta)}</text>
            {iBajo >= 0 && <circle className="punto-final" cx={x(iBajo)} cy={y(bajo)} r={5} />}
            {d && (
              <g className="guia">
                <line x1={x(activo!)} x2={x(activo!)} y1={M.t} y2={M.t + h} />
                <circle cx={x(activo!)} cy={y(valores[activo!]!)} r={5} />
              </g>
            )}
            {s.dias.map((_, i) => {
              const izq = i === 0 ? M.l : (x(i - 1) + x(i)) / 2;
              const der = i === n - 1 ? M.l + w : (x(i) + x(i + 1)) / 2;
              return <rect key={i} x={izq} width={Math.max(der - izq, 1)} y={M.t} height={h} fill="transparent" {...sobre(i)} />;
            })}
          </svg>
        </div>
        <Lectura>
          {d ? (
            <>
              <b>{diaLargo(d.fecha)}</b>: <Mascara texto={pesos(centavos(d.saldo))} />
              {d.movimientos.length > 0 && <> · {d.movimientos.map(movimiento).join(", ")}</>}
            </>
          ) : (
            "Toca un día para ver qué se mueve."
          )}
        </Lectura>
        <TablaAccesible
          titulo="¿Te alcanza los próximos 30 días?"
          columnas={["Día", "Saldo", "Movimientos"]}
          filas={s.dias.map((x) => [diaLargo(x.fecha), conMenos(pesos(centavos(x.saldo))), x.movimientos.map(movimiento).join(", ") || "Ninguno"])}
        />
      </div>
      <p className="pie">
        Cuenta solo lo que ya anotaste: ingresos, cargos fijos y pagos. No incluye tu ahorro, el súper ni otros gastos sin fecha; con tu gasto de siempre, está en Proyecciones.
        {s.ingresos_sin_cuenta.length > 0 && ` No suma ${s.ingresos_sin_cuenta.join(", ")}: falta decir en qué cuenta cae.`}
        {s.sin_contar_otras_monedas && " No cuenta las cuentas en otra moneda."}
      </p>
    </section>
  );
}
