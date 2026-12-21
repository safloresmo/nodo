import { createContext, useContext } from "react";

/** Lo que una ficha pide abrir: un registro nuevo o uno que ya existe, con lo que el bloque alcanzó a mostrar. */
export type Pedida =
  | { modo: "crear"; coleccion: string; valores?: Record<string, unknown> }
  | { modo: "editar"; coleccion: string; registro: string; version: number; valores: Record<string, unknown> };

export interface CambioRapido {
  coleccion: string;
  registro: string;
  version: number;
  campos: Record<string, unknown>;
}

export interface UsoDeRegistros {
  /** Si quien mira puede añadir y cambiar registros en esta área. */
  escribe: boolean;
  /** Abre la ficha de un registro nuevo; `valores` pone de entrada lo que ya se sabe (la fecha del día que se tocó en un calendario). */
  anadir: (coleccion: string, valores?: Record<string, unknown>) => void;
  editar: (registro: Omit<Extract<Pedida, { modo: "editar" }>, "modo">) => void;
  /** Cambia campos sueltos sin abrir la ficha (marcar una casilla). Devuelve cuando el servidor respondió. */
  cambiar: (cambio: CambioRapido) => Promise<void>;
}

export const ContextoRegistros = createContext<UsoDeRegistros | null>(null);

export function useRegistros(): UsoDeRegistros {
  const uso = useContext(ContextoRegistros);
  if (!uso) throw new Error("useRegistros se usa dentro de <Registros>");
  return uso;
}
