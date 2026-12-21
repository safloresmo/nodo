import { type FormEvent, useState } from "react";
import { ErrorCarga } from "../ui/Estados.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import "./archivadas.css";

interface Resumen {
  colecciones: number;
  registros: number;
  tableros: number;
  notas: number;
  widgets: number;
  personas: number;
  llaves: number;
  invitaciones: number;
  historial: number;
}
interface Archivada {
  area: string;
  nombre: string;
  version: number;
  espacio: string;
  archivada: string | null;
  archivada_por: string | null;
  puede_eliminar: boolean;
  resumen: Resumen;
}

const cuenta = (n: number, uno: string, varios: string) => `${n.toLocaleString("es-MX")} ${n === 1 ? uno : varios}`;
const contenido = (r: Resumen) => `${cuenta(r.colecciones, "colección", "colecciones")}, ${cuenta(r.registros, "registro", "registros")} y ${cuenta(r.tableros, "tablero", "tableros")}`;
const cuando = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" }) : null);

/** Las áreas archivadas de los espacios que administras: restaurarlas o eliminarlas para siempre. No pinta nada si no hay ninguna. */
export function AreasArchivadas() {
  const lectura = useAccion<{ areas: Archivada[] }>("nucleo.listar_areas_archivadas", {});
  const { recargar } = useAreas();
  const avisar = useAviso();
  const [eliminando, setEliminando] = useState<Archivada | null>(null);
  const [ocupada, setOcupada] = useState<string | null>(null);

  if (lectura.error) return <ErrorCarga que="las áreas archivadas" error={lectura.error} reintentar={lectura.recargar} />;
  const areas = lectura.datos?.areas ?? [];
  if (areas.length === 0) return null;

  async function restaurar(a: Archivada) {
    setOcupada(a.area);
    try {
      await accion("nucleo.restaurar_area", { area: a.area, version: a.version, motivo: "restaurada desde la web" });
      await recargar();
      lectura.recargar();
      avisar(`«${a.nombre}» volvió a tus áreas, tal como estaba.`);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo restaurar el área.");
    }
    setOcupada(null);
  }

  return (
    <section className="hoja" aria-labelledby="titulo-archivadas">
      <h2 id="titulo-archivadas">Áreas archivadas</h2>
      <p className="gris">Dejaron de verse y de servir a llaves, widgets y personas invitadas, pero se conserva todo. Restáuralas o elimínalas para siempre.</p>
      <ul className="filas">
        {areas.map((a) => (
          <li key={a.area} className="fila fila-archivada">
            <div className="crece">
              <strong>{a.nombre}</strong>
              <span className="gris"> · {a.espacio}</span>
              <div className="detalle gris">
                {[a.archivada && `Archivada el ${cuando(a.archivada)}`, a.archivada_por && `por ${a.archivada_por}`].filter(Boolean).join(" ") || "Archivada"} · {contenido(a.resumen)}
              </div>
            </div>
            <div className="acciones-fila">
              <button type="button" className="boton pri" disabled={ocupada === a.area} onClick={() => restaurar(a)} aria-label={`Restaurar ${a.nombre}`}>
                Restaurar
              </button>
              {a.puede_eliminar ? (
                <button type="button" className="boton peligro-suave" onClick={() => setEliminando(a)} aria-label={`Eliminar definitivamente ${a.nombre}`}>
                  Eliminar definitivamente
                </button>
              ) : (
                <span className="detalle gris">Solo el dueño del espacio la elimina.</span>
              )}
            </div>
          </li>
        ))}
      </ul>
      <EliminarArea
        area={eliminando}
        onCerrar={() => setEliminando(null)}
        onEliminada={async (a) => {
          setEliminando(null);
          await recargar();
          lectura.recargar();
          avisar(`Se eliminó «${a.nombre}» para siempre.`);
        }}
      />
    </section>
  );
}

/** Confirmación fuerte: lo que se pierde, que no se deshace y el nombre exacto del área escrito a mano. */
function EliminarArea({ area, onCerrar, onEliminada }: { area: Archivada | null; onCerrar: () => void; onEliminada: (a: Archivada) => void }) {
  const [escrito, setEscrito] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const igual = area !== null && escrito.trim() === area.nombre.trim();

  async function eliminar(ev: FormEvent) {
    ev.preventDefault();
    if (!area || !igual) return;
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.eliminar_area", { area: area.area, confirmar: escrito, motivo: "eliminada desde la web" });
      setEscrito("");
      onEliminada(area);
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo eliminar el área.");
    }
    setOcupado(false);
  }
  const cerrar = () => {
    setEscrito("");
    setError(null);
    onCerrar();
  };

  return (
    <Dialogo abierto={area !== null} onCerrar={cerrar} titulo={area ? `Eliminar «${area.nombre}» para siempre` : ""} clase="eliminar-area">
      {area && (
        <form onSubmit={eliminar} noValidate>
          <p className="advertencia">No se puede deshacer. Ni tú ni nadie podrá recuperarla después.</p>
          <ul className="consecuencias">
            <li>Se borra todo lo del área: {contenido(area.resumen)}, con sus notas y su historial.</li>
            <li>
              Se quitan los accesos de {cuenta(area.resumen.personas, "persona", "personas")}, las invitaciones pendientes, los topes de {cuenta(area.resumen.llaves, "llave o conexión", "llaves y conexiones")} y {cuenta(area.resumen.widgets, "widget", "widgets")}.
            </li>
            <li>En el libro del espacio solo queda una constancia: quién la eliminó, cuándo, su nombre y estas cuentas, sin el contenido.</li>
          </ul>
          <Campo etiqueta={`Escribe «${area.nombre}» para confirmar`} value={escrito} onChange={(e) => setEscrito(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200} error={error} />
          <div className="acciones">
            <button type="button" className="boton" onClick={cerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton peligro" disabled={ocupado || !igual}>
              Eliminar definitivamente
            </button>
          </div>
        </form>
      )}
    </Dialogo>
  );
}
