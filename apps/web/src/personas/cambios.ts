import { useEffect, useSyncExternalStore } from "react";
import { type Lectura as LecturaDeApi, accion, useAccion } from "../lib/api.ts";
import type { Ficha, Lectura, Opcion } from "./datos.ts";

// Una hoja que guarda algo avisa aquí y la lista y la ficha que estén abiertas lo vuelven a leer.
let cuenta = 0;
const oyentes = new Set<() => void>();
export function huboCambioDePersonas(): void {
  cuenta++;
  for (const o of oyentes) o();
}
const suscribir = (f: () => void) => {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
};
const useCuenta = () => useSyncExternalStore(suscribir, () => cuenta, () => 0);

function useAlCambiar(lectura: LecturaDeApi<unknown>, n: number) {
  const { recargar } = lectura;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
}

export function usePersonas(): LecturaDeApi<Lectura> {
  const n = useCuenta();
  const lectura = useAccion<Lectura>("personas.ver_personas", {});
  useAlCambiar(lectura, n);
  return lectura;
}

export function useFicha(persona: string): LecturaDeApi<Ficha> {
  const n = useCuenta();
  const lectura = useAccion<Ficha>("personas.ver_persona", { persona });
  useAlCambiar(lectura, n);
  return lectura;
}

export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** Escribe con una acción de Personas y avisa a las pantallas abiertas. */
export async function escribir<T>(id: string, entrada: Record<string, unknown>): Promise<T> {
  const r = await accion<T>(id, entrada);
  huboCambioDePersonas();
  return r;
}

export function usarOpciones(persona: string): LecturaDeApi<{ opciones: Opcion[]; ligada: string[] }> {
  return useAccion<{ opciones: Opcion[]; ligada: string[] }>("personas.ofrecer_ligas", { persona });
}
