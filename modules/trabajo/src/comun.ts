import { DomainError, centsToPesos, isCalendarDate, pesosToCents } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const monto = z.union([z.string(), z.number()]).describe("En pesos, siempre positivo: 120.50 o «$1,234.56».");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD.");
export const area = id.describe("El área de Trabajo.");
export const hora = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "la hora va como HH:MM").describe("HH:MM, hora local de quien lo registra.");
export const instante = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/, "el instante va en UTC, como 2026-12-14T13:30:00Z").describe("Instante exacto en UTC: 2026-12-14T13:30:00Z.");
/** Una hora de pared local (HH:MM) o un instante UTC exacto. */
export const horaOInstante = z.union([hora, instante]).describe("HH:MM local (con «fecha») o un instante UTC como 2026-12-14T13:30:00Z.");
export const empleoRef = z.string().trim().min(1).optional().describe("El empleo (su nombre o su id). Sin él, el único que hay.");
export const dia = z.enum(["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]);
export const texto = z.string().trim().min(1).max(200);

export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

/** Pesos a centavos, siempre mayores que cero (o cero si se permite); un monto mal escrito se rechaza, nunca se adivina. */
export function centavos(valor: unknown, que = "monto", cero = false): number {
  const c = pesosToCents(valor);
  if (c === null || c < 0 || (c === 0 && !cero)) throw new DomainError("invalido", `«${que}» va en pesos y debe ser ${cero ? "cero o más" : "mayor que cero"} (por ejemplo 120.50)`);
  return c;
}
/** Para decidir si pide confirmación antes de validar: lo que no se entiende pesa cero. */
export const centavosOCero = (valor: unknown): number => {
  const c = pesosToCents(valor);
  return c !== null && c > 0 ? c : 0;
};
export const pesos = centsToPesos;

/** Un alta por la puerta de escritura, con el lote de la operación. */
export function alta(tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data }, reason: razon, unit: "centavos", fingerprint: extra.huella, batch: extra.lote });
}

/** Un cambio por la puerta de escritura, sobre la versión que se leyó. */
export function cambia(tx: Tx, datos: Datos, clave: string, registro: { id: string; version: number }, patch: Record<string, unknown>, razon: string, lote?: string): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro.id, change: { kind: "update", patch, version: registro.version }, reason: razon, unit: "centavos", batch: lote });
}

/** Toma el candado de un registro: dos toques a la vez se turnan y el segundo ve lo que dejó el primero. */
export async function bloquear(tx: Tx, registro: string): Promise<void> {
  await tx.query("select id from records where id = $1 for update", [registro]);
}

/** Dos fichadas del mismo empleo a la vez se turnan. */
export async function bloquearEmpleo(tx: Tx, empleo: string): Promise<void> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`trabajo:ficha:${empleo}`]);
}


/** Un instante sin la fracción de segundo: 2026-12-14T13:30:00Z. */
export const sinHora = (i: string): string => i.replace(/\.\d{3}Z$/, "Z");
