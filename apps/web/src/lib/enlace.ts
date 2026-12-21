import { ErrorDeAccion, accion } from "./api.ts";

// Lo que dice la página de un producto (nucleo.leer_enlace): una propuesta para revisar, nunca algo que se guarde solo.

export interface Propuesta {
  titulo: string | null;
  imagen: string | null;
  precio?: { monto: string; moneda: string };
  sitio: string;
  descripcion?: string;
}

export interface LecturaEnlace {
  propuesta: Propuesta;
  bloqueado: boolean;
  motivo?: string;
  ya_guardado?: { id: string; nombre: string | null };
}

/** Pide la propuesta de un enlace; los errores salen con un texto para mostrar tal cual. */
export async function leerEnlace(area: string, enlace: string): Promise<LecturaEnlace> {
  return accion<LecturaEnlace>("nucleo.leer_enlace", { area, enlace: enlace.trim() });
}

export const textoDeError = (e: unknown): string => (e instanceof ErrorDeAccion ? e.message : "No se pudo leer el enlace. Inténtalo otra vez.");
