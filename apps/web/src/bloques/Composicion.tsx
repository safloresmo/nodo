import { useRef } from "react";
import { Link } from "wouter";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Mosaico } from "./Mosaico.tsx";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { compacto, corto, porciento } from "./graficas/util.ts";
import "./graficas.css";

const R = 62;
const ANCHO_ANILLO = 22;
const CIRCUNFERENCIA = 2 * Math.PI * R;

type Parte = Ok<"composicion">["partes"][number];
/** El nombre de una parte; si el resumen le dio una ruta, lleva a ella. */
const Nombre = ({ p, clase }: { p: Parte; clase: string }) =>
  p.enlace ? (
    <Link href={p.enlace} className={`${clase} enlace-parte`} title={p.etiqueta}>{p.etiqueta}</Link>
  ) : (
    <span className={clase} title={p.etiqueta}>{p.etiqueta}</span>
  );

export function Composicion({ d, titulo, coleccion, forma }: { d: Ok<"composicion">; titulo: string; coleccion: string; forma: string }) {
  if (!d.partes.length) {
    if (d.periodos) return <SinDatos texto="Nada en este periodo." falta="Elige uno más largo." />;
    return (
      <SinDatos
        texto="Aún no hay nada que repartir."
        falta={d.descartadas ? `Hay ${d.descartadas} ${d.descartadas === 1 ? "concepto" : "conceptos"} con valor cero o negativo, y un reparto solo cuenta lo que suma.` : "Hace falta al menos un valor mayor que cero."}
        coleccion={coleccion || undefined}
      />
    );
  }
  return sePuedeDibujar(d) ? <Reparto key={forma} d={d} titulo={titulo} forma={forma} /> : <Resumen d={d} titulo={titulo} />;
}

/** Una dona o una barra apilada solo dicen algo con 4 partes o más, sin que una pase de 80 % ni valgan todas lo mismo; si no, basta la lista. */
export const sePuedeDibujar = (d: Ok<"composicion">): boolean => d.partes.length >= 4 && d.partes[0]!.valor / d.total <= 0.8 && !d.partes.every((p) => p.valor === d.partes[0]!.valor);

/** El reparto sin gráfica: conteos en una fila de fichas o, con dinero, la lista con su porcentaje. */
function Resumen({ d, titulo }: { d: Ok<"composicion">; titulo: string }) {
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  return (
    <div className="grafica">
      {d.formato === "numero" || (d.formato as string) === "medida" ? (
        <ul className="chips">
          {d.partes.map((p) => (
            <li key={p.etiqueta}>
              <b>{texto(p.valor)}</b> {p.etiqueta}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="leyenda leyenda-lista">
          {d.partes.map((p) => (
            <li key={p.etiqueta}>
              <Nombre p={p} clase="leyenda-nombre" />
              <span className="leyenda-valor">{texto(p.valor)}</span>
              <span className="leyenda-pct">{porciento(p.valor, d.total)}</span>
            </li>
          ))}
        </ul>
      )}
      <Lectura>
        Total: <b>{texto(d.total)}</b>.
      </Lectura>
      <TablaAccesible titulo={titulo} columnas={["Parte", "Valor", "Porcentaje"]} filas={d.partes.map((p) => [p.etiqueta, texto(p.valor), porciento(p.valor, d.total)])} />
      {d.descartadas > 0 && <p className="pie">{d.descartadas} {d.descartadas === 1 ? "concepto con valor cero o negativo no entra" : "conceptos con valor cero o negativo no entran"} en el reparto.</p>}
    </div>
  );
}

function Reparto({ d, titulo, forma }: { d: Ok<"composicion">; titulo: string; forma: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const texto = (v: number) => corto(v, d.formato, d.moneda);
  useAlEntrar(caja, (el) => {
    el.querySelectorAll(".parte").forEach((p, i) => animar(p, [{ opacity: 0, strokeDasharray: `0 ${CIRCUNFERENCIA}` }, { opacity: 1, strokeDasharray: p.getAttribute("stroke-dasharray")! }], 450, 80 + i * 60));
    el.querySelectorAll(".fila-barra i, .apilada i").forEach((b, i) => animar(b, [{ opacity: 0, transform: "scaleX(0)" }, { opacity: 1, transform: "none" }], 350, 100 + i * 45));
  });
  const { activo, setActivo, sobre, lienzo } = useActivo(d.partes.length);
  const suma = d.total;
  const lectura = activo !== null ? (
    <>
      <b>{d.partes[activo]!.etiqueta}</b>: {texto(d.partes[activo]!.valor)} · {porciento(d.partes[activo]!.valor, suma)}
    </>
  ) : (
    <>
      Total: <b>{texto(suma)}</b>.{d.partes[0]!.valor > d.partes[1]!.valor && <> La mayor parte es <b>{d.partes[0]!.etiqueta}</b>, con {porciento(d.partes[0]!.valor, suma)}.</>}
    </>
  );
  let acumulado = 0;
  const leyenda = (
    <ul className="leyenda">
      {d.partes.map((p, i) => (
        <li key={p.etiqueta} className={activo === i ? "activa" : undefined} {...sobre(i)}>
          <i className={`cat cat-${i + 1}`} />
          <Nombre p={p} clase="leyenda-nombre" />
          <span className="leyenda-valor">{texto(p.valor)}</span>
          <span className="leyenda-pct">{porciento(p.valor, suma)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="grafica">
      <div ref={caja} className={`reparto reparto-${forma}`} {...lienzo} aria-label={`${titulo}: ${d.partes.length} partes. Usa las flechas para recorrerlas.`}>
        {forma === "dona" && (
          <>
            <div className="dona">
              <svg viewBox="-80 -80 160 160" role="presentation">
                <g transform="rotate(-90)">
                  <circle r={R} className="dona-fondo" strokeWidth={ANCHO_ANILLO} />
                  {d.partes.map((p, i) => {
                    const largo = (p.valor / suma) * CIRCUNFERENCIA;
                    const hueco = d.partes.length > 1 ? 2.5 : 0;
                    const desfase = acumulado;
                    acumulado += largo;
                    return (
                      <circle key={p.etiqueta} className={`parte cat-trazo-${i + 1}${activo !== null && activo !== i ? " apagada" : ""}`} r={R} strokeWidth={activo === i ? ANCHO_ANILLO + 4 : ANCHO_ANILLO} strokeDasharray={`${Math.max(largo - hueco, 0.5)} ${CIRCUNFERENCIA}`} strokeDashoffset={-desfase} onPointerEnter={() => setActivo(i)} onPointerDown={() => setActivo(i)} onPointerLeave={(e) => e.pointerType === "mouse" && setActivo((a) => (a === i ? null : a))} />
                    );
                  })}
                </g>
              </svg>
              <p className="dona-centro">
                {activo !== null ? (
                  <>
                    <b>{porciento(d.partes[activo]!.valor, suma)}</b>
                    <span>{d.partes[activo]!.etiqueta}</span>
                  </>
                ) : (
                  <>
                    <b>{compacto(suma, d.formato, d.moneda)}</b>
                    <span>en total</span>
                  </>
                )}
              </p>
            </div>
            {leyenda}
          </>
        )}
        {forma === "apilada" && (
          <>
            <div className="apilada">
              {d.partes.map((p, i) => (
                <i key={p.etiqueta} className={`parte cat-${i + 1}${activo === i ? " activa" : activo !== null ? " apagada" : ""}`} style={{ flexGrow: p.valor }} title={`${p.etiqueta}: ${texto(p.valor)}`} {...sobre(i)} />
              ))}
            </div>
            {leyenda}
          </>
        )}
        {forma === "bloques" && (
          <>
            <Mosaico d={d} activo={activo} sobre={sobre} />
          </>
        )}
        {forma === "filas" && (
          <div className="filas-barras">
            {d.partes.map((p, i) => (
              <div key={p.etiqueta} className={`fila-barra${activo === i ? " activa" : ""}`} {...sobre(i)}>
                <Nombre p={p} clase="fila-etiqueta" />
                <span className="fila-pista">
                  <i className={`cat-${i + 1}`} style={{ width: `${(p.valor / d.partes[0]!.valor) * 100}%`, transformOrigin: "left" }} />
                </span>
                <span className="fila-valor">{texto(p.valor)}</span>
                <span className="fila-pct">{porciento(p.valor, suma)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <Lectura>{lectura}</Lectura>
      <TablaAccesible titulo={titulo} columnas={["Parte", "Valor", "Porcentaje"]} filas={d.partes.map((p) => [p.etiqueta, texto(p.valor), porciento(p.valor, suma)])} />
      {d.descartadas > 0 && <p className="pie">{d.descartadas} {d.descartadas === 1 ? "concepto con valor cero o negativo no entra" : "conceptos con valor cero o negativo no entran"} en el reparto.</p>}
    </div>
  );
}
