import { Suspense, useState } from "react";
import { numero } from "../lib/formato.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { perezoso } from "../lib/perezoso.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Anillo, Cifra, Seccion } from "./comun.tsx";
import { pesoTexto } from "./datos.ts";
import { type ResumenSalud, type TipoDeCaptura, useResumen } from "./datos.ts";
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
  return (
    <>
      <section className="sal-hoy" aria-label="Tu semana">
        <div className="sal-tarjeta sal-grande">
          <div className="sal-con-anillo">
            <Anillo valor={e.racha?.esta_semana ?? s.dias} total={e.racha?.meta_por_semana ?? 3} etiqueta={`${e.racha?.esta_semana ?? s.dias} de ${e.racha?.meta_por_semana ?? 3} días de fuerza esta semana`} />
            <Cifra etiqueta="Esta semana" valor={s.sesiones} unidad={s.sesiones === 1 ? "sesión" : "sesiones"} nota={vacio ? "Aún no registras entrenos" : e.racha ? (e.racha.estado === "cumplida" ? "Meta de fuerza cumplida" : `Te ${e.racha.faltan === 1 ? "falta 1 día" : `faltan ${e.racha.faltan} días`} de fuerza`) : `${numero(s.minutos)} min`} />
          </div>
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir("entreno")}>
              Registrar entreno
            </button>
          )}
        </div>
        <div className="sal-tarjeta">
          <Cifra etiqueta="Minutos" valor={numero(s.minutos)} nota="esta semana" />
        </div>
        <div className="sal-tarjeta">
          {sinSeries ? <Cifra etiqueta="Días activos" valor={e.dias_activos_7} unidad="de 7" nota="con algún entreno" /> : <Cifra etiqueta="Kilos movidos" valor={numero(s.volumen)} nota={s.volumen ? "series de trabajo" : "Sin series con peso"} />}
        </div>
        <div className="sal-tarjeta">
          <Cifra etiqueta="Semanas seguidas" valor={e.racha?.seguidas ?? 0} nota={e.racha ? "con tu meta de fuerza" : "Pon una meta de fuerza para contarlas"} />
        </div>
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
