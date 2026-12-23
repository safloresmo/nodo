import { useRef } from "react";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Avance, Numero } from "./Cifra.tsx";
import { Riel } from "./Riel.tsx";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { cifraTexto } from "../lib/formato.ts";
import { taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { corto } from "./graficas/util.ts";
import { Vaso, type EstadoDeVaso } from "../impuestos/Vaso.tsx";
import "../impuestos/impuestos.css";
import "./graficas.css";

const estadoDeVaso = (valor: number, meta: number | null): EstadoDeVaso => (meta === null || meta <= 0 ? "sin_tope" : valor <= 0 ? "vacio" : valor >= meta ? "lleno" : "parcial");
const R = 52;
const C = 2 * Math.PI * R;

/** Un anillo (vuelta completa) o un medidor (media vuelta) que se llena hasta `proporcion`; el centro dice el porcentaje. */
function Aro({ proporcion, pasado, medidor, texto, etiqueta }: { proporcion: number; pasado: boolean; medidor: boolean; texto: string; etiqueta: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const largo = medidor ? C / 2 : C;
  const lleno = Math.min(Math.max(proporcion, 0), 1) * largo;
  useAlEntrar(ref, (el) => animar(el.querySelector(".aro-valor"), [{ strokeDasharray: `0 ${C}` }, { strokeDasharray: `${lleno} ${C}` }], 600, 100));
  return (
    <svg ref={ref} className={`aro${medidor ? " medidor" : ""}${pasado ? " pasado" : ""}`} viewBox={medidor ? "-70 -66 140 80" : "-70 -70 140 140"} role="img" aria-label={`${etiqueta}: ${texto}`}>
      <g transform={medidor ? "rotate(180)" : "rotate(-90)"}>
        <circle r={R} className="aro-pista" strokeDasharray={medidor ? `${largo} ${C}` : undefined} />
        {lleno > 0 && <circle r={R} className="aro-valor" strokeDasharray={`${lleno} ${C}`} />}
      </g>
      <text className="aro-texto" y={medidor ? -6 : 6} textAnchor="middle">{Math.round(proporcion * 100)} %</text>
    </svg>
  );
}

export function Progreso({ d, titulo, forma }: { d: Ok<"progreso">; titulo: string; forma: string }) {
  if (d.filas) return <Varias d={d} titulo={titulo} forma={forma} />;
  const pasado = d.valor > d.meta;
  const proporcion = d.meta > 0 ? d.valor / d.meta : 0;
  const porcentaje = Math.round(proporcion * 100);
  const detalle = `${porcentaje} % de ${corto(d.meta, d.formato, d.moneda)}`;
  // sobre una meta de 100 el valor ya es un porcentaje: decirlo una vez, no tres
  const porcentual = d.meta === 100 && d.formato === "numero";
  return (
    <div className="cifra-caja progreso">
      {!(porcentual && forma !== "barra") && (
        <p className="cifra-valor">
          <Numero valor={d.valor} formato={d.formato} moneda={d.moneda} />
          {porcentual && " %"}
        </p>
      )}
      {forma === "vasos" ? (
        <div className="progreso-aro">
          <Vaso estado={estadoDeVaso(d.valor, d.meta)} nivel={proporcion} />
          {!porcentual && <p className="avance-texto"><span>de {corto(d.meta, d.formato, d.moneda)} · {porcentaje} %</span></p>}
          {pasado && <p className="avance-pasado">Pasa de la meta por {corto(d.valor - d.meta, d.formato, d.moneda)}.</p>}
        </div>
      ) : forma === "barra" ? (
        porcentual ? <Riel valor={d.valor} meta={d.meta} etiqueta={titulo} texto={detalle} /> : <Avance valor={d.valor} meta={d.meta} formato={d.formato} moneda={d.moneda} titulo={titulo} />
      ) : (
        <div className="progreso-aro">
          <Aro proporcion={proporcion} pasado={pasado} medidor={forma === "medidor"} texto={detalle} etiqueta={titulo} />
          {!porcentual && (
            <p className="avance-texto">
              <span>de {corto(d.meta, d.formato, d.moneda)}</span>
            </p>
          )}
          {pasado && <p className="avance-pasado">Pasa de la meta por {corto(d.valor - d.meta, d.formato, d.moneda)}.</p>}
        </div>
      )}
    </div>
  );
}

/** Una fila por meta: lo avanzado, su meta y el porcentaje; sin meta, solo lo avanzado. */
function Varias({ d, titulo, forma }: { d: Ok<"progreso">; titulo: string; forma: string }) {
  const caja = useRef<HTMLDivElement>(null);
  useAlEntrar(caja, (el) => el.querySelectorAll(".fila-barra i").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleX(0)" }, { opacity: 1, transform: "none" }], 400, 100 + i * 60)));
  const filas = d.filas!;
  const { activo, sobre, lienzo } = useActivo(filas.length);
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  const dePeso = (etiqueta: string) => /\bkg\b/i.test(etiqueta);
  const textoDe = (v: number, etiqueta: string) => (dePeso(etiqueta) ? cifraTexto(v, "medida") : texto(v));
  const nombre = (etiqueta: string) => taparKilosEnTexto(etiqueta);
  const pct = (f: { valor: number; meta: number | null }) => (f.meta ? Math.round((f.valor / f.meta) * 100) : null);
  const cercana = filas.filter((f) => f.meta).sort((a, b) => b.valor / b.meta! - a.valor / a.meta!)[0];
  const lectura = activo !== null ? (
    <>
      <b>{nombre(filas[activo]!.etiqueta)}</b>: {textoDe(filas[activo]!.valor, filas[activo]!.etiqueta)}
      {filas[activo]!.meta ? ` de ${textoDe(filas[activo]!.meta!, filas[activo]!.etiqueta)} (${pct(filas[activo]!)} %)` : ", sin meta"}
    </>
  ) : (
    cercana ? <>La más alta: <b>{nombre(cercana.etiqueta)}</b>, {pct(cercana)} %.</> : <>{filas.length} {filas.length === 1 ? "fila" : "filas"}, ninguna con meta.</>
  );
  const aros = forma !== "barra" && forma !== "vasos";
  if (filas.length === 0) return <div className="grafica"><SinDatos texto="Aún no hay metas con las que medir el avance." falta="El avance aparece cuando hay algo que lograr con su meta." /></div>;
  return (
    <div className="grafica">
        <div ref={caja} className={forma === "vasos" ? "vasos" : aros ? "aros" : "filas-barras avances"} {...lienzo} aria-label={`${titulo}: ${filas.length} filas. Usa las flechas para recorrerlas.`}>
          {filas.map((f, i) => {
            const p = pct(f);
            const pasado = f.meta !== null && f.valor > f.meta;
            if (forma === "vasos") {
              return (
                <div key={f.etiqueta} className={`vaso-celda${activo === i ? " activa" : ""}`} {...sobre(i)}>
                  <Vaso estado={estadoDeVaso(f.valor, f.meta)} nivel={f.meta ? f.valor / f.meta : 0} />
                  <span className="vaso-nombre" title={nombre(f.etiqueta)}>{nombre(f.etiqueta)}</span>
                  <span className="vaso-pct">{p === null ? "Sin meta" : pasado ? `${p} %, ya pasó` : `${p} %`}</span>
                  <span className="vaso-detalle">{textoDe(f.valor, f.etiqueta)}{f.meta ? ` de ${textoDe(f.meta, f.etiqueta)}` : ""}</span>
                  {f.nota && <span className="fila-nota">{taparImportes(f.nota)}</span>}
                </div>
              );
            }
            return aros ? (
              <div key={f.etiqueta} className={`aro-celda${activo === i ? " activa" : ""}`} {...sobre(i)}>
                {p === null ? <span className="sin-meta">Sin meta</span> : <Aro proporcion={f.valor / f.meta!} pasado={pasado} medidor={forma === "medidor"} texto={`${p} %`} etiqueta={nombre(f.etiqueta)} />}
                <span className="aro-nombre" title={nombre(f.etiqueta)}>{nombre(f.etiqueta)}</span>
                <span className="aro-detalle">{textoDe(f.valor, f.etiqueta)}{f.meta ? ` de ${textoDe(f.meta, f.etiqueta)}` : ""}</span>
                {f.nota && <span className="fila-nota">{taparImportes(f.nota)}</span>}
              </div>
            ) : (
              <div key={f.etiqueta} className={`fila-barra avance-fila${activo === i ? " activa" : ""}`} {...sobre(i)}>
                <span className="fila-etiqueta" title={nombre(f.etiqueta)}>{nombre(f.etiqueta)}</span>
                <span className="fila-pista">{f.meta ? <i className={pasado ? "pasada" : undefined} style={{ width: `${Math.min(100, Math.max(0, (f.valor / f.meta) * 100))}%`, transformOrigin: "left" }} /> : null}</span>
                <span className="fila-pct">{p === null ? "—" : p === 0 ? "sin avance" : `${p} %`}</span>
                {/* sobre una meta de 100 el valor ya es el porcentaje: no se repite */}
                {!(f.meta === 100 && d.formato === "numero") && <span className="fila-detalle">{textoDe(f.valor, f.etiqueta)}{f.meta ? ` de ${textoDe(f.meta, f.etiqueta)}` : " · sin meta"}</span>}
                {f.nota && <span className="fila-nota">{taparImportes(f.nota)}</span>}
              </div>
            );
          })}
        </div>
      <Lectura>{lectura}</Lectura>
      <TablaAccesible titulo={titulo} columnas={["Meta", "Avance", "Objetivo", "Porcentaje"]} filas={filas.map((f) => [nombre(f.etiqueta), textoDe(f.valor, f.etiqueta), f.meta ? textoDe(f.meta, f.etiqueta) : "—", pct(f) === null ? "—" : `${pct(f)} %`])} />
    </div>
  );
}
