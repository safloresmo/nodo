import { type Espacio, useAreas } from "../marco/areas.tsx";
import "./extensiones.css";

/** Los espacios donde la persona puede dar este permiso: el propio y los que administra. */
export const useEspaciosAdmin = (): Espacio[] => useAreas().espacios.filter((e) => e.tipo === "personal" || e.rol !== "miembro");

const nombreDe = (e: Espacio) => (e.tipo === "personal" ? `${e.nombre} (personal)` : e.nombre);

export const EXPLICACION_CREAR_AREAS =
  "Apagado por omisión. Si lo enciendes para un espacio, el agente podrá armar áreas nuevas completas en él, a tu nombre: colecciones, tableros y notas. Es aparte del nivel por área: no le da acceso a las áreas que ya existen, solo a las que él mismo cree. Con él también puede renombrar las áreas de ese espacio en que tiene nivel «definición» y ordenar las que ves; nunca archivarlas. Nunca puede más que tú, todo queda en el libro y se puede deshacer. Quitarlo después no borra lo que ya armó.";

/** Un interruptor por espacio, apagado por omisión, para la hoja de nueva llave y la pantalla de consentimiento. */
export function PermisoCrearAreas({ elegidos, alCambiar }: { elegidos: string[]; alCambiar: (siguiente: string[]) => void }) {
  const espacios = useEspaciosAdmin();
  if (espacios.length === 0) return null;
  return (
    <fieldset className="permiso-crear">
      <legend>Crear áreas nuevas</legend>
      <p className="aviso-permiso">{EXPLICACION_CREAR_AREAS}</p>
      {espacios.map((e) => (
        <label key={e.espacio} className="interruptor">
          <input type="checkbox" role="switch" checked={elegidos.includes(e.espacio)} onChange={(ev) => alCambiar(ev.target.checked ? [...elegidos, e.espacio] : elegidos.filter((x) => x !== e.espacio))} />
          <span>
            Puede crear áreas en {nombreDe(e)}
            <small>{elegidos.includes(e.espacio) ? "Encendido" : "Apagado"}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
