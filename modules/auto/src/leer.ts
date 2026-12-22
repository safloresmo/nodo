import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Auto, Carga, Gasto, Motor, Servicio, Tramite } from "./calculos.ts";
import { CLAVES, ENERGIAS, ESTADOS_DE_TRAMITE, MOTORES } from "./esquema.ts";

// Leer lo vivo de un área de Auto. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export type AutoD = Auto & { marca: string | null; modelo: string | null; variante: string | null; anio: number | null; tipo: string | null; color: string | null; foto: string | null; desde: string | null; nota: string | null };
export interface Placa {
  auto: string;
  numero: string;
  franja: string | null;
  fondo: string | null;
  color_franja: string | null;
  posicion: string | null;
}
export type CargaD = Carga & { lugar: string | null; minutos: number | null; nota: string | null };
export type GastoD = Gasto & { nota: string | null; servicio: string | null; tramite: string | null };
export type ServicioD = Servicio & { nota: string | null };
export type TramiteD = Tramite & { nota: string | null; moneda: string };

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  autos: Reg<AutoD>[];
  placas: Reg<Placa>[];
  cargas: Reg<CargaD>[];
  gastos: Reg<GastoD>[];
  servicios: Reg<ServicioD>[];
  tramites: Reg<TramiteD>[];
}

export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'auto' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Auto");
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const opcion = <T extends string>(v: unknown, lista: readonly T[], otra: T): T => (lista.includes(v as T) ? (v as T) : otra);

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
  const datos: Datos = { area, colecciones, autos: [], placas: [], cargas: [], gastos: [], servicios: [], tramites: [] };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    const moneda = String(d.moneda ?? "MXN");
    switch (clave.get(r.collection_id)) {
      case "autos":
        datos.autos.push(reg({ id: r.id, nombre: String(d.nombre ?? ""), marca: t(d.marca), modelo: t(d.modelo), variante: t(d.variante), anio: n(d.anio), tipo: t(d.tipo), motor: opcion<Motor>(d.motor, MOTORES, "Gasolina"), color: t(d.color), foto: t(d.foto), tanque_l: n(d.tanque_l), bateria_kwh: n(d.bateria_kwh), consumo_ref: n(d.consumo_ref), tarifa_luz: n(d.tarifa_luz), desde: t(d.desde), moneda, nota: t(d.nota) }));
        break;
      case "placas":
        datos.placas.push(reg({ auto: String(d.auto ?? ""), numero: String(d.numero ?? ""), franja: t(d.franja), fondo: t(d.fondo), color_franja: t(d.color_franja), posicion: t(d.posicion) }));
        break;
      case "cargas":
        datos.cargas.push(reg({ id: r.id, auto: String(d.auto ?? ""), fecha: String(d.fecha ?? ""), energia: opcion(d.energia, ENERGIAS, "Gasolina"), cantidad: n(d.cantidad), costo: n(d.costo), km: n(d.km), lleno: d.lleno === true, bateria_ini: n(d.bateria_ini), bateria_fin: n(d.bateria_fin), falto: d.falto === true, km_bateria: n(d.km_bateria), moneda, lugar: t(d.lugar), minutos: n(d.minutos), nota: t(d.nota) }));
        break;
      case "gastos":
        datos.gastos.push(reg({ id: r.id, auto: String(d.auto ?? ""), fecha: String(d.fecha ?? ""), que: String(d.que ?? "Otro"), costo: n(d.costo) ?? 0, km: n(d.km), moneda, nota: t(d.nota), servicio: t(d.servicio), tramite: t(d.tramite) }));
        break;
      case "servicios":
        datos.servicios.push(reg({ id: r.id, auto: String(d.auto ?? ""), que: String(d.que ?? ""), cada_km: n(d.cada_km), cada_meses: n(d.cada_meses), ultimo_fecha: t(d.ultimo_fecha), ultimo_km: n(d.ultimo_km), activo: d.activo !== false, nota: t(d.nota) }));
        break;
      case "tramites":
        datos.tramites.push(reg({ id: r.id, auto: String(d.auto ?? ""), tipo: String(d.tipo ?? "Otro"), nombre: t(d.nombre), vence: t(d.vence), costo: n(d.costo), quien: t(d.quien), estado: opcion(d.estado, ESTADOS_DE_TRAMITE, "Pendiente"), cumplido_el: t(d.cumplido_el), moneda, nota: t(d.nota) }));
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
