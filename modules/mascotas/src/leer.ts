import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { CLAVES, COLORES, ESPECIES, QUE_CUIDADOS, SEXOS } from "./esquema.ts";

// Leer lo vivo de un área de Mascotas. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export interface MascotaD {
  id: string;
  nombre: string;
  especie: string;
  raza: string | null;
  nacimiento: string | null;
  aproximada: boolean;
  sexo: string | null;
  color: string | null;
  foto: string | null;
  chip: string | null;
  nota: string | null;
  activa: boolean;
}
export interface CuidadoD {
  id: string;
  mascota: string;
  que: string;
  nombre: string | null;
  fecha: string | null;
  siguiente: string | null;
  cada_dias: number | null;
  costo: number | null;
  quien: string | null;
  nota: string | null;
}
export interface PesoD {
  id: string;
  mascota: string;
  fecha: string;
  kilos: number;
}
export interface AlimentoD {
  id: string;
  mascota: string;
  nombre: string;
  costal_kg: number;
  gramos_dia: number;
  abierto: string;
  costo: number | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  mascotas: Reg<MascotaD>[];
  cuidados: Reg<CuidadoD>[];
  pesos: Reg<PesoD>[];
  alimento: Reg<AlimentoD>[];
}

export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'mascotas' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Mascotas");
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const opcion = (v: unknown, lista: readonly string[], otra: string | null): string | null => (typeof v === "string" && lista.includes(v) ? v : otra);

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
  const datos: Datos = { area, colecciones, mascotas: [], cuidados: [], pesos: [], alimento: [] };
  for (const r of rows) {
    const d = r.data;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    switch (clave.get(r.collection_id)) {
      case "mascotas":
        datos.mascotas.push(reg({ id: r.id, nombre: String(d.nombre ?? ""), especie: opcion(d.especie, ESPECIES, "Otra")!, raza: t(d.raza), nacimiento: t(d.nacimiento), aproximada: d.aproximada === true, sexo: opcion(d.sexo, SEXOS, null), color: opcion(d.color, COLORES, null), foto: t(d.foto), chip: t(d.chip), nota: t(d.nota), activa: d.activa !== false }));
        break;
      case "cuidados":
        datos.cuidados.push(reg({ id: r.id, mascota: String(d.mascota ?? ""), que: opcion(d.que, QUE_CUIDADOS, "Otro")!, nombre: t(d.nombre), fecha: t(d.fecha), siguiente: t(d.siguiente), cada_dias: n(d.cada_dias), costo: n(d.costo), quien: t(d.quien), nota: t(d.nota) }));
        break;
      case "pesos":
        datos.pesos.push(reg({ id: r.id, mascota: String(d.mascota ?? ""), fecha: String(d.fecha ?? ""), kilos: n(d.kilos) ?? 0 }));
        break;
      case "alimento":
        datos.alimento.push(reg({ id: r.id, mascota: String(d.mascota ?? ""), nombre: String(d.nombre ?? ""), costal_kg: n(d.costal_kg) ?? 0, gramos_dia: n(d.gramos_dia) ?? 1, abierto: String(d.abierto ?? ""), costo: n(d.costo) }));
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. */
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
