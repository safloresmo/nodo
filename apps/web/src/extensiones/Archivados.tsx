import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import "./extensiones.css";

interface Col {
  coleccion: string;
  nombre: string;
  version: number;
}
interface Tab {
  tablero: string;
  nombre: string;
  version: number;
}

/** Las colecciones y los tableros archivados de un área, con «Restaurar»; sus registros nunca se tocaron. */
export function ArchivadosDelArea({ areaId, abierto, onCerrar, alCambiar }: { areaId: string; abierto: boolean; onCerrar: () => void; alCambiar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Archivados del área" clase="ficha-ancha">
      <Contenido areaId={areaId} onCerrar={onCerrar} alCambiar={alCambiar} />
    </Dialogo>
  );
}

function Contenido({ areaId, onCerrar, alCambiar }: { areaId: string; onCerrar: () => void; alCambiar: () => void }) {
  const cols = useAccion<{ colecciones: Col[] }>("nucleo.listar_colecciones", { area: areaId, archivadas: true });
  const tabs = useAccion<{ tableros: (Tab & { archivado: boolean })[] }>("nucleo.listar_tableros", { area: areaId, archivados: true });
  const { recargar } = useAreas();
  const avisar = useAviso();
  const [ocupado, setOcupado] = useState<string | null>(null);

  async function restaurar(id: string, accionId: string, entrada: Record<string, unknown>, nombre: string, recarga: () => void) {
    setOcupado(id);
    try {
      await accion(accionId, { ...entrada, motivo: "restaurado desde la web" });
      recarga();
      recargar();
      alCambiar();
      avisar(`«${nombre}» volvió al área.`);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo restaurar.");
    }
    setOcupado(null);
  }

  return (
    <>
      <Cargable lectura={cols} que="las colecciones archivadas">
        {({ colecciones }) => (
          <section aria-labelledby="arch-cols">
            <h3 id="arch-cols">Colecciones</h3>
            {colecciones.length === 0 ? (
              <p className="gris">No hay colecciones archivadas.</p>
            ) : (
              <ul className="lista-archivados">
                {colecciones.map((c) => (
                  <li key={c.coleccion}>
                    <span>{c.nombre}</span>
                    <button type="button" className="boton" disabled={ocupado !== null} aria-label={`Restaurar la colección ${c.nombre}`} onClick={() => void restaurar(c.coleccion, "nucleo.restaurar_coleccion", { coleccion: c.coleccion, version: c.version }, c.nombre, cols.recargar)}>
                      Restaurar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </Cargable>
      <Cargable lectura={tabs} que="los tableros archivados">
        {({ tableros }) => {
          const fuera = tableros.filter((t) => t.archivado);
          return (
            <section aria-labelledby="arch-tabs">
              <h3 id="arch-tabs">Tableros</h3>
              {fuera.length === 0 ? (
                <p className="gris">No hay tableros archivados.</p>
              ) : (
                <ul className="lista-archivados">
                  {fuera.map((t) => (
                    <li key={t.tablero}>
                      <span>{t.nombre}</span>
                      <button type="button" className="boton" disabled={ocupado !== null} aria-label={`Restaurar el tablero ${t.nombre}`} onClick={() => void restaurar(t.tablero, "nucleo.restaurar_tablero", { tablero: t.tablero, version: t.version }, t.nombre, tabs.recargar)}>
                        Restaurar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        }}
      </Cargable>
      <div className="acciones">
        <button type="button" className="boton pri" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
    </>
  );
}
