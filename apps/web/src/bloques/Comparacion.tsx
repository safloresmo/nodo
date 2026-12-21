import { useRef } from "react";
import { diaMes } from "../lib/formato.ts";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { compacto, corto, marcas, useAncho } from "./graficas/util.ts";
import "./graficas.css";

const MES = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" });
const nombreDe = (iso: string, periodo: string) => (periodo === "mes" ? MES.format(new Date(`${iso}T00:00:00Z`)) : `la semana del ${diaMes(iso)}`);

export function Comparacion({ d, titulo, coleccion, forma }: { d: Ok<"comparacion">; titulo: string; coleccion: string; forma: string }) {
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const actual = d.actual.at(-1) ?? 0;
  const aLaFecha = d.anterior[Math.min(d.dia, d.anterior.length) - 1] ?? 0;
  const anteriorTotal = d.anterior.at(-1) ?? 0;
  if (actual === 0 && anteriorTotal === 0) {
    return <SinDatos texto={`Sin registros ${d.periodo === "mes" ? "este mes ni el anterior" : "esta semana ni la anterior"}.`} falta="La comparación aparece con el primer registro de cualquiera de los dos periodos." coleccion={coleccion || undefined} />;
  }
  const dif = actual - aLaFecha;
  const nombreActual = nombreDe(d.desde, d.periodo);
  const nombreAntes = nombreDe(d.desde_anterior, d.periodo);
  const frase =
    aLaFecha === 0
      ? `${d.periodo === "mes" ? "El mes pasado" : "La semana pasada"} no hubo nada a esta fecha.`
      : dif === 0
        ? `Igual que ${d.periodo === "mes" ? "el mes pasado" : "la semana pasada"} a esta fecha.`
        : `${texto(Math.abs(dif))} ${dif > 0 ? "más" : "menos"} que ${d.periodo === "mes" ? "el mes pasado" : "la semana pasada"} a esta fecha${aLaFecha ? ` (${Math.round((Math.abs(dif) / aLaFecha) * 100)} %)` : ""}.`;
  return (
    <div className="grafica comparacion">
      <p className="comparacion-cifra">
        <b>{texto(actual)}</b>
        <span>{nombreActual}, al día {d.dia}</span>
      </p>
      <p className="comparacion-frase">{frase}</p>
      {forma === "barras" ? <Barritas d={d} nombres={[nombreActual, nombreAntes]} aLaFecha={aLaFecha} /> : <Acumulada key="acum" d={d} titulo={titulo} nombres={[nombreActual, nombreAntes]} />}
      <p className="pie">
        {nombreAntes[0]!.toUpperCase() + nombreAntes.slice(1)} cerró en {texto(anteriorTotal)}.
      </p>
    </div>
  );
}

function Acumulada({ d, titulo, nombres }: { d: Ok<"comparacion">; titulo: string; nombres: [string, string] }) {
  const caja = useRef<HTMLDivElement>(null);
  const ancho = useAncho(caja);
  useAlEntrar(caja, (el) => {
    animar(el.querySelector(".linea-trazo"), [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], 600, 150);
    animar(el.querySelector(".linea-referencia"), [{ opacity: 0 }, { opacity: 1 }], 300, 100);
  });
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const dias = Math.max(d.anterior.length, d.actual.length);
  const { activo, setActivo, lienzo } = useActivo(dias);
  const tope = Math.max(...d.actual, ...d.anterior, 1);
  const eje = marcas(0, tope, ancho < 480 ? 3 : 4);
  const etiquetas = eje.ticks.map((t) => compacto(t, d.formato, d.moneda));
  const alto = ancho < 480 ? 150 : 170;
  const M = { t: 8, r: 8, b: 22, l: Math.max(...etiquetas.map((e) => e.length)) * 6.6 + 10 };
  const w = Math.max(ancho - M.l - M.r, 40);
  const h = alto - M.t - M.b;
  const x = (i: number) => M.l + (dias === 1 ? w / 2 : (i / (dias - 1)) * w);
  const y = (v: number) => M.t + h - (v / eje.max) * h;
  const camino = (xs: number[]) => xs.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const diaDe = (i: number) => `día ${i + 1}`;
  const lectura = activo !== null ? (
    <>
      <b>{diaDe(activo)}</b>: {nombres[0]} {activo < d.actual.length ? texto(d.actual[activo]!) : "aún no llega"} · {nombres[1]} {activo < d.anterior.length ? texto(d.anterior[activo]!) : "—"}
    </>
  ) : (
    <>Toca un día para comparar el acumulado de los dos periodos.</>
  );
  const marcasX = [0, Math.floor((dias - 1) / 2), dias - 1].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <>
      <ul className="leyenda-linea">
        <li><i className="trazo-solido" /> {nombres[0]}</li>
        <li><i className="trazo-punteado" /> {nombres[1]}</li>
      </ul>
      <div ref={caja} className="plano" {...lienzo} aria-label={`${titulo}: acumulado día a día. Usa las flechas para recorrerlo.`}>
        <svg width={ancho} height={alto} role="presentation" onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setActivo(Math.min(dias - 1, Math.max(0, Math.round(((e.clientX - r.left - M.l) / w) * (dias - 1)))));
        }} onPointerLeave={(e) => e.pointerType === "mouse" && setActivo(null)}>
          {eje.ticks.map((t, k) => (
            <g key={t}>
              <line className="rejilla-y" x1={M.l} x2={M.l + w} y1={y(t)} y2={y(t)} />
              <text className="eje-texto" x={M.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">{etiquetas[k]}</text>
            </g>
          ))}
          {marcasX.map((i) => <text key={i} className="eje-texto" x={x(i)} y={alto - 6} textAnchor={i === 0 ? "start" : i === dias - 1 ? "end" : "middle"}>{i === 0 ? "día 1" : i + 1}</text>)}
          <path className="linea-referencia" d={camino(d.anterior)} />
          <path className="linea-trazo" d={camino(d.actual)} />
          <circle className="punto-final" cx={x(d.actual.length - 1)} cy={y(d.actual.at(-1) ?? 0)} r={5} />
          {activo !== null && (
            <g className="guia" pointerEvents="none">
              <line x1={x(activo)} x2={x(activo)} y1={M.t} y2={M.t + h} />
              {activo < d.actual.length && <circle cx={x(activo)} cy={y(d.actual[activo]!)} r={6} />}
              {activo < d.anterior.length && <circle className="guia-ref" cx={x(activo)} cy={y(d.anterior[activo]!)} r={5} />}
            </g>
          )}
        </svg>
      </div>
      <Lectura>{lectura}</Lectura>
      <TablaAccesible titulo={titulo} columnas={["Día", nombres[0], nombres[1]]} filas={Array.from({ length: dias }, (_, i) => [diaDe(i), i < d.actual.length ? texto(d.actual[i]!) : "—", i < d.anterior.length ? texto(d.anterior[i]!) : "—"])} />
    </>
  );
}

function Barritas({ d, nombres, aLaFecha }: { d: Ok<"comparacion">; nombres: [string, string]; aLaFecha: number }) {
  const caja = useRef<HTMLDivElement>(null);
  useAlEntrar(caja, (el) => el.querySelectorAll(".fila-barra i").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleX(0)" }, { opacity: 1, transform: "none" }], 350, 100 + i * 60)));
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const actual = d.actual.at(-1) ?? 0;
  const total = d.anterior.at(-1) ?? 0;
  const tope = Math.max(actual, aLaFecha, total, 1);
  const filas: [string, number, string][] = [
    [nombres[0], actual, "propia"],
    [`${nombres[1]}, a esta fecha`, aLaFecha, "previa"],
    [`${nombres[1]}, entero`, total, "previa suave"],
  ];
  return (
    <>
      <div ref={caja} className="filas-barras">
        {filas.map(([nombre, valor, clase]) => (
          <div key={nombre} className="fila-barra">
            <span className="fila-etiqueta" title={nombre}>{nombre}</span>
            <span className="fila-pista"><i className={`barra-${clase.replace(" ", "-")}`} style={{ width: `${(valor / tope) * 100}%`, transformOrigin: "left" }} /></span>
            <span className="fila-valor">{texto(valor)}</span>
          </div>
        ))}
      </div>
      <TablaAccesible titulo="Comparación" columnas={["Periodo", "Total"]} filas={filas.map(([n, v]) => [n, texto(v)])} />
    </>
  );
}
