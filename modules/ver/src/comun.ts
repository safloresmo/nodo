import { isCalendarDate } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD. Sin ella, hoy.");
export const area = id.describe("El área de Ver y jugar.");
export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

export const alta = (tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> =>
  applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data }, reason: razon, unit: "centavos", fingerprint: extra.huella, batch: extra.lote });

export const cambia = (tx: Tx, datos: Datos, clave: string, registro: string, version: number, patch: Record<string, unknown>, razon: string, lote?: string): Promise<Applied> =>
  applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro, change: { kind: "update", patch, version }, reason: razon, unit: "centavos", batch: lote });

export const archiva = (tx: Tx, datos: Datos, clave: string, registro: string, version: number, razon: string, lote: string): Promise<Applied> =>
  applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro, change: { kind: "archive", version }, reason: razon, batch: lote });
