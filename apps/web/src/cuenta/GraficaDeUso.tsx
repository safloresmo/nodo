import { useId, useRef } from "react";
import { Lectura, TablaAccesible, useActivo } from "../bloques/graficas/Comunes.tsx";
import { compacto, marcas, useAncho } from "../bloques/graficas/util.ts";
import { diaMes, numero } from "../lib/formato.ts";
import "../bloques/graficas.css";

export interface Serie {
  nombre: string;
  valores: number[];
  /** La segunda serie va rayada: así se distingue sin depender del color. */
  rayada?: boolean;
}

/** Columnas por día, apiladas si hay más de una serie. Con el mismo eje, lectura y tabla que las demás gráficas. */
export function GraficaDeUso({ titulo, fechas, series, resumen }: { titulo: string; fechas: string[]; series: Serie[]; resumen: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const ancho = useAncho(caja);
  const id = useId();
  const n = fechas.length;
  const totales = fechas.map((_, i) => series.reduce((s, x) => s + (x.valores[i] ?? 0), 0));
  const { activo, sobre, lienzo } = useActivo(n);
  const eje = marcas(0, Math.max(1, ...totales), ancho < 480 ? 3 : 4);
  const etiquetasY = eje.ticks.map((t) => compacto(t, "numero"));
  const izq = Math.max(...etiquetasY.map((e) => e.length)) * 6.6 + 10;
  const alto = ancho < 480 ? 170 : 200;
  const M = { t: 12, r: 6, b: 26, l: izq };
  const w = Math.max(ancho - M.l - M.r, 40);
  const h = alto - M.t - M.b;
  const y = (v: number) => M.t + h - ((v - eje.min) / (eje.max - eje.min)) * h;
  const ranura = w / n;
  const grosor = Math.min(Math.max(ranura * 0.66, 2), 40);
  const cada = Math.max(1, Math.ceil(52 / ranura));
  const dia = (i: number) => diaMes(fechas[i]!);
  const detalle = (i: number) => series.map((s) => `${numero(s.valores[i] ?? 0)} ${s.nombre.toLowerCase()}`).join(", ");
  return (
    <div className="grafica">
      {series.length > 1 && (
        <ul className="leyenda-linea">
          {series.map((s) => (
            <li key={s.nombre}>
              <i className={`uso-muestra${s.rayada ? " rayada" : ""}`} aria-hidden="true" />
              {s.nombre}
            </li>
          ))}
        </ul>
      )}
      <div ref={caja} className="plano" {...lienzo} aria-label={`${titulo}: ${n} días. Usa las flechas para recorrerlos.`}>
        <svg width={ancho} height={alto} role="presentation">
          <defs>
            <pattern id={`${id}-r`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="3" height="6" className="rayado" />
            </pattern>
          </defs>
          {eje.ticks.map((t, k) => (
            <g key={t}>
              <line className="rejilla-y" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)} />
              <text className="eje-texto" x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">{etiquetasY[k]}</text>
            </g>
          ))}
          {fechas.map((f, i) => {
            const cx = M.l + ranura * (i + 0.5);
            let base = 0;
            return (
              <g key={f} {...sobre(i)}>
                <rect x={M.l + ranura * i} width={ranura} y={M.t} height={h} fill="transparent" />
                {series.map((s) => {
                  const v = s.valores[i] ?? 0;
                  const r = (
                    <rect key={s.nombre} className={`col-barra${activo === i ? " activa" : ""}`} x={cx - grosor / 2} width={grosor} y={y(base + v)} height={Math.max(y(base) - y(base + v), v ? 1 : 0)} style={s.rayada ? { fill: `url(#${id}-r)`, stroke: "var(--acento)", strokeWidth: 1 } : undefined} />
                  );
                  base += v;
                  return r;
                })}
                {i % cada === 0 && <text className="eje-texto" x={cx} y={alto - 6} textAnchor="middle">{dia(i)}</text>}
              </g>
            );
          })}
          <line className="linea-cero" x1={M.l} x2={M.l + w} y1={y(0)} y2={y(0)} />
        </svg>
      </div>
      <Lectura>{activo !== null ? <><b>{dia(activo)}</b>: {series.length > 1 ? `${numero(totales[activo]!)} en total (${detalle(activo)})` : numero(totales[activo]!)}</> : resumen}</Lectura>
      <TablaAccesible titulo={titulo} columnas={["Día", ...series.map((s) => s.nombre)]} filas={fechas.map((_, i) => [dia(i), ...series.map((s) => numero(s.valores[i] ?? 0))])} />
    </div>
  );
}
