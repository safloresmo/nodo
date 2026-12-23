import type { BlockType } from "./index.ts";

/** Las formas que admite cada gráfica; la primera es la de siempre. Quien mira puede cambiarla y el tablero puede fijarla («forma»). */
export const FORMAS = {
  linea: ["area", "linea", "barras"],
  barras: ["columnas", "filas"],
  composicion: ["dona", "filas", "apilada", "bloques"],
  progreso: ["barra", "anillo", "medidor", "vasos"],
  comparacion: ["acumulada", "barras"],
} as const satisfies Partial<Record<BlockType, readonly string[]>>;
/** Si el eje vertical de una gráfica de línea parte de cero: barras siempre; área y línea, según «desde_cero» o, sin él, la forma (área sí, línea no). */
export const arrancaEnCero = (forma: string, desdeCero?: boolean): boolean => forma === "barras" || (desdeCero ?? forma === "area");
