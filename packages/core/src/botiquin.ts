import { sumaDias } from "./medicinas.ts";

// El botiquín: lo que la persona anotó que tiene en casa. Solo cuenta lo anotado (y cuándo caduca): no dice para qué sirve nada.

export const TIPOS_DE_BOTIQUIN = ["Medicamento", "Curación", "Instrumento", "Otro"] as const;
export const FORMAS_DE_BOTIQUIN = ["Redonda", "Ovalada", "Cápsula", "Perla", "Jarabe", "Venda", "Gasa", "Curita", "Pomada", "Frasco", "Termómetro", "Otra"] as const;
export const UNIDADES_DE_BOTIQUIN = ["piezas", "ml", "cajas"] as const;
export const LUGARES_DEL_BOTIQUIN = ["Baño", "Cocina", "Recámara", "Mochila", "Otro"] as const;
/** Días antes de caducar en que algo se señala. */
export const DIAS_POR_CADUCAR = 60;
export const CADUCIDAD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** La caducidad AAAA-MM vence al fin de ese mes: devuelve ese último día como AAAA-MM-DD. */
export function finDeMes(caducidad: string): string {
  const [a, m] = caducidad.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

export type EstadoDeCaducidad = "caducado" | "pronto" | "bien" | "sin_fecha";
/** «caducado» desde el día siguiente al fin de su mes; «pronto» dentro de los 60 días que siguen. */
export function estadoDeCaducidad(caducidad: string | null | undefined, hoy: string): EstadoDeCaducidad {
  if (!caducidad) return "sin_fecha";
  const fin = finDeMes(caducidad);
  return fin < hoy ? "caducado" : fin <= sumaDias(hoy, DIAS_POR_CADUCAR) ? "pronto" : "bien";
}
