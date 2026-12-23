import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { CLAVES, type ClaseDeParametro, type Metodo } from "./esquema.ts";

// Leer lo vivo de un área de Impuestos. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}
export interface Regimen { nombre: string; nota: string | null }
export interface Perfil { desde_ejercicio: number; regimenes: string[]; rfc: string | null; presenta_anual: "sí" | "no" | null; area_finanzas: string | null; area_trabajo: string | null; nota: string | null }
export interface TipoDeDeduccion { nombre: string; entra_al_tope: boolean | null; desde_finanzas: "aportaciones_retiro" | null; nota: string | null }
export interface Parametro { ejercicio: number; clase: ClaseDeParametro; regimen: string | null; tipo: string | null; metodo: Metodo | null; porcentaje: number | null; monto: number | null; umas: number | null; sobre: "total" | "acumulable" | "acumulable_anterior" | null; regla: string | null; fecha: string | null; fundamento: string | null; fuente: string | null; comprobado_el: string | null; nota: string | null }
export interface Tramo { parametro: string; orden: number; limite_inferior: number; cuota_fija: number; porcentaje: number }
export interface Fuente { tipo: "nomina" | "procedencia" | "categoria"; valor: string | null; regimen: string; nota: string | null }
export interface Deduccion { concepto: string; monto: number; fecha: string; tipo: string | null; ejercicio: number; comprobante: string | null; entra_al_tope: boolean | null; regimen: string | null; nota: string | null }
export interface Pago { tipo: "pago_provisional" | "retencion" | "otro"; ejercicio: number; fecha: string; monto: number; regimen: string | null; concepto: string | null; nota: string | null }

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  regimenes: Reg<Regimen>[];
  perfiles: Reg<Perfil>[];
  tipos: Reg<TipoDeDeduccion>[];
  parametros: Reg<Parametro>[];
  tramos: Reg<Tramo>[];
  fuentes: Reg<Fuente>[];
  deducciones: Reg<Deduccion>[];
  pagos: Reg<Pago>[];
  /** Cuántos documentos hay de cada clase (constancias, recibos, declaraciones): solo para decir si hay o no. */
  documentos: Record<string, number>;
}

/** Las colecciones del módulo en un área, por clave. Sin ellas, el área no es de Impuestos (o falta convertirla). */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'impuestos' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Impuestos: si es un área de Impuestos genérica, quien la administra puede activarlo con «convertir_impuestos»", { convertir: true });
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const b = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export interface Fila {
  id: string;
  collection_id: string;
  version: number;
  data: Record<string, unknown>;
}

/** Arma los datos de un área con sus filas ya leídas (separado de la lectura para poder probarlo sin base). */
export function desdeFilas(area: string, colecciones: Record<string, string>, rows: Fila[]): Datos {
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones, regimenes: [], perfiles: [], tipos: [], parametros: [], tramos: [], fuentes: [], deducciones: [], pagos: [], documentos: { constancias: 0, recibos: 0, declaraciones: 0 } };
  for (const r of rows) {
    const d = r.data;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    switch (clave.get(r.collection_id)) {
      case "regimenes":
        datos.regimenes.push(reg({ nombre: String(d.nombre ?? ""), nota: t(d.nota) }));
        break;
      case "perfil_fiscal":
        datos.perfiles.push(reg({ desde_ejercicio: n(d.desde_ejercicio) ?? 0, regimenes: Array.isArray(d.regimenes) ? d.regimenes.map(String) : [], rfc: t(d.rfc), presenta_anual: d.presenta_anual === "sí" || d.presenta_anual === "no" ? d.presenta_anual : null, area_finanzas: t(d.area_finanzas), area_trabajo: t(d.area_trabajo), nota: t(d.nota) }));
        break;
      case "tipos_de_deduccion":
        datos.tipos.push(reg({ nombre: String(d.nombre ?? ""), entra_al_tope: b(d.entra_al_tope), desde_finanzas: d.desde_finanzas === "aportaciones_retiro" ? "aportaciones_retiro" : null, nota: t(d.nota) }));
        break;
      case "parametros":
        datos.parametros.push(reg({ ejercicio: n(d.ejercicio) ?? 0, clase: d.clase as ClaseDeParametro, regimen: t(d.regimen), tipo: t(d.tipo), metodo: (t(d.metodo) as Metodo | null), porcentaje: n(d.porcentaje), monto: n(d.monto), umas: n(d.umas), sobre: d.sobre === "total" || d.sobre === "acumulable" || d.sobre === "acumulable_anterior" ? d.sobre : null, regla: t(d.regla), fecha: t(d.fecha), fundamento: t(d.fundamento), fuente: t(d.fuente), comprobado_el: t(d.comprobado_el), nota: t(d.nota) }));
        break;
      case "tramos":
        datos.tramos.push(reg({ parametro: String(d.parametro ?? ""), orden: n(d.orden) ?? 0, limite_inferior: n(d.limite_inferior) ?? 0, cuota_fija: n(d.cuota_fija) ?? 0, porcentaje: n(d.porcentaje) ?? 0 }));
        break;
      case "fuentes":
        datos.fuentes.push(reg({ tipo: d.tipo as Fuente["tipo"], valor: t(d.valor), regimen: String(d.regimen ?? ""), nota: t(d.nota) }));
        break;
      case "deducciones":
        datos.deducciones.push(reg({ concepto: String(d.concepto ?? ""), monto: n(d.monto) ?? 0, fecha: String(d.fecha ?? ""), tipo: t(d.tipo), ejercicio: n(d.ejercicio) ?? Number(String(d.fecha ?? "").slice(0, 4)), comprobante: t(d.comprobante), entra_al_tope: b(d.entra_al_tope), regimen: t(d.regimen), nota: t(d.nota) }));
        break;
      case "pagos":
        datos.pagos.push(reg({ tipo: d.tipo as Pago["tipo"], ejercicio: n(d.ejercicio) ?? 0, fecha: String(d.fecha ?? ""), monto: n(d.monto) ?? 0, regimen: t(d.regimen), concepto: t(d.concepto), nota: t(d.nota) }));
        break;
    }
  }
  return datos;
}

const DOCUMENTOS = ["constancias", "recibos", "declaraciones"];
const DE_CALCULO = ["regimenes", "perfil_fiscal", "tipos_de_deduccion", "parametros", "tramos", "fuentes", "deducciones", "pagos"];

/** Todo lo vivo del área que entra al cálculo (los documentos se leen con sus bloques). */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, DE_CALCULO.map((k) => colecciones[k])]);
  const datos = desdeFilas(area, colecciones, rows as Fila[]);
  const { rows: cuentas } = await tx.query("select collection_id, count(*)::int as n from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) group by collection_id", [area, DOCUMENTOS.map((k) => colecciones[k])]);
  for (const k of DOCUMENTOS) datos.documentos[k] = cuentas.find((c) => c.collection_id === colecciones[k])?.n ?? 0;
  return datos;
}

/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(new Date());
}

/** El régimen por su nombre (sin importar mayúsculas ni acentos). */
export const regimenPorNombre = (datos: Pick<Datos, "regimenes">, nombre: string): Reg<Regimen> | undefined => {
  const buscado = normalizeConcept(nombre);
  return datos.regimenes.find((r) => normalizeConcept(r.d.nombre) === buscado);
};
export const tipoPorNombre = (datos: Pick<Datos, "tipos">, nombre: string): Reg<TipoDeDeduccion> | undefined => {
  const buscado = normalizeConcept(nombre);
  return datos.tipos.find((r) => normalizeConcept(r.d.nombre) === buscado);
};
