import { DomainError, centsToPesos, isCalendarDate, pesosToCents } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const monto = z.union([z.string(), z.number()]).describe("En pesos, siempre positivo: 120.50 o «$1,234.56».");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD. Sin ella, hoy.");
export const area = id.describe("El área de Casa.");
export const persona = z.string().trim().min(1).describe("Quién: su nombre en el área (sin importar mayúsculas ni acentos) o su id. «yo» eres tú.");
export const moneda = z.enum(["MXN", "USD"]);
export const pesos = centsToPesos;

export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

/** Pesos a centavos, siempre mayores que cero; un monto mal escrito se rechaza, nunca se adivina. */
export function centavos(valor: unknown, que = "monto"): number {
  const c = pesosToCents(valor);
  if (c === null || c <= 0) throw new DomainError("invalido", `«${que}» va en pesos y debe ser mayor que cero (por ejemplo 120.50)`);
  return c;
}
/** Para decidir si pide confirmación antes de validar: lo que no se entiende pesa cero. */
export const centavosOCero = (valor: unknown): number => {
  const c = pesosToCents(valor);
  return c !== null && c > 0 ? c : 0;
};

/** Un alta por la puerta de escritura, con el lote de la operación. */
export function alta(tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data }, reason: razon, unit: "centavos", fingerprint: extra.huella, batch: extra.lote });
}

/** Un cambio por la puerta de escritura, sobre la versión que se leyó. */
export function cambia(tx: Tx, datos: Datos, clave: string, registro: string, version: number, patch: Record<string, unknown>, razon: string, lote?: string): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro, change: { kind: "update", patch, version }, reason: razon, unit: "centavos", batch: lote });
}

/**
 * Toma el candado de un registro y lo devuelve como está ahora: dos personas que tocan lo mismo a la vez se turnan, y la segunda
 * ve lo que dejó la primera. Hay que volver a leer el área después, para decidir con lo último.
 */
export async function bloquear(tx: Tx, registro: string): Promise<void> {
  await tx.query("select id from records where id = $1 for update", [registro]);
}

/** ¿Puede quien actúa definir en el área? (la persona o, con llave, el menor de los dos niveles) */
export async function puedeDefinir(tx: Tx, areaId: string): Promise<boolean> {
  return (await tx.query("select app.can($1, 'define') as ok", [areaId])).rows[0].ok as boolean;
}
