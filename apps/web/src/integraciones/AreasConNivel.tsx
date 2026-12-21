import { useAreas } from "../marco/areas.tsx";
import { Selector } from "../ui/Campo.tsx";

export type Nivel = "leer" | "datos" | "definicion";
const NIVELES: Nivel[] = ["leer", "datos", "definicion"];
const TEXTO_NIVEL: Record<Nivel, string> = { leer: "Solo ver", datos: "Ver y anotar", definicion: "Cambiar también la estructura" };

/** Una fila por área con el nivel que se le da, hasta el propio: nunca se da más de lo que se tiene. «Sin acceso» es el valor por omisión. */
export function AreasConNivel({ niveles, alCambiar }: { niveles: Record<string, Nivel | "">; alCambiar: (siguiente: Record<string, Nivel | "">) => void }) {
  const { areas } = useAreas();
  return (
    <fieldset className="niveles">
      <legend>Áreas y nivel</legend>
      {areas.length === 0 && <p className="gris">Aún no tienes áreas a las que darle acceso.</p>}
      {areas.map((a) => (
        <Selector key={a.area} etiqueta={`${a.nombre} · ${a.espacio}`} value={niveles[a.area] ?? ""} onChange={(e) => alCambiar({ ...niveles, [a.area]: e.target.value as Nivel | "" })}>
          <option value="">Sin acceso</option>
          {NIVELES.slice(0, Math.max(NIVELES.indexOf(a.nivel), NIVELES.indexOf((niveles[a.area] || "leer") as Nivel)) + 1).map((n) => (
            <option key={n} value={n}>
              {TEXTO_NIVEL[n]}
            </option>
          ))}
        </Selector>
      ))}
      <small className="gris">Nunca se llega más lejos que tú. No hay acceso a «todas las áreas»: eliges cada una.</small>
    </fieldset>
  );
}

export const elegidas = (niveles: Record<string, Nivel | "">) => Object.entries(niveles).filter(([, n]) => n) as [string, Nivel][];
