import { arrancaEnCero } from "@nodo/blocks/cliente";
import { useRef, useState } from "react";
import { diaMes, fechaCorta, mesDe } from "../lib/formato.ts";
import { taparImportes } from "../lib/oculto.ts";
import { Campo } from "../ui/Campo.tsx";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { compacto, corto, marcas, useAncho } from "./graficas/util.ts";
import "./graficas.css";

const dia = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const MES_CORTO = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });
const esFinDeMes = (iso: string) => new Date(dia(iso) + 86_400_000).getUTCDate() === 1;

/** El nombre largo de un periodo, para la lectura: «la semana del 7 dic», «diciembre de 2026». */
const periodo = (iso: string, agrupar: string) => (agrupar === "mes" && (iso.endsWith("-01") || esFinDeMes(iso)) ? mesDe(iso) : agrupar === "semana" ? `la semana del ${diaMes(iso)}` : fechaCorta(iso));
/** La etiqueta corta de un punto en el eje horizontal. */
const rotulo = (iso: string, agrupar: string, variosAnios: boolean) => {
  if (agrupar === "mes" && (iso.endsWith("-01") || esFinDeMes(iso))) return `${MES_CORTO.format(new Date(dia(iso))).replace(".", "")}${variosAnios ? ` ${iso.slice(2, 4)}` : ""}`;
  return diaMes(iso);
};

export function Linea({ d, titulo, agrupar, coleccion, forma, desdeCero }: { d: Ok<"linea">; titulo: string; agrupar: string; coleccion: string; forma: string; desdeCero?: boolean }) {
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const { puntos } = d;
  if (puntos.length < 2) {
    return (
      <SinDatos
        texto={puntos.length ? `Solo hay un periodo con datos (${periodo(puntos[0]!.fecha, agrupar)}, ${texto(puntos[0]!.valor)}).` : "Aún no hay registros con fecha y valor para trazar la gráfica."}
        falta={puntos.length ? "La gráfica aparece con el segundo periodo." : undefined}
        coleccion={coleccion || undefined}
      />
    );
  }
  if (!puntos.some((p) => p.detalle) && puntos.every((p) => p.valor === 0)) return <SinDatos texto="Todo está en cero en este periodo." coleccion={coleccion || undefined} />;
  if (puntos.some((p) => p.detalle)) return <PorFechas d={d} titulo={titulo} agrupar={agrupar} forma={forma} desdeCero={desdeCero} />;
  return <Plano key={forma} d={d} titulo={titulo} agrupar={agrupar} forma={forma} desdeCero={desdeCero} />;
}

const MESES = [1, 2, 3, 6];
const masMeses = (iso: string, n: number) => {
  const f = new Date(dia(iso));
  f.setUTCMonth(f.getUTCMonth() + n);
  return f.toISOString().slice(0, 10);
};

/** Una serie de días con lo que pasa en cada uno: se elige cuántos meses ver, o desde y hasta qué fecha. */
function PorFechas({ d, titulo, ...resto }: { d: Ok<"linea">; titulo: string; agrupar: string; forma: string; desdeCero?: boolean | undefined }) {
  const primera = d.puntos[0]!.fecha;
  const ultima = d.puntos.at(-1)!.fecha;
  const [meses, setMeses] = useState<number | null>(2);
  const [desde, setDesde] = useState(primera);
  const [hasta, setHasta] = useState(masMeses(primera, 2));
  const elegir = (n: number) => {
    setMeses(n);
    setDesde(primera);
    setHasta(masMeses(primera, n));
  };
  const puntos = d.puntos.filter((p) => p.fecha >= desde && p.fecha <= hasta);
  return (
    <>
      <div className="segmentos periodos" role="group" aria-label="Fechas de la gráfica">
        {MESES.map((n) => (
          <button key={n} type="button" aria-pressed={meses === n} onClick={() => elegir(n)}>{n} {n === 1 ? "mes" : "meses"}</button>
        ))}
        <button type="button" aria-pressed={meses === null} onClick={() => setMeses(null)}>Fechas</button>
      </div>
      {meses === null && (
        <div className="rango-fechas">
          <Campo etiqueta="Desde" type="date" value={desde} min={primera} max={ultima} onChange={(e) => setDesde(e.target.value)} />
          <Campo etiqueta="Hasta" type="date" value={hasta} min={primera} max={ultima} onChange={(e) => setHasta(e.target.value)} />
        </div>
      )}
      {puntos.length < 2 ? (
        <SinDatos texto="No hay días que mostrar entre esas fechas." falta={`Elige dos fechas entre el ${fechaCorta(primera)} y el ${fechaCorta(ultima)}, la primera antes que la segunda.`} />
      ) : (
        <Plano key={`${desde}-${hasta}`} d={{ ...d, puntos }} titulo={titulo} {...resto} />
      )}
    </>
  );
}

function Plano({ d, titulo, agrupar: agruparPedido, forma, desdeCero }: { d: Ok<"linea">; titulo: string; agrupar: string; forma: string; desdeCero?: boolean | undefined }) {
  const caja = useRef<HTMLDivElement>(null);
  const ancho = useAncho(caja);
  const { puntos, meta, referencia } = d;
  // una serie de días seguidos se rotula por día, aunque el tablero la agrupara por mes
  const agrupar = dia(puntos[1]!.fecha) - dia(puntos[0]!.fecha) === 86_400_000 ? "dia" : agruparPedido;
  const conDetalle = puntos.some((p) => p.detalle);
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const barras = forma === "barras";
  useAlEntrar(caja, (el) => {
    if (barras) el.querySelectorAll(".col-barra").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleY(.3)" }, { opacity: 1, transform: "none" }], 300, 120 + i * 30));
    else animar(el.querySelector(".plano-trazo"), [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], 600, 150);
  });
  const { activo, sobre, lienzo, setActivo } = useActivo(puntos.length);

  const alto = ancho < 480 ? 170 : 200;
  const todos = [...puntos.map((p) => p.valor), ...(referencia?.puntos.map((p) => p.valor) ?? []), ...(meta !== undefined ? [meta] : [])];
  // sin cero, el eje se ajusta al rango con un 10 % de margen y el área no se rellena hasta la base
  const conCero = arrancaEnCero(forma, desdeCero);
  const margen = (Math.max(...todos) - Math.min(...todos)) * 0.1;
  const lo = conCero ? Math.min(0, ...todos) : Math.min(...todos) - margen;
  const hi = conCero ? Math.max(0, ...todos) : Math.max(...todos) + margen;
  const eje = marcas(lo, hi, ancho < 480 ? 3 : 4);
  const etiquetaY = eje.ticks.map((t) => compacto(t, d.formato, d.moneda));
  const izq = Math.max(...etiquetaY.map((e) => e.length)) * 6.6 + 10;
  const M = { t: 10, r: 14, b: 26, l: izq };
  const w = Math.max(ancho - M.l - M.r, 40);
  const h = alto - M.t - M.b;
  const y = (v: number) => M.t + h - ((v - eje.min) / (eje.max - eje.min)) * h;
  const t0 = dia(puntos[0]!.fecha);
  const lapso = dia(puntos.at(-1)!.fecha) - t0 || 1;
  const x = (i: number, iso: string) => M.l + (barras ? ((i + 0.5) / puntos.length) * w : ((dia(iso) - t0) / lapso) * w);
  const cero = y(Math.max(eje.min, Math.min(0, eje.max)));
  const camino = (ps: { fecha: string; valor: number }[], conIndice = true) => ps.map((p, i) => `${i ? "L" : "M"}${(conIndice ? x(i, p.fecha) : M.l + ((dia(p.fecha) - t0) / lapso) * w).toFixed(1)} ${y(p.valor).toFixed(1)}`).join("");
  const trazo = camino(puntos);
  const variosAnios = puntos[0]!.fecha.slice(0, 4) !== puntos.at(-1)!.fecha.slice(0, 4);
  const cada = Math.max(1, Math.ceil(puntos.length / Math.max(2, Math.floor(w / 62))));
  const ultimo = puntos.at(-1)!;
  const regulares = Array.from({ length: Math.ceil(puntos.length / cada) }, (_, k) => k * cada);
  // el último punto también lleva etiqueta si no queda pegado a la anterior
  const candidatos = puntos.length - 1 - regulares.at(-1)! >= cada * 0.6 ? [...regulares, puntos.length - 1] : regulares;
  // ninguna etiqueta pisa a la anterior; si el último punto no cabe, cede la que estorba
  const indicesDeEje = candidatos.reduce<number[]>((ya, k) => {
    // la primera y la última se anclan por un borde, no por el centro: piden más aire que dos del medio
    const previo = ya.at(-1)!;
    if (ya.length && x(k, puntos[k]!.fecha) - x(previo, puntos[previo]!.fecha) < (previo === 0 || k === puntos.length - 1 ? 80 : 56)) return k === puntos.length - 1 && ya.length > 1 ? [...ya.slice(0, -1), k] : ya;
    return [...ya, k];
  }, []);
  const ancha = Math.min(Math.max((w / puntos.length) * 0.66, 4), 52);
  const menor = puntos.reduce((a, b) => (b.valor < a.valor ? b : a));
  const mayor = puntos.reduce((a, b) => (Math.abs(b.valor) > Math.abs(a.valor) ? b : a));

  const i = activo ?? null;
  const act = i === null ? null : puntos[i]!;
  const refEn = (fecha: string) => referencia?.puntos.find((p) => p.fecha === fecha);
  const lectura = act ? (
    <>
      <b>{periodo(act.fecha, agrupar)}</b>: {texto(act.valor)}
      {referencia && refEn(act.fecha) && <> · {referencia.nombre}: {texto(refEn(act.fecha)!.valor)}</>}
      {act.detalle && <span className="lectura-detalle">{taparImportes(act.detalle)}</span>}
    </>
  ) : conDetalle ? (
    <>
      Lo más bajo: <b>{texto(menor.valor)}</b>, el {diaMes(menor.fecha)}. Toca un punto para ver qué entra o sale ese día.
    </>
  ) : (
    <>
      {referencia ? (d.nombre ?? "Último valor") : "Último valor"}: <b>{texto(ultimo.valor)}</b>, de {periodo(ultimo.fecha, agrupar)}{referencia && refEn(ultimo.fecha) && <> · {referencia.nombre}: <b>{texto(refEn(ultimo.fecha)!.valor)}</b></>}.{meta !== undefined && ` La línea punteada marca la meta de ${texto(meta)}.`}
    </>
  );
  const resumen = `${titulo}: ${puntos.length} puntos del ${fechaCorta(puntos[0]!.fecha)} al ${fechaCorta(ultimo.fecha)}. Último valor ${texto(ultimo.valor)}. Usa las flechas para recorrerla.`;

  return (
    <div className="grafica">
      {(d.nombre || referencia) && (
        <ul className="leyenda-linea">
          <li><i className="trazo-solido" /> {d.nombre ?? "Serie"} <b>{texto(ultimo.valor)}</b></li>
          {referencia && <li><i className="trazo-punteado" /> {referencia.nombre} <b>{texto(referencia.puntos.at(-1)?.valor ?? 0)}</b></li>}
        </ul>
      )}
      <div ref={caja} className="plano" {...lienzo} aria-label={resumen}>
        <svg width={ancho} height={alto} role="presentation" onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = e.clientX - r.left;
          let mejor = 0;
          puntos.forEach((p, k) => {
            if (Math.abs(x(k, p.fecha) - px) < Math.abs(x(mejor, puntos[mejor]!.fecha) - px)) mejor = k;
          });
          setActivo(mejor);
        }} onPointerLeave={(e) => e.pointerType === "mouse" && setActivo(null)}>
          {eje.ticks.map((t, k) => (
            <g key={t}>
              <line className="rejilla-y" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)} />
              <text className="eje-texto" x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">{etiquetaY[k]}</text>
            </g>
          ))}
          {indicesDeEje.map((k) => (
            <text key={k} className="eje-texto" x={x(k, puntos[k]!.fecha)} y={alto - 6} textAnchor={k === 0 ? "start" : k === puntos.length - 1 ? "end" : "middle"}>
              {rotulo(puntos[k]!.fecha, agrupar, variosAnios)}
            </text>
          ))}
          <g className="plano-trazo">
            {barras ? (
              puntos.map((p, k) => {
                const alta = Math.abs(y(p.valor) - cero);
                // el valor sobre la barra si caben todas; si no, siempre el de la última y el de la mayor
                const rotulada = k === puntos.length - 1 || p === mayor || (puntos.length <= 8 && w / puntos.length >= 52);
                return (
                  <g key={p.fecha}>
                    <rect className={`col-barra${i === k ? " activa" : ""}${p.valor < 0 ? " neg" : ""}`} x={x(k, p.fecha) - ancha / 2} width={ancha} y={p.valor >= 0 ? y(p.valor) : cero} height={Math.max(alta, p.valor === 0 ? 0 : 1)} rx={4} style={{ transformOrigin: `${x(k, p.fecha)}px ${cero}px` }} />
                    {rotulada && <text className="valor-barra" x={x(k, p.fecha)} y={p.valor >= 0 ? y(p.valor) - 6 : y(p.valor) + 14} textAnchor="middle">{compacto(p.valor, d.formato, d.moneda)}</text>}
                  </g>
                );
              })
            ) : (
              <>
                {forma === "area" && conCero && <path className="plano-area" d={`${trazo}L${x(puntos.length - 1, ultimo.fecha).toFixed(1)} ${cero.toFixed(1)}L${x(0, puntos[0]!.fecha).toFixed(1)} ${cero.toFixed(1)}Z`} />}
                {meta !== undefined && <line className="linea-meta" x1={M.l} x2={M.l + w} y1={y(meta)} y2={y(meta)} />}
                {referencia && <path className="linea-referencia" d={camino(referencia.puntos, false)} />}
                <path className="linea-trazo" d={trazo} />
                {(conDetalle || puntos.length <= 40) && puntos.map((p, k) => (!conDetalle || p.detalle) && <circle key={p.fecha} className="punto" cx={x(k, p.fecha)} cy={y(p.valor)} r={3} />)}
              </>
            )}
          </g>
          {barras && <line className="linea-cero" x1={M.l} x2={M.l + w} y1={cero} y2={cero} />}
          {!barras && <circle className="punto-final" cx={x(puntos.length - 1, ultimo.fecha)} cy={y(ultimo.valor)} r={5} />}
          {act && i !== null && (
            <g className="guia" pointerEvents="none">
              {!barras && <line x1={x(i, act.fecha)} x2={x(i, act.fecha)} y1={M.t} y2={M.t + h} />}
              {!barras && <circle cx={x(i, act.fecha)} cy={y(act.valor)} r={6} />}
            </g>
          )}
        </svg>
      </div>
      <Lectura>{lectura}</Lectura>
      {meta !== undefined && <span className="oculto-a-la-vista">La línea punteada marca la meta.</span>}
      <TablaAccesible titulo={titulo} columnas={["Periodo", "Valor", ...(referencia ? [referencia.nombre] : [])]} filas={puntos.map((p) => [periodo(p.fecha, agrupar), p.detalle ? `${texto(p.valor)} (${taparImportes(p.detalle)})` : texto(p.valor), ...(referencia ? [refEn(p.fecha) ? texto(refEn(p.fecha)!.valor) : "—"] : [])])} />
    </div>
  );
}
