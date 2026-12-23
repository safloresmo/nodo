import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Cosa, Gasto, Parada, Viaje, Vigencia } from "./calculos.ts";
import { CLAVES, ESTADOS } from "./esquema.ts";

// Leer lo vivo de un área de Viajes. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  viajes: Reg<Viaje>[];
  itinerario: Reg<Parada>[];
  equipaje: Reg<Cosa>[];
  gastos: Reg<Gasto>[];
}

export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'viajes' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Viajes");
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface Fila {
  id: string;
  collection_id: string;
  version: number;
  data: Record<string, unknown>;
}

/** Arma los datos de un área con sus filas ya leídas (separado de la lectura para poder probarlo sin base). */
export function desdeFilas(area: string, colecciones: Record<string, string>, rows: Fila[]): Datos {
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones, viajes: [], itinerario: [], equipaje: [], gastos: [] };
  for (const r of rows) {
    const d = r.data;
    const moneda = String(d.moneda ?? "MXN");
    const base = { id: r.id, version: r.version };
    switch (clave.get(r.collection_id)) {
      case "viajes":
        datos.viajes.push({ ...base, d: { id: r.id, destino: String(d.destino ?? ""), pais: t(d.pais), salida: t(d.salida), regreso: t(d.regreso), estado: (ESTADOS as readonly string[]).includes(d.estado as string) ? (d.estado as string) : "Planeando", tipo_destino: t(d.tipo_destino), moneda, presupuesto: n(d.presupuesto), nota: t(d.nota) } });
        break;
      case "itinerario":
        datos.itinerario.push({ ...base, d: { id: r.id, viaje: String(d.viaje ?? ""), dia: String(d.dia ?? ""), hora: t(d.hora), que: String(d.que ?? ""), lugar: t(d.lugar), tipo: String(d.tipo ?? "otro"), clave: t(d.clave), costo: n(d.costo), enlace: t(d.enlace), moneda } });
        break;
      case "equipaje":
        datos.equipaje.push({ ...base, d: { id: r.id, viaje: String(d.viaje ?? ""), cosa: String(d.cosa ?? ""), categoria: String(d.categoria ?? "Otro"), cantidad: n(d.cantidad) ?? 1, empacado: d.empacado === true } });
        break;
      case "gastos":
        datos.gastos.push({ ...base, d: { id: r.id, viaje: String(d.viaje ?? ""), concepto: String(d.concepto ?? ""), categoria: String(d.categoria ?? "Otro"), monto: n(d.monto) ?? 0, moneda, fecha: String(d.fecha ?? "") } });
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  return desdeFilas(area, colecciones, rows as Fila[]);
}

/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(new Date());
}

/**
 * El pasaporte y la visa vivos de quien actúa, para el cruce con Documentos. Solo los suyos (la seguridad por filas los guarda y aquí se
 * repite el filtro), solo el tipo, el nombre y la fecha: nunca los dígitos.
 */
export async function documentosDeViaje(tx: Tx): Promise<Vigencia[]> {
  const { rows } = await tx.query("select kind, name, to_char(expires_on, 'YYYY-MM-DD') as vence from documents where user_id = app.user_id() and not archived and kind in ('pasaporte', 'visa') order by expires_on");
  return rows.map((r) => ({ tipo: r.kind as "pasaporte" | "visa", nombre: r.name as string, vence: r.vence as string }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Un registro por su id o por su nombre (sin importar mayúsculas ni acentos); dos con el mismo nombre no se adivinan. */
export function registroDe<T>(lista: Reg<T>[], texto: string, nombre: (d: T) => string, que: string): Reg<T> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = lista.filter((r) => normalizeConcept(nombre(r.d)) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} ${que} que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay ${que} «${texto}» en esta área; los que hay: ${lista.slice(0, 20).map((r) => nombre(r.d)).join(", ") || "ninguno"}`);
}
