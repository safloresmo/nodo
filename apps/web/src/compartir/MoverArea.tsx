import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { type Espacio, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import "./compartir.css";

/** Los espacios a los que se puede mover un área: solo su dueño la mueve, a los que administra, menos donde ya está. */
export function useDestinos(areaId: string): Espacio[] {
  const { areas, espacios } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || espacios.find((e) => e.espacio === area.espacio_id)?.rol !== "dueno") return [];
  return espacios.filter((e) => e.espacio !== area.espacio_id && (e.rol === "dueno" || e.rol === "administrador"));
}

export function MoverArea({ areaId, abierto, onCerrar }: { areaId: string; abierto: boolean; onCerrar: () => void }) {
  const { areas, recargar } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  const destinos = useDestinos(areaId);
  const avisar = useAviso();
  const [elegido, setElegido] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const destino = destinos.find((d) => d.espacio === (elegido || destinos[0]?.espacio));

  async function mover(e: FormEvent) {
    e.preventDefault();
    if (!area || !destino) return;
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.mover_area", { area: areaId, espacio: destino.espacio, motivo: `movida a «${destino.nombre}» desde la web` });
      await recargar();
      onCerrar();
      avisar(`«${area.nombre}» ahora está en «${destino.nombre}»`);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo mover el área.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Mover a otro espacio">
      {area && destino ? (
        <form onSubmit={mover} noValidate>
          <Selector etiqueta="Espacio de destino" value={destino.espacio} onChange={(e) => setElegido(e.target.value)}>
            {destinos.map((d) => (
              <option key={d.espacio} value={d.espacio}>
                {d.nombre}
              </option>
            ))}
          </Selector>
          <ul className="consecuencias">
            <li>Se va todo con ella: colecciones, registros, tableros, notas e historial.</li>
            <li>Quien ya tiene acceso a «{area.nombre}» lo conserva, con el mismo nivel.</li>
            <li>Quienes administran «{destino.nombre}» podrán verla.</li>
            <li>Quienes administran «{area.espacio}» y no «{destino.nombre}» dejan de verla, y también sus llaves y widgets sobre ella.</li>
          </ul>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={onCerrar}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Mover
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>Para mover un área necesitas administrar otro espacio además de este.</p>
          <div className="acciones">
            <button type="button" className="boton" onClick={onCerrar}>
              Cerrar
            </button>
          </div>
        </>
      )}
    </Dialogo>
  );
}
