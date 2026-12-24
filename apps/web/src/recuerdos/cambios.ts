import { useEffect, useSyncExternalStore } from "react";
import { type Lectura as LecturaDeApi, accion, useAccion } from "../lib/api.ts";
import type { Dia, Lectura } from "./datos.ts";

// Una hoja que guarda algo avisa aquí y lo que esté abierto lo vuelve a leer. También cuenta los cambios de foto para pedirlas otra vez.
let cuenta = 0;
const oyentes = new Set<() => void>();
export function huboCambioDeRecuerdos(): void {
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

function useAlCambiar(lectura: LecturaDeApi<unknown>, n: number) {
  const { recargar } = lectura;
  useEffect(() => {
    if (n > 0) recargar();
  }, [n]);
}

export function useRecuerdos(mes: string | undefined): LecturaDeApi<Lectura> {
  const n = useCuenta();
  const lectura = useAccion<Lectura>("recuerdos.ver_recuerdos", mes ? { mes } : {});
  useAlCambiar(lectura, n);
  return lectura;
}

export function useDia(dia: string | null): LecturaDeApi<Dia> {
  const n = useCuenta();
  const lectura = useAccion<Dia>(dia ? "recuerdos.ver_dia" : null, { dia });
  useAlCambiar(lectura, n);
  return lectura;
}

export const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : "No se pudo. Inténtalo otra vez.");

/** Escribe con una acción de Recuerdos y avisa a las pantallas abiertas. */
export async function escribir<T>(id: string, entrada: Record<string, unknown>): Promise<T> {
  const r = await accion<T>(id, entrada);
  huboCambioDeRecuerdos();
  return r;
}

/** Sube o quita la foto de un día ya guardado; devuelve el motivo si no se pudo. */
export async function guardarFoto(ref: string, foto: Blob | "quitar"): Promise<string | null> {
  try {
    const r = await fetch(`/api/recuerdo-foto/${ref}`, foto === "quitar" ? { method: "DELETE", credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "content-type": foto.type }, body: foto });
    if (!r.ok && !(foto === "quitar" && r.status === 404)) return ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "No se guardó la foto.";
    huboCambioDeRecuerdos();
    return null;
  } catch {
    return "No se guardó la foto: no hay conexión con Nodo.";
  }
}
