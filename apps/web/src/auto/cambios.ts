import { useEffect, useSyncExternalStore } from "react";
import { ErrorDeAccion, type Lectura, accion, useAccion } from "../lib/api.ts";
import type { Ficha, Resumen } from "./datos.ts";

// Una hoja que guarda algo avisa aquí y la portada y la ficha que estén abiertas lo vuelven a leer.
let cuenta = 0;
const oyentes = new Set<() => void>();
export function huboCambioDeAuto(): void {
  cuenta++;
  for (const o of oyentes) o();
}
const suscribir = (f: () => void) => (oyentes.add(f), () => void oyentes.delete(f));
const useCuenta = () => useSyncExternalStore(suscribir, () => cuenta, () => 0);

function useAlCambiar(lectura: Lectura<unknown>, n: number) {
  const { recargar } = lectura;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
}

export function useResumen(area: string): Lectura<Resumen> {
  const n = useCuenta();
  const lectura = useAccion<Resumen>("auto.resumen_auto", { area });
  useAlCambiar(lectura, n);
  return lectura;
}

export function useFicha(area: string, auto: string, recientes: number): Lectura<Ficha> {
  const n = useCuenta();
  const lectura = useAccion<Ficha>("auto.ficha_auto", { area, auto, recientes });
  useAlCambiar(lectura, n);
  return lectura;
}

export const MOTIVO = "desde la web";
export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** Escribe con una acción de Auto y avisa a las pantallas abiertas. */
export async function escribir<T>(id: string, entrada: Record<string, unknown>): Promise<T> {
  const r = await accion<T>(id, { motivo: MOTIVO, ...entrada });
  huboCambioDeAuto();
  return r;
}

/** Un número escrito con punto o coma; undefined si está vacío o no lo es. */
export function aNumero(texto: string): number | undefined {
  const t = texto.trim().replace(/,/g, ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
export const aEntero = (texto: string): number | undefined => {
  const n = aNumero(texto.replace(/[.,]\d*$/, ""));
  return n === undefined ? undefined : Math.round(n);
};
/** Con miles: «31,650» o «31 650». */
export const aKm = (texto: string): number | undefined => aEntero(texto.replace(/[\s,](?=\d{3}\b)/g, ""));
