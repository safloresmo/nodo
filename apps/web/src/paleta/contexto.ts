import { createContext, useContext } from "react";

export interface UsoDePaleta {
  /** Abre la paleta de comandos y búsqueda. */
  abrir: () => void;
  /** Abre la lista de colecciones donde se puede añadir; al elegir una, el formulario. */
  capturar: () => void;
}

export const ContextoPaleta = createContext<UsoDePaleta | null>(null);

export function usePaleta(): UsoDePaleta {
  const uso = useContext(ContextoPaleta);
  if (!uso) throw new Error("usePaleta se usa dentro de <PaletaProvider>");
  return uso;
}

/** «⌘K» en Mac y iOS, «Ctrl K» en el resto. */
export const atajoDePaleta = (): string => (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K");

/** Minúsculas y sin acentos, para comparar lo que se escribe con los nombres. */
export const normalizar = (t: string): string => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
