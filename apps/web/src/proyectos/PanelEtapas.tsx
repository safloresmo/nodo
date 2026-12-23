import { useEffect, useState } from "react";
import { useAccion } from "../lib/api.ts";
import { useNivel } from "../tablero/nivel.ts";
import { FichaProyecto } from "./FichaProyecto.tsx";
import { Obra } from "./Obra.tsx";
import { ETAPAS, type FilaProyecto, nombreLegible } from "./logica.ts";
import "./proyectos.css";

interface Resumen {
  hoy: string;
  proyectos: FilaProyecto[];
}

/** Un tablero de columnas, una por etapa, con los proyectos de cada una: se ve de un golpe dónde está cada cosa. */
export function PanelEtapas({ areaId, alCambiar, alFaltar }: { areaId: string; alCambiar: () => void; /** Avisa si el panel no se puede pintar (área de plantilla o lectura fallida): entonces los bloques del tablero no se esconden. */ alFaltar?: (falta: boolean) => void }) {
  const r = useAccion<Resumen>("proyectos.resumen_proyectos", { area: areaId, campos: ["proyectos"] });
  const nivel = useNivel(areaId);
  const [ficha, setFicha] = useState<string | null>(null);
  const datos = r.datos;
  const falla = !!r.error || datos?.proyectos.length === 0;
  useEffect(() => alFaltar?.(falla), [falla, alFaltar]);
  if (!datos || datos.proyectos.length === 0) return null;
  const eligio = datos.proyectos.find((p) => p.proyecto === ficha) ?? null;
  // las etapas vacías de al final no estorban; una etapa con proyectos siempre sale
  const columnas = ETAPAS.filter((e) => e !== "En pausa" || datos.proyectos.some((p) => p.etapa === e));
  return (
    <section className="proy-etapas" aria-label="Proyectos por etapa">
      {columnas.map((e) => {
        const ps = datos.proyectos.filter((p) => p.etapa === e).sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
        return (
          <div className="proy-etapa hoja" key={e}>
            <h2>
              {e} <span className="gris">{ps.length}</span>
            </h2>
            {ps.length === 0 ? (
              <p className="proy-etapa-vacia gris">Nada en esta etapa.</p>
            ) : (
              <ul>
                {ps.map((p) => (
                  <li key={p.proyecto}>
                    <button type="button" onClick={() => setFicha(p.proyecto)}>
                      <span className="proy-mini" aria-hidden="true"><Obra etapa={p.etapa} /></span>
                      <span className="proy-nombre">{nombreLegible(p.nombre)}</span>
                      <span className="proy-meta">{p.tareas_abiertas ? `${p.tareas_abiertas} por hacer` : "sin tareas"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {eligio && <FichaProyecto key={eligio.proyecto} areaId={areaId} p={eligio} hoy={datos.hoy} escribe={nivel.escribe} alCerrar={() => setFicha(null)} alCambiar={() => { r.recargar(); alCambiar(); }} />}
    </section>
  );
}
