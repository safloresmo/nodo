import { useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { Dialogo } from "../ui/Dialogo.tsx";
import { descargarPlantilla } from "./plantilla.ts";
import "./extensiones.css";

interface Exportada {
  nombre: string;
  definicion: Record<string, unknown>;
  registros: number;
  avisos: string[];
}

/** «Guardar esta área como plantilla»: baja la definición de `exportar_area` (sin ids, sin notas) con o sin los registros que ya tiene. */
export function GuardarPlantilla({ areaId, abierto, onCerrar }: { areaId: string; abierto: boolean; onCerrar: () => void }) {
  const [conRegistros, setConRegistros] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<{ archivo: string; r: Exportada } | null>(null);

  const cerrar = () => {
    setHecho(null);
    setError(null);
    setConRegistros(false);
    onCerrar();
  };

  async function descargar() {
    setOcupado(true);
    setError(null);
    try {
      const r = await accion<Exportada>("nucleo.exportar_area", { area: areaId, con_registros: conRegistros });
      setHecho({ archivo: descargarPlantilla(r.nombre, r.definicion, r.avisos), r });
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo guardar la plantilla.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={cerrar} titulo="Guardar esta área como plantilla" clase="ficha-ancha">
      {hecho ? (
        <>
          <p role="status">
            Se descargó <code>{hecho.archivo}</code>
            {hecho.r.registros > 0 ? ` con ${hecho.r.registros} registros` : ", sin registros"}. Para instalarlo en otro espacio, elige «Desde un archivo» al crear un área.
          </p>
          {hecho.r.avisos.length > 0 && (
            <>
              <p>Lo que no viajó:</p>
              <ul>
                {hecho.r.avisos.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </>
          )}
          <div className="acciones">
            <button type="button" className="boton pri" onClick={cerrar}>
              Listo
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Se baja un archivo con las colecciones, los campos y los tableros de esta área, sin ningún dato tuyo ni identificador de tu cuenta. Quedan fuera las notas y lo que es de un módulo.</p>
          <label className="interruptor">
            <input type="checkbox" checked={conRegistros} onChange={(e) => setConRegistros(e.target.checked)} />
            <span>
              Incluir los registros que ya tiene
              <small>Hasta 200 por colección. Quien reciba el archivo verá esos datos: no los incluyas si son privados.</small>
            </span>
          </label>
          {error && (
            <p className="error-formulario" role="alert">
              {error}
            </p>
          )}
          <div className="acciones">
            <button type="button" className="boton" onClick={cerrar}>
              Cancelar
            </button>
            <button type="button" className="boton pri" disabled={ocupado} onClick={() => void descargar()}>
              {ocupado ? "Preparando…" : "Descargar plantilla"}
            </button>
          </div>
        </>
      )}
    </Dialogo>
  );
}
