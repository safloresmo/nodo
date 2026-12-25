import type { FieldDef, FieldType } from "@nodo/core";

export interface Coleccion {
  coleccion: string;
  area: string;
  clave: string;
  nombre: string;
  version: number;
  campos: Record<string, FieldDef>;
  /** El módulo dueño de la colección; null si es libre. */
  modulo?: string | null;
}

export const TIPOS: [FieldType, string][] = [
  ["texto", "Texto"],
  ["numero", "Número"],
  ["entero", "Número entero"],
  ["dinero", "Dinero"],
  ["fecha", "Fecha"],
  ["booleano", "Sí o no"],
  ["lista", "Lista de etiquetas"],
  ["enlace", "Enlace"],
  ["imagen", "Foto (dirección de una imagen)"],
];
export const nombreDeTipo = (t: FieldType) => TIPOS.find(([v]) => v === t)?.[1] ?? t;
export const NUMERICOS: FieldType[] = ["numero", "entero", "dinero"];

export const etiquetaDe = (clave: string, def: FieldDef) => def.etiqueta?.trim() || clave;
export const visibles = (campos: Record<string, FieldDef>) => Object.entries(campos).filter(([, d]) => !d.oculto);

/** Clave estable a partir de un texto: minúsculas, sin acentos, espacios a guion bajo; no repite las usadas. */
export function claveDe(texto: string, usadas: Set<string>): string {
  let base = texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  if (!base) return "";
  if (!/^[a-z]/.test(base)) base = `c_${base}`;
  let clave = base;
  for (let n = 2; usadas.has(clave); n++) clave = `${base}_${n}`;
  return clave;
}
