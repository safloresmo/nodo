import { useRef } from "react";
import { fechaLarga, masDias } from "../lib/formato.ts";
import type { Ok } from "./tipos.ts";
import { animar, useAlEntrar } from "./animar.ts";
import { Lectura, SinDatos, TablaAccesible, useActivo } from "./graficas/Comunes.tsx";
import { corto } from "./graficas/util.ts";
import "./graficas.css";

const DIAS = ["L", "M", "M", "J", "V", "S", "D"];
const MES = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });

export function Mapa({ d, titulo, coleccion }: { d: Ok<"mapa">; titulo: string; coleccion: string }) {
  const caja = useRef<HTMLDivElement>(null);
  useAlEntrar(caja, (el) => el.querySelectorAll(".celda-dia").forEach((c, i) => animar(c, [{ opacity: 0 }, { opacity: 1 }], 220, Math.min(i * 6, 500))));
  const n = d.valores.length;
  // el paso entre teclas: izquierda y derecha cambian de semana; arriba y abajo, de día
  const { activo, sobre, lienzo } = useActivo(n, { horizontal: 7, vertical: 1 });
  const texto = (v: number) => corto(v, d.formato, d.moneda) + (d.unidad ? ` ${d.unidad}` : "");
  const con = d.valores.filter((v) => v > 0).length;
  if (con === 0) {
    return <SinDatos texto={`No hay registros en las últimas ${Math.ceil(n / 7)} semanas.`} falta="Cada día con registro se pinta; cuanto más hay, más oscuro." coleccion={coleccion || undefined} />;
  }
  const maximo = Math.max(...d.valores);
  // por cuantiles: un solo día fuerte no apaga el resto, y un dato de sí o no es un solo tono
  const con_valor = d.valores.filter((v) => v > 0).sort((a, b) => a - b);
  const binario = new Set(con_valor).size <= 1;
  const nivel = (v: number) => (v <= 0 ? 0 : binario ? 4 : Math.min(4, 1 + Math.floor((con_valor.filter((x) => x < v).length / con_valor.length) * 4)));
  let racha = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (d.valores[i]! > 0) racha++;
    else if (i < n - 1 || racha > 0) break;
  }
  const semanas = Math.ceil(n / 7);
  const fechaDe = (i: number) => masDias(d.desde, i);
  const lectura = activo !== null ? <><b>{fechaLarga(fechaDe(activo))}</b>: {d.valores[activo]! > 0 ? texto(d.valores[activo]!) : "sin registro"}</> : binario ? <>{con} de {n} días con registro.{racha > 1 && <> Racha actual: <b>{racha} días seguidos</b>.</>}</> : <>{con} de {n} días con registro. El más fuerte: <b>{texto(maximo)}</b>, el {fechaLarga(fechaDe(d.valores.indexOf(maximo)))}.</>;
  // un mes se rotula en la primera semana que lo empieza
  const meses = Array.from({ length: semanas }, (_, s) => {
    const f = fechaDe(s * 7);
    const previa = s > 0 ? fechaDe((s - 1) * 7) : null;
    return !previa || previa.slice(5, 7) !== f.slice(5, 7) ? MES.format(new Date(`${f}T00:00:00Z`)).replace(".", "") : "";
  });
  const filasTabla = d.valores.flatMap((v, i) => (v > 0 ? [[fechaLarga(fechaDe(i)), texto(v)]] : []));
  return (
    <div className="grafica mapa">
      <div ref={caja} className="mapa-cuerpo" {...lienzo} aria-label={`${titulo}: ${con} días con registro de ${n}. Usa las flechas: izquierda y derecha cambian de semana, arriba y abajo de día.`}>
        <div className="mapa-dias" aria-hidden="true">
          {DIAS.map((x, i) => <span key={i}>{x}</span>)}
        </div>
        <div className="mapa-malla">
          <div className="mapa-meses" style={{ gridTemplateColumns: `repeat(${semanas}, minmax(0, 1fr))` }} aria-hidden="true">
            {meses.map((m, i) => <span key={i}>{m}</span>)}
          </div>
          <div className="mapa-celdas" style={{ gridTemplateColumns: `repeat(${semanas}, minmax(0, 1fr))` }}>
            {Array.from({ length: semanas * 7 }, (_, i) => i < n ? (
              <i key={i} className={`celda-dia nivel-${nivel(d.valores[i]!)}${activo === i ? " activa" : ""}${i === n - 1 ? " hoy" : ""}`} {...sobre(i)} />
            ) : <i key={i} className="celda-vacia" />)}
          </div>
        </div>
      </div>
      <Lectura>{lectura}</Lectura>
      <div className="mapa-escala" aria-hidden="true">
        <span>menos</span>
        {[0, 1, 2, 3, 4].map((k) => <i key={k} className={`celda-dia nivel-${k}`} />)}
        <span>más</span>
      </div>
      <TablaAccesible titulo={titulo} columnas={["Día", "Valor"]} filas={filasTabla} />
    </div>
  );
}
