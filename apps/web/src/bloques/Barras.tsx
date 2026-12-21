import { useId, useRef } from "react";
import { diaMes, esFecha, fechaCorta } from "../lib/formato.ts";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { compacto, corto, marcas, useAncho } from "./graficas/util.ts";
import "./graficas.css";

// Con más columnas que esto el valor ya no cabe sobre cada una: se lee al tocarla.
const CON_VALOR = 8;

export function Barras({ d, titulo, coleccion, forma, periodo, vacio }: { d: Ok<"barras">; titulo: string; coleccion: string; forma: string; periodo?: string | undefined; vacio?: { texto: string; falta: string } | undefined }) {
  // sin barras, o todas en cero: el eje saldría roto ($0, $0, -$0) y la lectura «La mayor: …, $0.00»
  if (!d.barras.length) return <SinDatos texto={vacio?.texto ?? "Aún no hay registros que agrupar en barras."} falta={vacio?.falta ?? "Cada barra necesita al menos un registro con el campo por el que se agrupa."} coleccion={coleccion || undefined} />;
  if (d.barras.every((b) => b.valor === 0)) return <SinDatos texto={vacio?.texto ?? "Todo está en cero en este periodo."} coleccion={coleccion || undefined} />;
  return forma === "filas" ? <Filas key="filas" d={d} titulo={titulo} periodo={periodo} /> : <Columnas key="col" d={d} titulo={titulo} periodo={periodo} />;
}

const MES_CORTO = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });
/** El nombre de una barra: si agrupa por fecha, el periodo («dic», «21 sep» o «lun 21») y si no, el texto tal cual. */
const etiquetaPeriodo = (e: string, periodo?: string) => (!esFecha(e) ? e : periodo === "mes" ? MES_CORTO.format(new Date(`${e}T00:00:00Z`)).replace(".", "") : periodo === "semana" ? diaMes(e) : fechaCorta(e));

function Columnas({ d, titulo, periodo }: { d: Ok<"barras">; titulo: string; periodo?: string | undefined }) {
  const etiquetaDe = (e: string) => etiquetaPeriodo(e, periodo);
  const caja = useRef<HTMLDivElement>(null);
  const ancho = useAncho(caja);
  const id = useId();
  useAlEntrar(caja, (el) => el.querySelectorAll(".col-barra").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleY(.3)" }, { opacity: 1, transform: "none" }], 300, 120 + i * 40)));
  const { activo, setActivo, lienzo } = useActivo(d.barras.length);
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const n = d.barras.length;
  const valores = d.barras.map((b) => b.valor);
  const eje = marcas(Math.min(0, ...valores), Math.max(0, ...valores), ancho < 480 ? 3 : 4);
  const etiquetasY = eje.ticks.map((t) => compacto(t, d.formato, d.moneda));
  const izq = Math.max(...etiquetasY.map((e) => e.length)) * 6.6 + 10;
  const alto = ancho < 480 ? 180 : 210;
  const M = { t: 18, r: 8, b: 26, l: izq };
  const w = Math.max(ancho - M.l - M.r, 40);
  const h = alto - M.t - M.b;
  const y = (v: number) => M.t + h - ((v - eje.min) / (eje.max - eje.min)) * h;
  const cero = y(0);
  const ranura = w / n;
  const grosor = Math.min(Math.max(ranura * 0.66, 6), 56);
  const anchoEtiqueta = Math.max(...d.barras.map((b) => etiquetaDe(b.etiqueta).length)) * 6.6 + 8;
  const cada = Math.max(1, Math.ceil(anchoEtiqueta / ranura));
  // el valor sobre cada columna solo si cabe sin pisar a la vecina; si no, se lee al tocarla
  const caben = ranura >= Math.max(...valores.map((v) => compacto(v, d.formato, d.moneda).length)) * 6.6 + 6;
  const mayor = d.barras.reduce((a, b) => (Math.abs(b.valor) > Math.abs(a.valor) ? b : a));
  // en el teléfono no caben todos los valores: se rotulan siempre la última barra y la mayor
  const rotulada = (i: number) => ancho < 480 && (i === n - 1 || d.barras[i] === mayor);
  const lectura = activo !== null ? <><b>{etiquetaDe(d.barras[activo]!.etiqueta)}</b>: {texto(d.barras[activo]!.valor)}</> : <>La mayor: <b>{etiquetaDe(mayor.etiqueta)}</b>, {texto(mayor.valor)}.{valores.some((v) => v < 0) && " Las rayadas son negativas."}</>;
  return (
    <div className="grafica">
      <div ref={caja} className="plano" {...lienzo} aria-label={`${titulo}: ${n} barras. Usa las flechas para recorrerlas.`}>
        <svg width={ancho} height={alto} role="presentation">
          <defs>
            <pattern id={`${id}-neg`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="3" height="6" className="rayado" />
            </pattern>
          </defs>
          {eje.ticks.map((t, k) => (
            <g key={t}>
              <line className="rejilla-y" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)} />
              <text className="eje-texto" x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">{etiquetasY[k]}</text>
            </g>
          ))}
          {d.barras.map((b, i) => {
            const cx = M.l + ranura * (i + 0.5);
            const alta = Math.abs(y(b.valor) - cero);
            const neg = b.valor < 0;
            return (
              <g key={`${b.etiqueta}-${i}`} onPointerEnter={() => setActivo(i)} onPointerDown={() => setActivo(i)} onPointerLeave={(e) => e.pointerType === "mouse" && setActivo((a) => (a === i ? null : a))}>
                <rect x={M.l + ranura * i} width={ranura} y={M.t} height={h} fill="transparent" />
                <rect className={`col-barra${neg ? " neg" : ""}${activo === i ? " activa" : ""}`} x={cx - grosor / 2} width={grosor} y={neg ? cero : y(b.valor)} height={Math.max(alta, b.valor === 0 ? 0 : 1)} rx={4} style={{ transformOrigin: `${cx}px ${cero}px`, ...(neg ? { fill: `url(#${id}-neg)` } : {}) }} />
                {((n <= CON_VALOR && caben) || rotulada(i) || activo === i) && <text className="valor-barra" x={cx} y={neg ? y(b.valor) + 14 : y(b.valor) - 6} textAnchor="middle">{compacto(b.valor, d.formato, d.moneda)}</text>}
                {i % cada === 0 && <text className="eje-texto" x={cx} y={alto - 6} textAnchor="middle">{recorte(etiquetaDe(b.etiqueta), Math.max(4, Math.floor((ranura * cada) / 6.4)))}</text>}
              </g>
            );
          })}
          <line className="linea-cero" x1={M.l} x2={M.l + w} y1={cero} y2={cero} />
        </svg>
      </div>
      <Lectura>{lectura}</Lectura>
      {n < 3 && <p className="pie">Con {n === 1 ? "un solo dato" : "dos datos"} todavía no se ve una tendencia: aparece al sumar más periodos.</p>}
      <TablaAccesible titulo={titulo} columnas={["Barra", "Valor"]} filas={d.barras.map((b) => [etiquetaDe(b.etiqueta), texto(b.valor)])} />
    </div>
  );
}

const recorte = (t: string, max: number) => (t.length > max ? `${t.slice(0, Math.max(1, max - 1))}…` : t);

function Filas({ d, titulo, periodo }: { d: Ok<"barras">; titulo: string; periodo?: string | undefined }) {
  const etiquetaDe = (e: string) => etiquetaPeriodo(e, periodo);
  const caja = useRef<HTMLDivElement>(null);
  const id = useId();
  useAlEntrar(caja, (el) => el.querySelectorAll(".fila-barra i").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleX(0)" }, { opacity: 1, transform: "none" }], 350, 100 + i * 45)));
  const { activo, sobre, lienzo } = useActivo(d.barras.length);
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const valores = d.barras.map((b) => b.valor);
  const lo = Math.min(0, ...valores);
  const hi = Math.max(0, ...valores);
  const span = hi - lo || 1;
  const cero = (-lo / span) * 100;
  const mayorFila = d.barras.reduce((a, b) => (Math.abs(b.valor) > Math.abs(a.valor) ? b : a));
  const lectura = activo !== null ? <><b>{etiquetaDe(d.barras[activo]!.etiqueta)}</b>: {texto(d.barras[activo]!.valor)}</> : d.barras.every((b) => b.valor === mayorFila.valor) ? <>Todas valen {texto(mayorFila.valor)}.</> : <>La mayor: <b>{etiquetaDe(mayorFila.etiqueta)}</b>, {texto(mayorFila.valor)}.</>;
  return (
    <div className="grafica">
      <div ref={caja} className="filas-barras" {...lienzo} aria-label={`${titulo}: ${d.barras.length} filas. Usa las flechas para recorrerlas.`}>
        {d.barras.map((b, i) => {
          const neg = b.valor < 0;
          const izq = ((Math.min(0, b.valor) - lo) / span) * 100;
          return (
            <div key={`${b.etiqueta}-${i}`} className={`fila-barra${activo === i ? " activa" : ""}`} {...sobre(i)} data-id={id}>
              <span className="fila-etiqueta" title={etiquetaDe(b.etiqueta)}>{etiquetaDe(b.etiqueta)}</span>
              <span className="fila-pista">
                <i className={neg ? "neg" : undefined} style={{ left: `${izq}%`, width: `${(Math.abs(b.valor) / span) * 100}%`, transformOrigin: neg ? "right" : "left" }} />
                {lo < 0 && <u style={{ left: `${cero}%` }} />}
              </span>
              <span className="fila-valor">{compacto(b.valor, d.formato, d.moneda)}</span>
            </div>
          );
        })}
      </div>
      <Lectura>{lectura}</Lectura>
      <TablaAccesible titulo={titulo} columnas={["Fila", "Valor"]} filas={d.barras.map((b) => [etiquetaDe(b.etiqueta), texto(b.valor)])} />
    </div>
  );
}
