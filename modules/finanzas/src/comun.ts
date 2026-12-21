import { DomainError, centsToPesos, isCalendarDate, pesosToCents } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Cuenta, Datos, Movimiento, Reg } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const monto = z.union([z.string(), z.number()]).describe("En pesos, siempre positivo: 120.50 o «$1,234.56».");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD. Sin ella, hoy.");
export const area = id.describe("El área de Finanzas.");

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
export const pesos = centsToPesos;

/** Un alta por la puerta de escritura, con el lote de la operación. */
export function alta(tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data }, reason: razon, unit: "centavos", fingerprint: extra.huella, batch: extra.lote });
}

/** El saldo de una cuenta leído de la base ahora mismo, con lo que esta transacción ya escribió. */
export async function saldoAhora(tx: Tx, datos: Datos, cuenta: string): Promise<number> {
  const { rows } = await tx.query("select coalesce(sum((data->>'importe')::bigint), 0) as s from records where collection_id = $1 and not archived and data->>'cuenta' = $2", [datos.colecciones.movimientos, cuenta]);
  return Number(rows[0].s);
}

/** Un renglón de movimiento listo para escribir: lo que no se manda queda en null. */
export function movimiento(c: Reg<Cuenta>, o: { fecha: string; importe: number; concepto: string; clase: Movimiento["clase"]; categoria?: string | null | undefined; operacion?: string | undefined; meses?: number | undefined; tipo_cambio?: number | null | undefined; origen?: string; nota?: string | undefined; etiqueta?: string | undefined }) {
  return { fecha: o.fecha, cuenta: c.id, importe: o.importe, moneda: c.d.moneda, concepto: o.concepto, clase: o.clase, categoria: o.categoria ?? null, operacion: o.operacion ?? null, meses: o.meses ?? null, tipo_cambio: o.tipo_cambio ?? null, etiqueta: o.etiqueta ?? null, origen: o.origen ?? "manual", nota: o.nota ?? null };
}
