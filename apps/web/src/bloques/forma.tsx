import { FORMAS } from "@nodo/blocks/cliente";
import { type ReactNode, createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";

/** Las gráficas que se pueden dibujar de más de una forma. */
export type TipoConForma = keyof typeof FORMAS;
export const tieneForma = (tipo: string): tipo is TipoConForma => tipo in FORMAS;

interface Contexto {
  tablero: string;
  /** Fija la forma en la definición del tablero; solo quien puede editarlo. Sin él, la elección queda en este dispositivo. */
  fijar?: (bloque: string, forma: string) => Promise<void>;
}
const Ctx = createContext<Contexto>({ tablero: "" });

const clave = (tablero: string, bloque: string) => `nodo.forma.${tablero}.${bloque}`;
const guardada = (tablero: string, bloque: string): string | null => {
  try {
    return localStorage.getItem(clave(tablero, bloque));
  } catch {
    return null;
  }
};
const recordar = (tablero: string, bloque: string, forma: string | null) => {
  try {
    if (forma) localStorage.setItem(clave(tablero, bloque), forma);
    else localStorage.removeItem(clave(tablero, bloque));
  } catch {
    // sin almacenamiento (modo privado): la elección dura lo que dure la página
  }
};

/** Quien puede editar el tablero guarda la forma en su definición; los demás, en este dispositivo. */
export function ProveedorDeFormas({ tablero, version, puedeDefinir, recargar, children }: { tablero: string; version: number; puedeDefinir: boolean; recargar: () => void; children: ReactNode }) {
  const avisar = useAviso();
  const vigente = useRef(version);
  vigente.current = Math.max(vigente.current, version);
  const fijar = useCallback(
    async (bloque: string, forma: string) => {
      try {
        const r = await accion<{ version: number }>("nucleo.cambiar_tablero", { operacion: "configurar", tablero, bloque, opciones: { forma }, version: vigente.current, motivo: "forma de la gráfica elegida desde el tablero" });
        vigente.current = r.version;
        recargar();
      } catch (e) {
        // sin permiso o con el tablero ya cambiado, la elección sigue valiendo en este dispositivo
        if (e instanceof ErrorDeAccion && e.codigo === "conflicto") recargar();
        else avisar("No se pudo guardar en el tablero; queda solo en este dispositivo.");
        throw e;
      }
    },
    [tablero, recargar, avisar],
  );
  const valor = useMemo(() => ({ tablero, ...(puedeDefinir ? { fijar } : {}) }), [tablero, puedeDefinir, fijar]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/** La forma con que se dibuja una gráfica: la que eligió este dispositivo, si no la fijada en el tablero, si no la de siempre. */
export function useForma(bloque: string, tipo: string, deLaDefinicion: unknown, porOmision?: string): [string, (f: string) => void] {
  const { tablero, fijar } = useContext(Ctx);
  const formas: readonly string[] = tieneForma(tipo) ? FORMAS[tipo] : [""];
  const [local, setLocal] = useState<string | null>(() => guardada(tablero, bloque));
  const ok = (f: unknown): f is string => typeof f === "string" && formas.includes(f);
  const forma = ok(local) ? local : ok(deLaDefinicion) ? deLaDefinicion : ok(porOmision) ? porOmision : formas[0]!;
  const cambiar = (f: string) => {
    setLocal(f);
    if (fijar) fijar(bloque, f).then(() => recordar(tablero, bloque, null), () => recordar(tablero, bloque, f));
    else recordar(tablero, bloque, f);
  };
  return [forma, cambiar];
}
