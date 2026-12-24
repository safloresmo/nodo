import { useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { consultar } from "../lib/consulta.ts";
import { useAviso } from "../ui/Aviso.tsx";

interface Festivo {
  fecha: string;
  nombre: string;
}
const MOTIVO = "festivos oficiales de México";

/** Los festivos oficiales de México del año (Nager.Date) para anotarlos en un toque; los que ya tienes se marcan y no se repiten. */
export function FestivosOficiales({ areaId, alCambiar }: { areaId: string; alCambiar: () => void }) {
  const avisar = useAviso();
  const anio = new Date().getFullYear();
  const [lista, setLista] = useState<Festivo[] | null>(null);
  const [tengo, setTengo] = useState<Set<string>>(new Set());
  const [cargando, setCargando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  async function traer() {
    setCargando(true);
    setMensaje(null);
    const r = await consultar<Festivo[]>("festivos", { anio });
    if (!r.ok || !r.datos?.length) {
      setCargando(false);
      return setMensaje(r.ok ? "No hay festivos para ese año." : r.error);
    }
    try {
      const { colecciones } = await accion<{ colecciones: { coleccion: string; clave: string }[] }>("nucleo.listar_colecciones", { area: areaId });
      const col = colecciones.find((c) => c.clave === "festivos");
      const ya = new Set<string>();
      if (col) {
        const x = await accion<{ registros: { datos: { fecha?: string; empleo?: string | null } }[] }>("nucleo.leer_registros", { coleccion: col.coleccion, campos: ["fecha", "empleo"] });
        for (const f of x.registros) if (f.datos.fecha && !f.datos.empleo) ya.add(f.datos.fecha);
      }
      setTengo(ya);
      setLista(r.datos);
    } catch (e) {
      setMensaje(e instanceof ErrorDeAccion ? e.message : "No se pudo leer lo que ya tienes.");
    }
    setCargando(false);
  }
  async function anadir(todos: Festivo[]) {
    setOcupado(true);
    const puestos = new Set(tengo);
    try {
      for (const f of todos) {
        await accion("trabajo.registrar_festivo", { area: areaId, fecha: f.fecha, nombre: f.nombre, tipo: "Obligatorio por ley", motivo: MOTIVO });
        puestos.add(f.fecha);
      }
      avisar(todos.length === 1 ? "Festivo anotado." : `${todos.length} festivos anotados.`);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setTengo(puestos);
      setOcupado(false);
      alCambiar();
    }
  }
  const faltan = lista?.filter((f) => !tengo.has(f.fecha)) ?? [];
  return (
    <section className="hoja trabajo-bloque trabajo-festivos" aria-label="Festivos oficiales">
      <h2>Festivos oficiales {anio}</h2>
      {!lista ? (
        <>
          <p className="gris">Trae los días festivos de México para anotarlos de una vez. Cada uno vale para todos tus empleos.</p>
          <button type="button" className="boton" disabled={cargando} onClick={() => void traer()}>
            {cargando ? "Trayendo…" : "Ver festivos oficiales"}
          </button>
        </>
      ) : (
        <>
          <ul className="trabajo-lista">
            {lista.map((f) => (
              <li key={f.fecha}>
                <span className="crece">
                  <b>{f.nombre}</b> <small className="gris">{f.fecha}</small>
                </span>
                {tengo.has(f.fecha) ? (
                  <small className="gris">ya anotado</small>
                ) : (
                  <button type="button" className="boton" disabled={ocupado} onClick={() => void anadir([f])}>
                    Anotar
                  </button>
                )}
              </li>
            ))}
          </ul>
          {faltan.length > 1 && (
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void anadir(faltan)}>
              Anotar los {faltan.length} que faltan
            </button>
          )}
          <small className="gris">Fuente: Nager.Date. Revisa los puentes y los días que tu empleo da distinto.</small>
        </>
      )}
      {mensaje && (
        <small className="gris" role="status">
          {mensaje}
        </small>
      )}
    </section>
  );
}
