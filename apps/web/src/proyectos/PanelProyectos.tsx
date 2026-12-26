import { CabLosa } from "../ui/objetos/CabLosa.tsx";
import { type FormEvent, useEffect, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta } from "../lib/formato.ts";
import { useNivel } from "../tablero/nivel.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { OfertaPlegable } from "../ui/OfertaPlegable.tsx";
import { FichaProyecto } from "./FichaProyecto.tsx";
import { RevisionSemana } from "./RevisionSemana.tsx";
import { hacerTarea } from "./hecha.ts";
import { NIVEL } from "./Obra.tsx";
import { Portada } from "./Portada.tsx";
import { type FilaProyecto, type TareaDeRevision, agrupar, nombreLegible, sinTrabajo } from "./logica.ts";
import "./proyectos.css";

interface Resumen {
  hoy: string;
  proyectos: FilaProyecto[];
  proximas: TareaDeRevision[];
  atrasado: { tareas: (TareaDeRevision & { dias: number })[] };
  registros: { tareas: number; hitos: number; bitacora: number };
}
const MOTIVO = "desde Proyectos";
const AVISO_ERROR = "No se pudo. Inténtalo otra vez.";
/** Cuántas tarjetas se ven de golpe en un grupo: con 30 en curso, el resto se abre con un toque o se busca. */
const VISIBLES = 8;

/** Los proyectos como tarjetas con portada, por etapa, con buscador; un toque abre su ficha. Lo que sigue por hacer, solo si hay tareas. */
export function PanelProyectos({ areaId, alCambiar, alSaber, alFaltar }: { areaId: string; alCambiar: () => void; /** Avisa si el panel no se puede pintar (área de plantilla o lectura fallida): entonces los bloques del tablero no se esconden. */ alFaltar?: (falta: boolean) => void; alSaber?: (sinTrabajo: boolean) => void }) {
  const resumen = useAccion<Resumen>("proyectos.resumen_proyectos", { area: areaId, campos: ["proyectos", "proximas", "atrasado", "registros"] });
  const nivel = useNivel(areaId);
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [buscar, setBuscar] = useState("");
  const [abierto, setAbierto] = useState<Record<string, boolean>>({});
  const [todos, setTodos] = useState<Record<string, boolean>>({});
  const [ficha, setFicha] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  const [revisando, setRevisando] = useState(false);
  const datos = resumen.datos;

  useEffect(() => {
    if (datos) alSaber?.(sinTrabajo(datos.registros));
  }, [datos, alSaber]);

  const falla = !!resumen.error;
  useEffect(() => alFaltar?.(falla), [falla, alFaltar]);

  // un área de Proyectos de la plantilla genérica todavía no es del módulo: quien la administra la activa
  if (resumen.error) return nivel.define && resumen.error.codigo === "invalido" ? <Activar areaId={areaId} alCambiar={() => { resumen.recargar(); alCambiar(); }} /> : null;
  if (!datos) return null;
  const atrasadas = new Set(datos.atrasado.tareas.map((t) => t.tarea));
  const grupos = agrupar(datos.proyectos, buscar);
  const eligio = datos.proyectos.find((p) => p.proyecto === ficha) ?? null;

  async function hecha(t: Resumen["proximas"][number]) {
    setOcupado(t.tarea);
    await hacerTarea(areaId, t, avisar, () => {
      resumen.recargar();
      alCambiar();
    });
    setOcupado(null);
    resumen.recargar();
    alCambiar();
  }

  async function crear(ev: FormEvent) {
    ev.preventDefault();
    const nombre = (nuevo ?? "").trim();
    if (!nombre) return;
    setCreando(true);
    try {
      const r = await accion<{ proyecto: string; repetido: boolean }>("proyectos.nuevo_proyecto", { area: areaId, nombre, motivo: MOTIVO });
      avisar(r.repetido ? "Ya había uno con ese nombre" : "Proyecto creado");
      setNuevo(null);
      resumen.recargar();
      alCambiar();
      setFicha(r.proyecto);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : AVISO_ERROR);
    } finally {
      setCreando(false);
    }
  }

  return (
    <section className="proy-rapido" aria-label="Proyectos">
      {nuevo !== null && (
        <Dialogo abierto onCerrar={() => setNuevo(null)} titulo="Nuevo proyecto" area="proyectos">
          <form onSubmit={(ev) => void crear(ev)}>
            <Campo etiqueta="Nombre" value={nuevo} onChange={(e) => setNuevo(e.target.value)} maxLength={200} autoFocus />
            <div className="acciones">
              <button type="button" className="boton" onClick={() => setNuevo(null)}>
                Cancelar
              </button>
              <button type="submit" className="boton pri" disabled={!nuevo.trim() || creando}>
                Crear
              </button>
            </div>
          </form>
        </Dialogo>
      )}
      {datos.proyectos.length === 0 ? (
        <section className="hoja proy-vacio">
          <h2>Todavía no hay proyectos</h2>
          <p className="gris">Un proyecto junta sus tareas, sus hitos y su bitácora; lo que toca hacer sale abajo, en «Lo que sigue».</p>
          {nivel.escribe && (
            <button type="button" className="boton pri proy-nuevo-boton" onClick={() => setNuevo("")}>
              Nuevo proyecto
            </button>
          )}
        </section>
      ) : (
        <>
          <div className="proy-barra">
            <Campo etiqueta="Buscar un proyecto" type="search" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar" enterKeyHint="search" />
            {nivel.escribe && (
              <button type="button" className="boton pri" onClick={() => setNuevo("")}>
                Nuevo proyecto
              </button>
            )}
          </div>
          {grupos.length === 0 && <p className="gris">Ningún proyecto se llama así.</p>}
          {grupos.map((g) => {
            const buscando = buscar.trim() !== "";
            const abiertoG = buscando || (abierto[g.clave] ?? !g.plegado);
            const ver = buscando || todos[g.clave] ? g.proyectos : g.proyectos.slice(0, VISIBLES);
            return (
              <div className="proy-grupo" key={g.clave}>
                <button type="button" className="proy-grupo-titulo" aria-expanded={abiertoG} onClick={() => setAbierto((a) => ({ ...a, [g.clave]: !abiertoG }))}>
                  <span className="proy-flecha" aria-hidden="true">▸</span>
                  <span>{g.titulo}</span>
                  <span className="gris">{g.proyectos.length}</span>
                </button>
                {abiertoG && (
                  <>
                    <ul className="proy-rejilla">
                      {ver.map((p) => (
                        <li key={p.proyecto}>
                          <button type="button" className="proy-tarjeta" onClick={() => setFicha(p.proyecto)}>
                            <Portada p={p} escribe={nivel.escribe} />
                            <span className="proy-nombre">{nombreLegible(p.nombre)}</span>
                            <span className="proy-pasos" aria-hidden="true">
                              {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i <= (NIVEL[p.etapa] ?? 0) ? "hecho" : undefined} />)}
                            </span>
                            <span className="proy-meta">{[p.etapa, p.dormido && p.actividad_real ? "Dormido" : null, p.tareas_abiertas ? `${p.tareas_abiertas} por hacer` : null].filter(Boolean).join(" · ")}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {ver.length < g.proyectos.length && (
                      <button type="button" className="boton" onClick={() => setTodos((t) => ({ ...t, [g.clave]: true }))}>
                        Ver los {g.proyectos.length - ver.length} que faltan
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </>
      )}

      <div className="hoja proy-bloque losa">
        <CabLosa que="portapapeles" titulo="Lo que sigue" extra={datos.proximas.length === 0 ? "nada por hacer" : datos.proximas.length > 6 ? `6 de ${datos.proximas.length} sin bloqueo` : `${datos.proximas.length} sin bloqueo`} />
        {datos.proximas.length > 0 && <p className="losa-cifra">{datos.proximas.length} <small>por hacer</small></p>}
        {datos.proximas.length === 0 ? (
          <p className="gris">Abre un proyecto para añadirle tareas e hitos. Aquí saldrá lo que toca.</p>
        ) : (
          <ul className="proy-filas">
            {datos.proximas.slice(0, 6).map((t) => (
              <li key={t.tarea}>
                <span className={atrasadas.has(t.tarea) ? "proy-texto rojo" : "proy-texto"}>
                  {t.que}
                  <small>{[t.proyecto, t.vence ? fechaCorta(t.vence) : null].filter(Boolean).join(" · ")}</small>
                </span>
                {nivel.escribe && (
                  <button type="button" className="boton" disabled={ocupado !== null} onClick={() => void hecha(t)} aria-label={`Hecha: ${t.que}`}>
                    Hecha
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {datos.proyectos.length > 0 && (
          <button type="button" className="boton proy-revisar" onClick={() => setRevisando(true)}>
            Revisión de la semana
          </button>
        )}
      </div>

      {revisando && <RevisionSemana areaId={areaId} datos={datos} escribe={nivel.escribe} alCerrar={() => setRevisando(false)} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
      {eligio && <FichaProyecto key={eligio.proyecto} areaId={areaId} p={eligio} hoy={datos.hoy} escribe={nivel.escribe} alCerrar={() => setFicha(null)} alCambiar={() => { resumen.recargar(); alCambiar(); }} />}
    </section>
  );
}

function Activar({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  async function activar() {
    setOcupado(true);
    try {
      const r = await accion<{ por_revisar: unknown[] }>("proyectos.convertir_proyectos", { area: areaId, motivo: "activar Proyectos desde la web" });
      avisar(r.por_revisar.length ? `Proyectos activado; ${r.por_revisar.length} registros por revisar` : "Proyectos activado");
      alCambiar();
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo activar. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
    }
  }
  return (
    <OfertaPlegable clave={`proyectos.${areaId}`} titulo="Proyectos con avance real">
      {(ahoraNo) => (
    <section className="proy-rapido" aria-label="Activar Proyectos">
      <div className="hoja proy-bloque oferta-hoja">
        <h2>Proyectos con avance real</h2>
        <p className="gris">Activa el avance calculado con tus tareas e hitos, las dependencias, la carga de la semana y los avisos de lo que se atrasa. No se pierde nada de lo que ya tienes.</p>
        <button type="button" className="boton pri" disabled={ocupado} onClick={() => void activar()}>
          Activar
        </button>{" "}
        {ahoraNo}
      </div>
    </section>
      )}
    </OfertaPlegable>
  );
}
