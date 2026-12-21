import { DomainError, centsToPesos, isCalendarDate, pesosToCents } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const monto = z.union([z.string(), z.number()]).describe("En pesos, siempre positivo: 1450.50 o «$1,450.50».");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD.");
export const area = id.describe("El área de Impuestos.");
export const ejercicio = z.number().int().min(2000).max(2100).describe("El ejercicio fiscal (el año), por ejemplo 2026.");
export const porcentaje = z.union([z.number(), z.string()]).describe("Por ciento, de 0 a 100 con a lo más 4 decimales: 16 o 1.5.");
export const pesos = centsToPesos;

export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

/** Pesos a centavos; un monto mal escrito se rechaza, nunca se adivina. */
export function centavos(valor: unknown, que = "monto", cero = false): number {
  const c = pesosToCents(valor);
  if (c === null || c < 0 || (c === 0 && !cero)) throw new DomainError("invalido", `«${que}» va en pesos${cero ? "" : " y debe ser mayor que cero"} (por ejemplo 1450.50)`);
  return c;
}

/** Un porcentaje de 0 a 100 con a lo más 4 decimales, como número (el único modo de que la cuenta en enteros sea exacta). */
export function porciento(valor: unknown, que = "porcentaje"): number {
  const t = String(valor).trim().replace(/\s*%$/, "");
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(t) || Number(t) > 100) throw new DomainError("invalido", `«${que}» va de 0 a 100 con a lo más 4 decimales (por ejemplo 16 o 1.5)`);
  return Number(t);
}

/** Un alta por la puerta de escritura, con el lote de la operación. */
export function alta(tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data }, reason: razon, unit: "centavos", fingerprint: extra.huella, batch: extra.lote });
}

/** Un cambio por la puerta de escritura, sobre la versión que se leyó. */
export function cambia(tx: Tx, datos: Datos, clave: string, registro: string, version: number, patch: Record<string, unknown>, razon: string, lote?: string): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro, change: { kind: "update", patch, version }, reason: razon, unit: "centavos", batch: lote });
}

/** Archiva un registro (nada se borra), sobre la versión que se leyó. */
export function archiva(tx: Tx, datos: Datos, clave: string, registro: string, version: number, razon: string, lote: string): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro, change: { kind: "archive", version }, reason: razon, batch: lote });
}
