import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaCorta } from "../lib/formato.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Portada } from "./Portada.tsx";
import { REPETICIONES, hacerTarea } from "./hecha.ts";
import { ETAPAS, type FilaProyecto, nombreLegible, ultimaActividad } from "./logica.ts";

interface Ficha {
  /** Si el área sabe repetir tareas; un área hecha antes lo gana con «actualizar_proyectos». */
  con_repite: boolean;
  tareas: { tarea: string; version: number; que: string; vence: string | null; repite: string | null; hecha: boolean; bloqueada: boolean }[];
  hitos: { hito: string; version: number; que: string; fecha: string; cumplido: boolean }[];
  bitacora: { fecha: string; entrada: string; horas: number | null }[];
}
const MOTIVO = "desde Proyectos";
const https = (s: string) => /^https:\/\//i.test(s) && URL.canParse(s);

/** Todo lo de un proyecto en una ficha: portada, etapa con un toque, datos, tareas, hitos y bitácora. */
export function FichaProyecto({ areaId, p, hoy, escribe, alCerrar, alCambiar }: { areaId: string; p: FilaProyecto; hoy: string; escribe: boolean; alCerrar: () => void; alCambiar: () => void }) {
  const ficha = useAccion<Ficha>("proyectos.ficha_proyecto", { area: areaId, proyecto: p.proyecto });
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [descripcion, setDescripcion] = useState(p.descripcion ?? "");
  const [enlace, setEnlace] = useState(p.enlace ?? "");
  const [portada, setPortada] = useState("");
  const [tarea, setTarea] = useState("");
  const [venceNueva, setVenceNueva] = useState("");
  const [repiteNueva, setRepiteNueva] = useState("");
  const [editando, setEditando] = useState<{ tarea: string; vence: string; repite: string } | null>(null);
  const [hito, setHito] = useState("");
  const [fechaHito, setFechaHito] = useState("");
  const [nota, setNota] = useState("");
  const d = ficha.datos;

  async function hacer(f: () => Promise<string | void>) {
    setOcupado(true);
    try {
      const m = await f();
      if (m) avisar(m);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
      ficha.recargar();
      alCambiar();
    }
  }
  const llamar = (id: string, extra: object) => accion(id, { area: areaId, proyecto: p.proyecto, motivo: MOTIVO, ...extra });

  const cambiaron = descripcion.trim() !== (p.descripcion ?? "") || enlace.trim() !== (p.enlace ?? "") || portada.trim() !== "";
  const guardar = (ev: FormEvent) => {
    ev.preventDefault();
    void hacer(async () => {
      const cambios: Record<string, string | null> = {};
      if (descripcion.trim() !== (p.descripcion ?? "")) cambios.descripcion = descripcion.trim() || null;
      if (enlace.trim() !== (p.enlace ?? "")) cambios.enlace = enlace.trim() || null;
      if (portada.trim()) cambios.portada = portada.trim();
      await llamar("proyectos.cambiar_proyecto", cambios);
      setPortada("");
      return "Guardado";
    });
  };
  const anadir = (ev: FormEvent, que: () => Promise<unknown>, limpiar: () => void, dicho: string) => {
    ev.preventDefault();
    void hacer(async () => {
      await que();
      limpiar();
      return dicho;
    });
  };

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={
        <span className="proy-titulo">
          <span>{nombreLegible(p.nombre)}</span>
          {escribe && (
            <button type="button" className="boton" aria-pressed={p.favorito} aria-label={p.favorito ? "Quitar de fijados" : "Fijar arriba"} disabled={ocupado} onClick={() => void hacer(async () => (await llamar("proyectos.cambiar_proyecto", { favorito: !p.favorito }), p.favorito ? "Ya no está fijado" : "Fijado: sale primero"))}>
              {p.favorito ? "Fijado" : "Fijar"}
            </button>
          )}
        </span>
      } clase="proy-ficha" area="proyectos">
      <Portada p={p} escribe={escribe} proporcion="16 / 9" />
      <p className="proy-actividad">Última actividad: {ultimaActividad(p.actividad_real, hoy)}</p>

      <h3>Etapa</h3>
      <div className="proy-chips" role="group" aria-label="Etapa">
        {ETAPAS.map((e) => (
          <button key={e} type="button" className={e === p.etapa ? "boton pri" : "boton"} aria-pressed={e === p.etapa} disabled={!escribe || ocupado} onClick={() => e !== p.etapa && void hacer(async () => (await llamar("proyectos.mover_etapa", { etapa: e }), `«${nombreLegible(p.nombre)}» pasó a ${e}`))}>
            {e}
          </button>
        ))}
      </div>
      <h3>Tareas</h3>
      {d && d.tareas.length === 0 && <p className="gris">Sin tareas todavía.</p>}
      <ul className="proy-filas">
        {d?.tareas.map((t) => (
          <li key={t.tarea} className={t.hecha ? "hecha" : undefined}>
            <span className="proy-texto">
              {t.que}
              <small>{t.hecha ? "Hecha" : [t.bloqueada ? "Espera a otra" : null, t.vence ? fechaCorta(t.vence) : null, t.repite].filter(Boolean).join(" · ")}</small>
            </span>
            {escribe && !t.hecha && (
              <span className="proy-botones">
                {!t.bloqueada && (
                  <button type="button" className="boton" disabled={ocupado} aria-label={`Hecha: ${t.que}`} onClick={() => void hacer(() => hacerTarea(areaId, t, avisar, () => { ficha.recargar(); alCambiar(); }))}>
                    Hecha
                  </button>
                )}
                {d.con_repite && (
                  <button type="button" className="boton" disabled={ocupado} aria-label={`Cambiar: ${t.que}`} onClick={() => setEditando({ tarea: t.tarea, vence: t.vence ?? "", repite: t.repite ?? "" })}>
                    Cambiar
                  </button>
                )}
              </span>
            )}
            {editando?.tarea === t.tarea && (
              <form
                className="proy-editar"
                onSubmit={(ev) =>
                  anadir(ev, () => llamar("proyectos.cambiar_tarea", { tarea: t.tarea, version: t.version, vence: editando.vence || null, repite: editando.repite || null }), () => setEditando(null), "Tarea cambiada")
                }
              >
                <Campo etiqueta="Vence" type="date" value={editando.vence} onChange={(e) => setEditando({ ...editando, vence: e.target.value })} />
                <Selector etiqueta="Se repite" value={editando.repite} onChange={(e) => setEditando({ ...editando, repite: e.target.value })} error={editando.repite && !editando.vence ? "Para que se repita, elige una fecha." : null}>
                  <option value="">No se repite</option>
                  {REPETICIONES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Selector>
                <span className="proy-botones">
                  <button type="submit" className="boton pri" disabled={ocupado || (!!editando.repite && !editando.vence)}>
                    Guardar
                  </button>
                  <button type="button" className="boton" onClick={() => setEditando(null)}>
                    Cancelar
                  </button>
                </span>
              </form>
            )}
          </li>
        ))}
      </ul>
      {escribe && (
        <form className="proy-anadir proy-tarea-nueva" onSubmit={(ev) => anadir(ev, () => llamar("proyectos.anadir_tarea_proyecto", { tarea: tarea.trim(), ...(venceNueva ? { vence: venceNueva } : {}), ...(repiteNueva ? { repite: repiteNueva } : {}) }), () => (setTarea(""), setVenceNueva(""), setRepiteNueva("")), "Tarea añadida")}>
          <Campo etiqueta="Nueva tarea" value={tarea} onChange={(e) => setTarea(e.target.value)} maxLength={200} />
          {d?.con_repite && (
            <>
              <Campo etiqueta="Vence" type="date" value={venceNueva} onChange={(e) => setVenceNueva(e.target.value)} />
              <Selector etiqueta="Se repite" value={repiteNueva} onChange={(e) => setRepiteNueva(e.target.value)} error={repiteNueva && !venceNueva ? "Para que se repita, elige una fecha." : null}>
                <option value="">No se repite</option>
                {REPETICIONES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Selector>
            </>
          )}
          <button type="submit" className="boton" disabled={!tarea.trim() || ocupado || (!!repiteNueva && !venceNueva)}>
            Añadir
          </button>
        </form>
      )}

      <h3>Hitos</h3>
      {d && d.hitos.length > 0 && <CaminoDeHitos hitos={d.hitos} />}
      {d && d.hitos.length === 0 && <p className="gris">Sin hitos todavía.</p>}
      <ul className="proy-filas">
        {d?.hitos.map((h) => (
          <li key={h.hito} className={h.cumplido ? "hecha" : undefined}>
            <span className="proy-texto">
              {h.que}
              <small>{h.cumplido ? "Cumplido" : fechaCorta(h.fecha)}</small>
            </span>
            {escribe && !h.cumplido && (
              <button type="button" className="boton" disabled={ocupado} aria-label={`Cumplido: ${h.que}`} onClick={() => void hacer(async () => (await llamar("proyectos.cumplir_hito", { hito: h.hito, version: h.version }), `«${h.que}» cumplido`))}>
                Cumplido
              </button>
            )}
          </li>
        ))}
      </ul>
      {escribe && (
        <form className="proy-anadir proy-hito" onSubmit={(ev) => anadir(ev, () => llamar("proyectos.anadir_hito", { hito: hito.trim(), fecha: fechaHito }), () => (setHito(""), setFechaHito("")), "Hito añadido")}>
          <Campo etiqueta="Nuevo hito" value={hito} onChange={(e) => setHito(e.target.value)} maxLength={200} />
          <Campo etiqueta="Fecha" type="date" value={fechaHito} onChange={(e) => setFechaHito(e.target.value)} />
          <button type="submit" className="boton" disabled={!hito.trim() || !fechaHito || ocupado}>
            Añadir
          </button>
        </form>
      )}

      <h3>Bitácora</h3>
      {escribe && (
        <form className="proy-anadir" onSubmit={(ev) => anadir(ev, () => llamar("proyectos.anotar", { entrada: nota.trim() }), () => setNota(""), "Anotado en la bitácora")}>
          <Campo etiqueta="Qué hiciste" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={2000} />
          <button type="submit" className="boton" disabled={!nota.trim() || ocupado}>
            Anotar
          </button>
        </form>
      )}
      {d && d.bitacora.length === 0 && <p className="gris">Nada anotado todavía.</p>}
      <ul className="proy-filas">
        {d?.bitacora.map((b, i) => (
          <li key={`${b.fecha}-${i}`}>
            <span className="proy-texto">
              {b.entrada}
              <small>{[fechaCorta(b.fecha), b.horas ? `${b.horas} h` : null].filter(Boolean).join(" · ")}</small>
            </span>
          </li>
        ))}
      </ul>

      <h3>Datos</h3>
      {escribe ? (
        <form className="proy-datos" onSubmit={guardar}>
          <Campo etiqueta="Descripción" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Qué es, en una frase" maxLength={500} />
          <Campo etiqueta="Repositorio o sitio" type="url" inputMode="url" autoCapitalize="none" value={enlace} onChange={(e) => setEnlace(e.target.value)} placeholder="https://…" maxLength={2000} />
          <Campo etiqueta={p.con_portada ? "Cambiar la portada" : "Portada"} type="url" inputMode="url" autoCapitalize="none" value={portada} onChange={(e) => setPortada(e.target.value)} placeholder="https://…/imagen.jpg" maxLength={2000} ayuda="La dirección de la imagen misma. Nodo la baja una vez." />
          <button type="submit" className="boton pri" disabled={!cambiaron || ocupado}>
            Guardar
          </button>
        </form>
      ) : (
        <>
          {p.descripcion && <p>{p.descripcion}</p>}
          {p.enlace && https(p.enlace) && (
            <a className="proy-enlace" href={p.enlace} target="_blank" rel="noopener noreferrer">
              {new URL(p.enlace).hostname.replace(/^www\./, "")}
            </a>
          )}
        </>
      )}
      {escribe && p.enlace && https(p.enlace) && (
        <a className="proy-enlace" href={p.enlace} target="_blank" rel="noopener noreferrer">
          Abrir {new URL(p.enlace).hostname.replace(/^www\./, "")}
        </a>
      )}

      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

/** El camino de los hitos de la fecha más cercana a la más lejana: lo cumplido relleno y, en el primero que falta, «vas aquí». */
function CaminoDeHitos({ hitos }: { hitos: Ficha["hitos"] }) {
  const orden = [...hitos].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const siguiente = orden.findIndex((h) => !h.cumplido);
  return (
    <ol className="proy-camino" aria-label="El camino de tus hitos">
      {orden.map((h, i) => (
        <li key={h.hito} className={h.cumplido ? "hecho" : i === siguiente ? "aqui" : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" />
            {h.cumplido && <path d="M7.5 12.5 L10.5 15.5 L16.5 9" />}
          </svg>
          <b>{h.que}</b>
          <small>{i === siguiente ? "Vas aquí · " : ""}{fechaCorta(h.fecha)}</small>
        </li>
      ))}
    </ol>
  );
}
