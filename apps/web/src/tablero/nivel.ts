import { useAreas } from "../marco/areas.tsx";

export interface Nivel {
  /** Puede cambiar áreas, colecciones y tableros. */
  define: boolean;
  /** Puede añadir y cambiar registros. */
  escribe: boolean;
}

/** Lo que puede hacer quien mira en un área, según el nivel que el servidor da con la lista de áreas. */
export function useNivel(areaId: string): Nivel {
  const nivel = useAreas().areas.find((a) => a.area === areaId)?.nivel;
  return { define: nivel === "definicion", escribe: nivel === "definicion" || nivel === "datos" };
}
