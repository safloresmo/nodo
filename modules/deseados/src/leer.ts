import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Deseado, Estado, PrecioVisto, Presupuesto } from "./calculos.ts";
import { CLAVES, ESTADOS } from "./esquema.ts";

// Leer lo vivo de un área de «Por comprar». Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  deseados: Reg<Deseado & { nota: string | null }>[];
  precios: Reg<PrecioVisto & { nota: string | null }>[];
  presupuestos: Reg<Presupuesto>[];
}

/** Las colecciones del módulo en un área, por clave. Sin ellas, el área no es de «Por comprar» (o falta convertirla). */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'deseados' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo «Por comprar»: si es un área de «Por comprar» de la plantilla, quien la administra puede activarlo con «convertir_deseados»", { convertir: true });
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Un monto de verdad: mayor que cero. Un cero que llegó de otra parte cuenta como «sin precio» (la base ya no lo admite). */
const monto = (v: unknown): number | null => (n(v) !== null && n(v)! > 0 ? n(v) : null);

/** El estado de un deseo: el que dice, o, si no lo dice, «Comprado» si tiene la casilla y «Deseado» si no. */
export const estadoDe = (d: Record<string, unknown>): Estado => ((ESTADOS as readonly string[]).includes(d.estado as string) ? (d.estado as Estado) : d.comprado === true ? "Comprado" : "Deseado");

export interface Fila {
  id: string;
  collection_id: string;
  version: number;
  data: Record<string, unknown>;
  created_at: Date;
}

/** Arma los datos de un área con sus filas ya leídas (separado de la lectura para poder probarlo sin base). */
export function desdeFilas(area: string, colecciones: Record<string, string>, rows: Fila[]): Datos {
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones, deseados: [], precios: [], presupuestos: [] };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    switch (clave.get(r.collection_id)) {
      case "deseados":
        datos.deseados.push(reg({ id: r.id, cosa: String(d.cosa ?? ""), precio: monto(d.precio), normal: monto(d.normal), moneda: String(d.moneda ?? "MXN"), tienda: t(d.tienda), prioridad: t(d.prioridad), revisado: t(d.revisado), enlace: t(d.enlace), foto: t(d.foto), estado: estadoDe(d), para: t(d.para), cuando: t(d.cuando), ahorrado: n(d.ahorrado), objetivo: monto(d.objetivo), precio_pagado: monto(d.precio_pagado), comprado_el: t(d.comprado_el), nota: t(d.nota) }));
        break;
      case "precios":
        datos.precios.push(reg({ id: r.id, deseado: String(d.deseado ?? ""), fecha: String(d.fecha ?? ""), precio: n(d.precio) ?? 0, moneda: String(d.moneda ?? "MXN"), tienda: t(d.tienda), nota: t(d.nota) }));
        break;
      case "presupuestos":
        datos.presupuestos.push(reg({ id: r.id, desde: String(d.desde ?? ""), monto: n(d.monto) ?? 0, moneda: String(d.moneda ?? "MXN") }));
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. Una lista de deseos tiene unos cientos de registros: sumar en cada lectura no cuesta. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data, created_at from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  return desdeFilas(area, colecciones, rows as Fila[]);
}

/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(new Date());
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

export const nombreDeDeseado = (datos: Pick<Datos, "deseados">, id: string | null): string => datos.deseados.find((d) => d.id === id)?.d.cosa ?? "Algo que ya no está";
