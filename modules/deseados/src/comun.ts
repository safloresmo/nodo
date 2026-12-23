import { DomainError, centsToPesos, isCalendarDate, pesosToCents } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const monto = z.union([z.string(), z.number()]).describe("En pesos (o la moneda del deseo), siempre positivo: 1450.50 o «$1,450.50».");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD. Sin ella, hoy.");
export const area = id.describe("El área de «Por comprar».");
export const texto = z.string().trim().min(1).max(200);
export const moneda = z.enum(["MXN", "USD"]);
export const pesos = centsToPesos;

export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

/** Pesos a centavos, siempre mayores que cero; un monto mal escrito se rechaza, nunca se adivina. */
export function centavos(valor: unknown, que = "monto", cero = false): number {
  const c = pesosToCents(valor);
  if (c === null || c < 0 || (c === 0 && !cero)) throw new DomainError("invalido", `«${que}» va en pesos${cero ? "" : " y debe ser mayor que cero"} (por ejemplo 1450.50)`);
  return c;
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

/** Toma el candado de un registro: quien llega después ve lo que dejó el primero. Hay que volver a leer el área después. */
export async function bloquear(tx: Tx, registro: string): Promise<void> {
  await tx.query("select id from records where id = $1 for update", [registro]);
}
