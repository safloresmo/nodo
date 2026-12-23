import type { Rango } from "@nodo/blocks";
import { type ReactNode, createContext, useContext, useMemo } from "react";
import { leer } from "../lib/api.ts";
import type { Ok } from "./tipos.ts";

/**
 * Cómo un calendario pide los eventos de otro mes o semana: con la misma acción que calculó el tablero (la de su módulo), que
 * responde solo ese bloque. Pasa por `leer`, así que se comparte la llamada, se guarda lo ya visto para abrirlo sin señal y
 * los topes de lectura son los del tablero. Sin proveedor (Inicio, la vista previa del editor) el calendario no navega.
 */
export interface PedidorDeCalendarios {
  tablero: string;
  /** Un día en que abrir el calendario en lugar de hoy (el mes del próximo viaje). */
  abrirEn?: string | null;
  pedir: (bloque: string, rango: Rango) => Promise<Ok<"calendario">>;
}

const Contexto = createContext<PedidorDeCalendarios | null>(null);

export const usePedidorDeCalendarios = (): PedidorDeCalendarios | null => useContext(Contexto);

export function ProveedorDeCalendarios({ accion, tablero, abrirEn, children }: { accion: string | null; tablero: string; abrirEn?: string | null; children: ReactNode }) {
  const valor = useMemo<PedidorDeCalendarios | null>(
    () =>
      accion
        ? {
            tablero,
            abrirEn,
            async pedir(bloque, rango) {
              const r = await leer<{ datos: Record<string, { estado: string; tipo?: string; mensaje?: string }> }>(accion, { tablero, calendario: { bloque, desde: rango.desde, hasta: rango.hasta } });
              const d = r.datos[bloque];
              if (!d || d.estado !== "ok" || d.tipo !== "calendario") throw new Error(d?.mensaje ?? "No se pudo cargar este periodo.");
              return d as unknown as Ok<"calendario">;
            },
          }
        : null,
    [accion, tablero, abrirEn],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}
