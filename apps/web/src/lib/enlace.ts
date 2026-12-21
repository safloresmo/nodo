import { ErrorDeAccion, accion } from "./api.ts";

// Lo que dice la página de un producto (nucleo.leer_enlace): una propuesta para revisar, nunca algo que se guarde solo.

export interface Propuesta {
  titulo: string | null;
  imagen: string | null;
  precio?: { monto: string; moneda: string };
  sitio: string;
  descripcion?: string;
}

/** La receta que trae una página (JSON-LD): texto plano, sin foto; el formulario la muestra para revisarla. */
export interface RecetaDeEnlace {
  nombre: string;
  porciones: number | null;
  minutos_preparacion: number | null;
  minutos_coccion: number | null;
  ingredientes: { cantidad: number | null; unidad: string | null; nombre: string }[];
  pasos: string[];
  fuente_url: string | null;
  sitio: string;
}

export interface LecturaEnlace {
  propuesta: Propuesta;
  bloqueado: boolean;
  motivo?: string;
  ya_guardado?: { id: string; nombre: string | null };
  receta?: RecetaDeEnlace;
}

/** Pide la propuesta de un enlace; los errores salen con un texto para mostrar tal cual. */
export async function leerEnlace(area: string, enlace: string): Promise<LecturaEnlace> {
  return accion<LecturaEnlace>("nucleo.leer_enlace", { area, enlace: enlace.trim() });
}

export const textoDeError = (e: unknown): string => (e instanceof ErrorDeAccion ? e.message : "No se pudo leer el enlace. Inténtalo otra vez.");
