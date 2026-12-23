import { useResumen } from "./cambios.ts";

/** ¿Esta área de Viajes es del módulo? Las de la plantilla genérica de antes responden «invalido» y siguen con sus tableros. null: aún no se sabe. */
export function useViajesPropio(areaId: string, modulo: string | undefined): boolean | null {
  const r = useResumen(modulo === "viajes" ? areaId : null);
  if (modulo !== "viajes") return false;
  if (r.datos) return true;
  return r.error?.codigo === "invalido" ? false : null;
}
