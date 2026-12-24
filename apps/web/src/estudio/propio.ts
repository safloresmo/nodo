import { useResumen } from "./cambios.ts";

/** ¿Esta área de Estudio es del módulo? La hecha con la plantilla de antes responde «invalido» y sigue con sus tableros hasta que se active. null: aún no se sabe. */
export function useEstudioPropio(areaId: string, modulo: string | undefined): boolean | null {
  const r = useResumen(modulo === "estudio" ? areaId : null);
  if (modulo !== "estudio") return false;
  if (r.datos) return true;
  return r.error?.codigo === "invalido" ? false : null;
}
