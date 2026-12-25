import { useEffect, useSyncExternalStore } from "react";
import { type Lectura, accion, useAccion } from "../lib/api.ts";
import type { Resumen } from "./datos.ts";

// Una hoja que guarda algo avisa aquí y la portada que esté abierta lo vuelve a leer.
let cuenta = 0;
const oyentes = new Set<() => void>();
export function huboCambioDeVer(): void {
  cuenta++;
  for (const o of oyentes) o();
}
const suscribir = (f: () => void) => {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
};
export const useCuenta = () => useSyncExternalStore(suscribir, () => cuenta, () => 0);

export function useResumen(area: string | null): Lectura<Resumen> {
  const n = useCuenta();
  const lectura = useAccion<Resumen>(area ? "ver.resumen_ver" : null, { area });
  const { recargar } = lectura;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
  return lectura;
}

export const MOTIVO = "desde la web";
export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** Escribe con una acción de Ver y jugar y avisa a las pantallas abiertas. */
export async function escribir<T>(id: string, entrada: Record<string, unknown>): Promise<T> {
  const r = await accion<T>(id, { motivo: MOTIVO, ...entrada });
  huboCambioDeVer();
  return r;
}
