import { useResumen } from "./cambios.ts";

/** ¿Esta área de Viajes es del módulo? Las de la plantilla genérica de antes responden «invalido» y siguen con sus tableros. null: aún no se sabe. */
export function useViajesPropio(areaId: string, modulo: string | undefined): boolean | null {
  const r = useResumen(modulo === "viajes" ? areaId : null);
  if (modulo !== "viajes") return false;
  if (r.datos) return true;
  return r.error?.codigo === "invalido" ? false : null;
}

/** El día de salida del próximo viaje, para que su calendario abra en ese mes; null si no hay o no es de este módulo. */
export function useProximaSalida(areaId: string, modulo: string | undefined): string | null {
  const r = useResumen(modulo === "viajes" ? areaId : null);
  const v = r.datos?.viajes.find((x) => x.id === r.datos?.proximo);
  return v?.salida ?? null;
}
