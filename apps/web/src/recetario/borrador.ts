import type { IngredienteEntendido } from "@nodo/core";
import type { Receta } from "./tipos.ts";

/** Todo lo de una receta al armarla. Texto en lo que se escribe, números en lo que se cuenta. */
export interface Borrador {
  paso: 0 | 1 | 2;
  nombre: string;
  tipo: string;
  porciones: number;
  prep: number;
  coc: number;
  ings: IngredienteEntendido[];
  pasos: string[];
  dificultad: string;
  cocina: string;
  etiquetas: string;
  fuente: string;
  fuenteUrl: string;
  licencia: string;
  fotoUrl: string;
}

export const BORRADOR_VACIO: Borrador = { paso: 0, nombre: "", tipo: "comida", porciones: 4, prep: 0, coc: 0, ings: [], pasos: [], dificultad: "facil", cocina: "", etiquetas: "", fuente: "", fuenteUrl: "", licencia: "", fotoUrl: "" };

export const deReceta = (r: Receta): Borrador => ({
  ...BORRADOR_VACIO,
  nombre: r.nombre,
  tipo: r.tipo_comida,
  porciones: r.porciones_originales,
  prep: r.minutos_preparacion,
  coc: r.minutos_coccion,
  ings: r.ingredientes.map((i) => ({ cantidad: i.cantidad ?? null, unidad: i.unidad ?? null, nombre: i.nombre })),
  pasos: r.pasos,
  dificultad: r.dificultad,
  cocina: r.cocina ?? "",
  etiquetas: r.etiquetas.join(", "),
  fuente: r.fuente_nombre ?? "",
  fuenteUrl: r.fuente_url ?? "",
  licencia: r.fuente_licencia ?? "",
});

// El borrador es de esta persona y de este dispositivo: se borra al publicar y al cerrar sesión. La foto no se guarda en él.
export const CLAVE_BORRADOR = "nodo.recetario.borrador.";
const clave = (usuario: string) => CLAVE_BORRADOR + usuario;

export function leerBorrador(usuario: string): Borrador | null {
  try {
    const b = JSON.parse(localStorage.getItem(clave(usuario)) ?? "null") as Borrador | null;
    return b && typeof b === "object" && Array.isArray(b.ings) && Array.isArray(b.pasos) ? { ...BORRADOR_VACIO, ...b } : null;
  } catch {
    return null;
  }
}
export function guardarBorrador(usuario: string, b: Borrador): void {
  try {
    localStorage.setItem(clave(usuario), JSON.stringify({ ...b, fotoUrl: b.fotoUrl }));
  } catch {
    // sin almacenamiento: el borrador solo vive mientras la pantalla está abierta
  }
}
export function borrarBorrador(usuario: string): void {
  try {
    localStorage.removeItem(clave(usuario));
  } catch {
    // nada que borrar
  }
}
/** ¿Hay algo escrito que valga la pena ofrecer? */
export const conContenido = (b: Borrador): boolean => !!(b.nombre.trim() || b.ings.length || b.pasos.length);
