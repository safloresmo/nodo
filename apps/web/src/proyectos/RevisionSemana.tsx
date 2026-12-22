import { type FormEvent, useState } from "react";
import { fechaCorta } from "../lib/formato.ts";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { hacerTarea } from "./hecha.ts";
import { type FilaProyecto, type TareaDeRevision, nombreLegible, revisionDeLaSemana } from "./logica.ts";

const MOTIVO = "desde la revisión de la semana";

interface Datos {
  hoy: string;
  proyectos: FilaProyecto[];
  atrasado: { tareas: (TareaDeRevision & { dias: number })[] };
  proximas: TareaDeRevision[];
}

/** Un repaso corto: lo atrasado, los proyectos activos sin siguiente paso y lo que vence en 7 días. No guarda nada de la revisión misma. */
export function RevisionSemana({ areaId, datos, escribe, alCerrar, alCambiar }: { areaId: string; datos: Datos; escribe: boolean; alCerrar: () => void; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState(false);
  const [cambiando, setCambiando] = useState<{ tarea: string; fecha: string } | null>(null);
  const [pasos, setPasos] = useState<Record<string, string>>({});
  const { atrasadas, sinSiguiente, proximas } = revisionDeLaSemana(datos);

  async function hacer(f: () => Promise<string | void>) {
    setOcupado(true);
    try {
      const m = await f();
      if (m) avisar(m);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setOcupado(false);
      alCambiar();
    }
  }
  const cambiarFecha = (t: TareaDeRevision, vence: string | null, dicho: string) =>
    hacer(async () => {
      await accion("proyectos.cambiar_tarea", { area: areaId, tarea: t.tarea, version: t.version, vence, motivo: MOTIVO });
      setCambiando(null);
      return dicho;
    });
  const anadir = (ev: FormEvent, p: FilaProyecto) => {
    ev.preventDefault();
    const tarea = (pasos[p.proyecto] ?? "").trim();
    if (!tarea) return;
    void hacer(async () => {
      await accion("proyectos.anadir_tarea_proyecto", { area: areaId, proyecto: p.proyecto, tarea, motivo: MOTIVO });
      setPasos((x) => ({ ...x, [p.proyecto]: "" }));
      return `Tarea añadida a «${nombreLegible(p.nombre)}»`;
    });
  };

  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Revisión de la semana" clase="proy-ficha proy-revision" area="proyectos">
      {atrasadas.length + sinSiguiente.length + proximas.length === 0 && <p>Todo en orden: nada atrasado, ningún proyecto sin siguiente paso y nada que venza esta semana.</p>}

      {atrasadas.length > 0 && (
        <>
          <h3>Atrasadas</h3>
          <ul className="proy-filas">
            {atrasadas.map((t) => (
              <li key={t.tarea}>
                <span className="proy-texto rojo">
                  {t.que}
                  <small>
                    {t.proyecto} · era para el {fechaCorta(t.vence!, datos.hoy)} ({t.dias === 1 ? "hace 1 día" : `hace ${t.dias} días`})
                  </small>
                </span>
                {escribe && (
                  <span className="proy-botones">
                    <button type="button" className="boton" disabled={ocupado} aria-label={`Hecha: ${t.que}`} onClick={() => void hacer(() => hacerTarea(areaId, t, avisar, alCambiar))}>
                      Hecha
                    </button>
                    <button type="button" className="boton" disabled={ocupado} aria-label={`Cambiar la fecha: ${t.que}`} onClick={() => setCambiando({ tarea: t.tarea, fecha: datos.hoy })}>
                      Cambiar fecha
                    </button>
                    <button type="button" className="boton" disabled={ocupado} aria-label={`Quitar la fecha: ${t.que}`} onClick={() => void cambiarFecha(t, null, `«${t.que}» ya no tiene fecha`)}>
                      Quitar fecha
                    </button>
                  </span>
                )}
                {cambiando?.tarea === t.tarea && (
                  <form
                    className="proy-editar"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      void cambiarFecha(t, cambiando.fecha, `«${t.que}» ahora es para el ${fechaCorta(cambiando.fecha, datos.hoy)}`);
                    }}
                  >
                    <Campo etiqueta="Nueva fecha" type="date" value={cambiando.fecha} onChange={(e) => setCambiando({ tarea: t.tarea, fecha: e.target.value })} />
                    <span className="proy-botones">
                      <button type="submit" className="boton pri" disabled={!cambiando.fecha || ocupado}>
                        Guardar
                      </button>
                      <button type="button" className="boton" onClick={() => setCambiando(null)}>
                        Cancelar
                      </button>
                    </span>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {sinSiguiente.length > 0 && (
        <>
          <h3>Proyectos sin siguiente paso</h3>
          <ul className="proy-filas">
            {sinSiguiente.map((p) => (
              <li key={p.proyecto}>
                <span className="proy-texto">
                  {nombreLegible(p.nombre)}
                  <small>{p.etapa} · sin tareas abiertas</small>
                </span>
                {escribe && (
                  <form className="proy-editar" onSubmit={(ev) => anadir(ev, p)}>
                    <Campo etiqueta="¿Cuál es el siguiente paso?" value={pasos[p.proyecto] ?? ""} onChange={(e) => setPasos((x) => ({ ...x, [p.proyecto]: e.target.value }))} maxLength={200} />
                    <button type="submit" className="boton pri" disabled={!(pasos[p.proyecto] ?? "").trim() || ocupado}>
                      Añadir
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {proximas.length > 0 && (
        <>
          <h3>Vence en los próximos 7 días</h3>
          <ul className="proy-filas">
            {proximas.map((t) => (
              <li key={t.tarea}>
                <span className="proy-texto">
                  {t.que}
                  <small>
                    {t.proyecto} · {t.vence === datos.hoy ? "hoy" : fechaCorta(t.vence!, datos.hoy)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}
