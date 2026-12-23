import { useEffect, useSyncExternalStore } from "react";
import { type Lectura, accion, useAccion } from "../lib/api.ts";
import type { Ficha, Resumen } from "./datos.ts";

// Una hoja que guarda algo avisa aquí y la portada y la ficha que estén abiertas lo vuelven a leer.
let cuenta = 0;
const oyentes = new Set<() => void>();
export function huboCambioDeMascotas(): void {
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

function useAlCambiar(lectura: Lectura<unknown>, n: number) {
  const { recargar } = lectura;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
}

export function useResumen(area: string): Lectura<Resumen> {
  const n = useCuenta();
  const lectura = useAccion<Resumen>("mascotas.resumen_mascotas", { area });
  useAlCambiar(lectura, n);
  return lectura;
}

export function useFicha(area: string, mascota: string, recientes = 30): Lectura<Ficha> {
  const n = useCuenta();
  const lectura = useAccion<Ficha>("mascotas.ficha_mascota", { area, mascota, recientes });
  useAlCambiar(lectura, n);
  return lectura;
}

export const MOTIVO = "desde la web";
export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** Escribe con una acción de Mascotas y avisa a las pantallas abiertas. */
export async function escribir<T>(id: string, entrada: Record<string, unknown>): Promise<T> {
  const r = await accion<T>(id, { motivo: MOTIVO, ...entrada });
  huboCambioDeMascotas();
  return r;
}

/** Un número escrito con punto o coma; undefined si está vacío o no lo es. */
export function aNumero(texto: string): number | undefined {
  const t = texto.trim().replace(/,/g, ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
