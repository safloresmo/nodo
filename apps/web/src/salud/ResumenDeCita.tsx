import { useLocation, useSearch } from "wouter";
import { Linea } from "../bloques/Linea.tsx";
import { useAccion } from "../lib/api.ts";
import { numero } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area, useAreas } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
import { cambioDePeso, esSalud, pesoTexto, useCambiosDeSalud } from "./datos.ts";
import "./salud.css";
import "./resumen-cita.css";

const PERIODOS = [30, 90, 180] as const;

interface Cita {
  registro: string;
  fecha: string;
  hora: string | null;
  que: string;
  tipo: string | null;
  hecha: boolean;
}
interface Resumen {
  hoy: string;
  dias: number;
  desde: string;
  peso: { registros: number; primero: { fecha: string; kg: number }; ultimo: { fecha: string; kg: number }; cambio_kg: number | null; puntos: { fecha: string; kg: number }[] } | null;
  entrenamientos: { total: number; semanas: number } | null;
  habitos: { clave: string; etiqueta: string; por: "dias" | "semanas"; hechos: number; posibles: number; desde: string; registros: number }[];
  medidas: { clave: string; etiqueta: string; unidad: string; promedio: number; minimo: number; maximo: number; registros: number }[];
  citas: { pasadas: Cita[]; proxima: Cita | null };
  medicinas?: { nombre: string; horarios: string[]; desde: string; programadas: number; tomadas: number; omitidas: number }[];
}

const conAnio = (iso: string, largo = false) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: largo ? "long" : "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)).replace(/\./g, "");
const registros = (n: number) => `${n} ${n === 1 ? "registro" : "registros"}`;
const cuandoCita = (c: Cita) => conAnio(c.fecha) + (c.hora ? `, ${c.hora}` : "");

/** La ruta «Resumen para tu cita»: busca el área y, si no es de Salud o no existe, lo dice. */
export function ResumenDeCitaDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || !esSalud(area)) {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Salud o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <PaginaDeResumen area={area} />;
}

/** Una hoja de solo lectura con lo que la persona anotó, para enseñarla o imprimirla. El periodo vive en la dirección (?dias=30|90|180). */
function PaginaDeResumen({ area }: { area: Area }) {
  const pedido = Number(new URLSearchParams(useSearch()).get("dias"));
  const dias = PERIODOS.find((n) => n === pedido) ?? 90;
  const [ruta, irA] = useLocation();
  // las medicinas son sensibles: la sección va apagada hasta que se enciende aquí, y no se recuerda para la próxima vez
  const con = new URLSearchParams(useSearch()).get("medicinas") === "1";
  const lectura = useAccion<Resumen>("salud.resumen_para_cita", { area: area.area, dias, ...(con ? { medicinas: true } : {}) });
  useCambiosDeSalud(lectura.recargar);
  const oculto = useOculto();
  return (
    <div className="pagina rc-pagina">
      <Atras a={`/a/${area.area}/salud/agenda`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Resumen para tu cita</h1>
      </div>
      <div className="rc-controles">
        <div className="segmentos" role="group" aria-label="Periodo">
          {PERIODOS.map((n) => (
            <button key={n} type="button" aria-pressed={n === dias} onClick={() => irA(`${ruta}?dias=${n}${con ? "&medicinas=1" : ""}`, { replace: true })}>
              {n} días
            </button>
          ))}
        </div>
        <button type="button" className="boton" aria-pressed={con} onClick={() => irA(`${ruta}?dias=${dias}${con ? "" : "&medicinas=1"}`, { replace: true })}>
          {con ? "Quitar mis medicinas" : "Incluir mis medicinas"}
        </button>
        <button type="button" className="boton pri" onClick={() => window.print()}>
          Imprimir o guardar en PDF
        </button>
      </div>
      <Cargable lectura={lectura} que="tu resumen">
        {(r) => <Hoja r={r} oculto={oculto} />}
      </Cargable>
    </div>
  );
}

function Hoja({ r, oculto }: { r: Resumen; oculto: boolean }) {
  const { peso, entrenamientos, habitos, medidas, citas, medicinas } = r;
  const hayCitas = citas.pasadas.length > 0 || citas.proxima !== null;
  const secciones = [peso, entrenamientos, habitos.length > 0 || null, medidas.length > 0 || null, hayCitas || null, medicinas ? true : null].filter(Boolean).length;
  return (
    <>
      <p className="rc-periodo">
        Del {conAnio(r.desde)} al {conAnio(r.hoy)} ({r.dias} días). Hoy es {conAnio(r.hoy, true)}.
      </p>
      {oculto && <p className="sal-honesto rc-oculto">Tienes los datos ocultos: el peso sale tapado también al imprimir. Para verlo, toca el ojo de arriba antes de imprimir.</p>}
      {secciones === 0 ? (
        <Vacio titulo="Nada anotado en este periodo">
          <p>No hay pesajes, entrenamientos, hábitos, medidas ni citas entre esas fechas. Prueba con un periodo más largo.</p>
        </Vacio>
      ) : (
        <div className="rc-hojas" data-n={secciones}>
          {peso && (
            <Seccion titulo="Peso">
              <div className="rc-cifras">
                <Cifra etiqueta="Primero" valor={<Mascara texto={pesoTexto(peso.primero.kg)} />} unidad="kg" nota={conAnio(peso.primero.fecha)} />
                <Cifra etiqueta="Último" valor={<Mascara texto={pesoTexto(peso.ultimo.kg)} />} unidad="kg" nota={conAnio(peso.ultimo.fecha)} />
                {peso.cambio_kg !== null && <Cifra etiqueta="Cambio" valor={<Mascara texto={cambioDePeso(peso.cambio_kg)} />} unidad="kg" />}
              </div>
              {peso.puntos.length >= 2 && !oculto && (
                <Linea d={{ estado: "ok", tipo: "linea", formato: "numero", nombre: "Peso (kg)", puntos: peso.puntos.map((p) => ({ fecha: p.fecha, valor: p.kg })) }} titulo="Peso" agrupar="dia" coleccion="" forma="linea" />
              )}
              <small className="gris">{registros(peso.registros)}</small>
            </Seccion>
          )}
          {medicinas && (
            <Seccion titulo="Medicinas">
              {medicinas.length === 0 ? (
                <small className="gris">No hay medicinas con tomas en este periodo.</small>
              ) : (
                <ul className="rc-lista">
                  {medicinas.map((m, i) => (
                    <li key={i}>
                      <strong>
                        <Mascara texto={oculto ? PALABRA : m.nombre} />
                      </strong>
                      <span>{m.horarios.join(" y ")}</span>
                      <small className="gris">
                        {m.tomadas} de {m.programadas} tomas marcadas{m.omitidas ? `; ${m.omitidas} anotadas como omitidas` : ""}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </Seccion>
          )}
          {entrenamientos && (
            <Seccion titulo="Entrenamientos">
              <div className="rc-cifras">
                <Cifra etiqueta="Entrenamientos" valor={numero(entrenamientos.total)} />
                <Cifra etiqueta="En semanas distintas" valor={numero(entrenamientos.semanas)} />
              </div>
            </Seccion>
          )}
          {habitos.length > 0 && (
            <Seccion titulo="Hábitos">
              <ul className="rc-lista">
                {habitos.map((h) => (
                  <li key={h.clave}>
                    <strong>{h.etiqueta}</strong>
                    <span>
                      {h.hechos} de {h.posibles} {h.por === "dias" ? "días" : "semanas"}
                    </span>
                    <small className="gris">
                      Desde el {conAnio(h.desde)} · {registros(h.registros)}
                    </small>
                  </li>
                ))}
              </ul>
            </Seccion>
          )}
          {medidas.length > 0 && (
            <Seccion titulo="Medidas">
              <ul className="rc-lista">
                {medidas.map((m) => (
                  <li key={m.clave}>
                    <strong>{m.etiqueta}</strong>
                    <span>
                      Promedio {numero(m.promedio)} · mínimo {numero(m.minimo)} · máximo {numero(m.maximo)} {m.unidad}
                    </span>
                    <small className="gris">{registros(m.registros)}</small>
                  </li>
                ))}
              </ul>
            </Seccion>
          )}
          {hayCitas && (
            <Seccion titulo="Citas">
              {citas.proxima && (
                <p>
                  <strong>Próxima:</strong> {citas.proxima.que} · {cuandoCita(citas.proxima)}
                  {citas.proxima.tipo ? ` · ${citas.proxima.tipo}` : ""}
                </p>
              )}
              {citas.pasadas.length > 0 && (
                <>
                  <h3 className="rc-sub">Pasadas en este periodo</h3>
                  <ul className="rc-lista">
                    {citas.pasadas.map((c) => (
                      <li key={c.registro}>
                        <strong>{c.que}</strong>
                        <span>
                          {cuandoCita(c)}
                          {c.tipo ? ` · ${c.tipo}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <small className="gris">{registros(citas.pasadas.length + (citas.proxima ? 1 : 0))}</small>
            </Seccion>
          )}
        </div>
      )}
      <p className="rc-pie gris">Son datos anotados por la persona, no una valoración médica.</p>
    </>
  );
}
