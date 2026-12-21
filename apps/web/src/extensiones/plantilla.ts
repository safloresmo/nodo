import { useSyncExternalStore } from "react";
import { ErrorDeAccion } from "../lib/api.ts";

/** El mismo tope que pone el servidor a una definición: un archivo más grande ni se lee. */
export const TOPE_ARCHIVO = 262_144;
export const FORMATO = "nodo-plantilla";

export interface PlantillaDeArchivo {
  id: string;
  nombre: string;
  definicion: Record<string, unknown>;
  registros: number;
  avisos: string[];
}
export interface Problema {
  donde: string;
  mensaje: string;
  arreglo: string;
}

const esObjeto = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const PARTES = ["colecciones", "tableros", "notas", "ejemplos", "registros"];

const cuentaRegistros = (def: Record<string, unknown>): number =>
  ["ejemplos", "registros"].reduce((n, k) => n + (esObjeto(def[k]) ? Object.values(def[k]).reduce<number>((m, v) => m + (Array.isArray(v) ? v.length : 0), 0) : 0), 0);

/**
 * Lee un archivo de plantilla como dato no confiable: tope de tamaño, JSON y forma. Nada se ejecuta ni se pinta como HTML;
 * lo que no cuadra con las reglas de una definición lo dice el ensayo del servidor.
 */
export async function leerPlantilla(archivo: File): Promise<PlantillaDeArchivo> {
  if (archivo.size > TOPE_ARCHIVO) throw new Error(`El archivo pesa ${Math.ceil(archivo.size / 1024)} KB y el tope es ${TOPE_ARCHIVO / 1024} KB.`);
  let crudo: unknown;
  try {
    crudo = JSON.parse(await archivo.text());
  } catch {
    throw new Error("El archivo no es una plantilla de Nodo: no es JSON válido.");
  }
  if (!esObjeto(crudo)) throw new Error("El archivo no es una plantilla de Nodo: debe contener un objeto.");
  const envuelta = esObjeto(crudo.definicion);
  const definicion = envuelta ? (crudo.definicion as Record<string, unknown>) : crudo;
  if (!PARTES.some((k) => k in definicion)) throw new Error("El archivo no trae colecciones ni tableros que armar.");
  const nombre = envuelta && typeof crudo.nombre === "string" ? crudo.nombre.trim().slice(0, 80) : "";
  const avisos = envuelta && Array.isArray(crudo.avisos) ? crudo.avisos.filter((a): a is string => typeof a === "string").slice(0, 20) : [];
  return { id: crypto.randomUUID(), nombre: nombre || archivo.name.replace(/\.json$/i, "").slice(0, 80) || "Plantilla", definicion, registros: cuentaRegistros(definicion), avisos };
}

/** Descarga la definición que dio «exportar_area» como archivo, sin ids ni nada de la cuenta. */
export function descargarPlantilla(nombre: string, definicion: Record<string, unknown>, avisos: string[]): string {
  const archivo = `${nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "area"}.nodo.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ formato: FORMATO, version: 1, nombre, avisos, definicion }, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = archivo;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return archivo;
}

/** Todos los problemas que el servidor juntó en un `invalido` (hasta 50), o el mensaje solo si no vinieron. */
export function problemasDe(e: unknown): { problemas: Problema[]; total: number } | null {
  if (!(e instanceof ErrorDeAccion) || e.codigo !== "invalido") return null;
  const d = e.detalle as { errores?: unknown; total?: unknown } | undefined;
  const lista = Array.isArray(d?.errores) ? d.errores.filter((p): p is Record<string, unknown> => esObjeto(p)) : [];
  const problemas = lista.map((p) => ({ donde: String(p.donde ?? ""), mensaje: String(p.mensaje ?? ""), arreglo: String(p.arreglo ?? "") }));
  return { problemas: problemas.length ? problemas : [{ donde: "", mensaje: e.message, arreglo: "" }], total: typeof d?.total === "number" ? d.total : problemas.length || 1 };
}

// Las plantillas instaladas desde archivo viven solo en esta pestaña: el servidor aún no tiene biblioteca guardada.
let instaladas: PlantillaDeArchivo[] = [];
const oyentes = new Set<() => void>();
export function recordarPlantilla(p: PlantillaDeArchivo): void {
  instaladas = [p, ...instaladas.filter((x) => x.id !== p.id)].slice(0, 20);
  for (const o of oyentes) o();
}
export const useInstaladas = (): PlantillaDeArchivo[] =>
  useSyncExternalStore(
    (o) => (oyentes.add(o), () => oyentes.delete(o)),
    () => instaladas,
  );
