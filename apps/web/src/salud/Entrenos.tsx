import { Suspense, useState } from "react";
import { lunesDe, masDias, numero } from "../lib/formato.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { perezoso } from "../lib/perezoso.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
import { Barra } from "./dibujos.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { pesoTexto } from "./datos.ts";
import { type ResumenSalud, type TipoDeCaptura, useRegistros, useResumen } from "./datos.ts";
import { Historial } from "./Historial.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

const Progreso = perezoso(() => import("./ProgresoDeEjercicio.tsx").then((m) => m.ProgresoDeEjercicio));

/** La página «Entrenos»: la semana en curso, las gráficas de constancia y el historial de sesiones. */
export function Entrenos({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura, repetir?: string) => void }) {
  const lectura = useResumen(area.area);
  const { escribe } = useNivel(area.area);
  return (
    <Cargable lectura={lectura} que="tus entrenos">
      {(r) => <Contenido area={area} r={r} abrir={abrir} escribe={escribe} />}
    </Cargable>
  );
}

function Contenido({ area, r, abrir, escribe }: { area: Area; r: ResumenSalud; abrir: (t: TipoDeCaptura, repetir?: string) => void; escribe: boolean }) {
  const e = r.entrenamiento;
  const [ver, setVer] = useState<string | null>(null);
  const s = e.esta_semana;
  const vacio = e.ultimo === null;
  // sesiones del reloj, sin series: nada de «0 series» ni kilos movidos
  const sinSeries = e.semanas.every((x) => x.series === 0 && x.volumen === 0);
  const oculto = useOculto();
  const dias = useRegistros<{ fecha?: string }>(area, "entrenos", 60);
  const lunes = lunesDe(r.hoy);
  const semana = Array.from({ length: 7 }, (_, i) => masDias(lunes, i));
  const marca = e.records.find((x) => x.mejor_peso) ?? e.records.find((x) => x.rm);
  const kgMarca = marca ? (marca.mejor_peso ?? marca.rm)!.kg : null;
  return (
    <>
      <section className="sal-escena sal-escena-barra" aria-label="Tu semana">
        <div className="sal-escena-texto">
          <Cifra etiqueta="Esta semana" valor={s.sesiones} unidad={s.sesiones === 1 ? "sesión" : "sesiones"} nota={vacio ? "Aún no registras entrenos" : e.racha ? (e.racha.estado === "cumplida" ? "Meta de fuerza cumplida" : `Te ${e.racha.faltan === 1 ? "falta 1 día" : `faltan ${e.racha.faltan} días`} de fuerza`) : `${numero(s.minutos)} min`} />
          <ul className="sal-fichas">
            <li>
              <span>Minutos</span>
              <b>{numero(s.minutos)}</b>
              <small>esta semana</small>
            </li>
            <li>
              {sinSeries ? (
                <>
                  <span>Días activos</span>
                  <b>{e.dias_activos_7} de 7</b>
                  <small>con algún entreno</small>
                </>
              ) : (
                <>
                  <span>Kilos movidos</span>
                  <b>{numero(s.volumen)}</b>
                  <small>{s.volumen ? "series de trabajo" : "Sin series con peso"}</small>
                </>
              )}
            </li>
            <li>
              <span>Semanas seguidas</span>
              <b>{e.racha?.seguidas ?? 0}</b>
              <small>{e.racha ? "con tu meta de fuerza" : "Pon una meta de fuerza para contarlas"}</small>
            </li>
          </ul>
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir("entreno")}>
              Registrar entreno
            </button>
          )}
        </div>
        <figure className="sal-bascula-caja sal-barra-caja">
          <Barra kg={oculto ? null : kgMarca} />
          <figcaption>
            {oculto ? (
              <span className="sal-arco-pie">Los discos se ocultan con tus importes</span>
            ) : marca && kgMarca !== null ? (
              <>
                <strong className="sal-barra-total">{pesoTexto(kgMarca)} kg</strong>
                <span className="sal-arco-pie">Tu mejor marca en {marca.ejercicio}, el último ejercicio con peso que hiciste. El dibujo supone una barra de 20 kg: serían {pesoTexto(Math.max(0, kgMarca - 20) / 2)} kg por lado.</span>
              </>
            ) : (
              <span className="sal-arco-pie">Tu primera serie con peso pone los discos</span>
            )}
          </figcaption>
        </figure>
        <ol className="sal-semana" aria-label="Los días de esta semana con entreno">
          {semana.map((f, i) => {
            const hecho = !!dias?.some((x) => x.fecha === f);
            return (
              <li key={f} data-hecho={hecho || undefined} data-hoy={f === r.hoy || undefined}>
                <span>{"LMXJVSD"[i]}</span>
                <b />
                <span className="oculto-a-la-vista">{hecho ? "con entreno" : "sin entreno"}</span>
              </li>
            );
          })}
        </ol>
      </section>
      {vacio ? (
        <p className="sal-honesto" role="status">
          Todavía no hay entrenos, así que las gráficas aún no tienen nada que mostrar. Registra el primero, o conecta Hevy en «Conexiones» para traerlos solos.
        </p>
      ) : (
        <TableroDeSalud areaId={area.area} nombre="Entrenamiento" sin={["en-semana", "en-racha", "en-tira", ...(sinSeries ? ["en-vol", "en-grupos", "en-records"] : [])]} />
      )}
      {e.records.length > 0 && (
        <Seccion titulo="Tus ejercicios">
          <ul className="sal-historial sal-ejercicios">
            {e.records.slice(0, 12).map((x) => (
              <li key={x.ejercicio}>
                <button type="button" className="boton" onClick={() => setVer(x.ejercicio)} aria-label={`Ver cómo vas con ${x.ejercicio}`}>
                  {x.ejercicio}
                </button>
                <span className="sal-historial-texto">{x.mejor_peso && <small>Mejor peso: {estaOculto() ? PALABRA : `${pesoTexto(x.mejor_peso.kg)} kg`}</small>}</span>
              </li>
            ))}
          </ul>
        </Seccion>
      )}
      <Seccion titulo="Tus entrenamientos">
        <Historial
          area={area}
          clave="entrenos"
          campos={["actividad", "tipo", "minutos", "origen"]}
          quitarComo="entreno"
          nombreDelRegistro="Entrenamiento"
          repetir={(registro) => abrir("entreno", registro)}
          vacio={<p>Cada sesión que registres se queda aquí, con sus ejercicios y series.</p>}
          linea={(d) => ({ titulo: String(d.actividad), detalle: [d.tipo, d.minutos ? `${d.minutos} min` : null, d.origen && d.origen !== "manual" ? (d.origen === "apple_salud" ? "Reloj" : String(d.origen)) : null].filter(Boolean).join(" · ") || undefined })}
        />
      </Seccion>
      {ver && (
        <Suspense fallback={null}>
          <Progreso area={area} ejercicio={ver} alCerrar={() => setVer(null)} />
        </Suspense>
      )}
    </>
  );
}
