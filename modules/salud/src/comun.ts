import { DomainError, isCalendarDate } from "@nodo/core";
import { type Applied, type Tx, applyChange } from "@nodo/db";
import { z } from "zod";
import type { Datos } from "./leer.ts";

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace. Queda en el libro.");
export const huella = z.string().min(1).max(200).optional().describe("Identifica esta operación: repetir la llamada con la misma huella no la duplica.");
export const fecha = z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD").describe("AAAA-MM-DD. Sin ella, hoy.");
export const area = id.describe("El área de Salud.");
export const hora = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "la hora va como HH:MM").describe("HH:MM, hora local de quien lo registra.");
export const instante = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/, "el instante va en UTC, como 2026-12-14T13:05:00Z").describe("Instante exacto en UTC: 2026-12-14T13:05:00Z.");
/** Un campo numérico opcional de un registro: acepta null para dejarlo sin registrar. */
export const num = (minimo: number, maximo: number, que: string) => z.number().min(minimo).max(maximo).describe(que);

export const delArea = async (_: unknown, e: { area: string }): Promise<string | null> => e.area;

/** Un alta por la puerta de escritura, con su huella y el lote de la operación. Lo que no se manda no se guarda (nada de ceros). */
export function alta(tx: Tx, datos: Datos, clave: string, data: Record<string, unknown>, razon: string, extra: { huella?: string | undefined; lote?: string | undefined } = {}): Promise<Applied> {
  const limpio = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null));
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, change: { kind: "create", data: limpio }, reason: razon, fingerprint: extra.huella, batch: extra.lote });
}

/** Un cambio por la misma puerta, con la versión que se leyó. */
export function cambio(tx: Tx, datos: Datos, clave: string, registro: { id: string; version: number }, patch: Record<string, unknown>, razon: string, lote?: string): Promise<Applied> {
  return applyChange(tx, { collectionId: datos.colecciones[clave]!, recordId: registro.id, change: { kind: "update", patch, version: registro.version }, reason: razon, batch: lote });
}

/** El instante UTC de una hora de pared en una zona: «2026-12-14» y «07:30» en America/Mexico_City son las 13:30 UTC. */
export function aInstante(fechaLocal: string, horaLocal: string, zona: string): string {
  const [h, m] = horaLocal.split(":").map(Number) as [number, number];
  const base = Date.parse(`${fechaLocal}T00:00:00Z`) + (h * 60 + m) * 60_000;
  // la zona puede cambiar de desfase entre la medianoche UTC y la hora pedida: se corrige dos veces
  let t = base;
  for (let i = 0; i < 2; i++) {
    const partes = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const comoLocal = Date.parse(`${partes.year}-${partes.month}-${partes.day}T${partes.hour}:${partes.minute}:00Z`);
    t += base - comoLocal;
  }
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** La zona de quien actúa. */
export async function zonaDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return rows[0]?.timezone ?? "UTC";
}

/** Un nombre de hábito (la clave del campo o su etiqueta, sin importar mayúsculas ni acentos) como la clave de su campo. */
export function habitoDe(datos: Datos, texto: string): string {
  const limpio = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  const hay = datos.habitosDefinidos.find((h) => limpio(h.clave) === limpio(texto) || limpio(h.etiqueta) === limpio(texto));
  if (!hay) throw new DomainError("no_existe", `no hay un hábito «${texto}»; los hay: ${datos.habitosDefinidos.map((h) => h.etiqueta).join(", ") || "ninguno"}`);
  return hay.clave;
}
