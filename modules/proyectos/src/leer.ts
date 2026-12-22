import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Anotacion, Hito, Proyecto, Tarea } from "./calculos.ts";
import { CLAVES } from "./esquema.ts";

// Leer lo vivo de un área de Proyectos. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}
export interface Idea {
  idea: string;
  detalle: string | null;
  interes: string | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  proyectos: Reg<Proyecto>[];
  tareas: Reg<Tarea>[];
  hitos: Reg<Hito>[];
  bitacora: Reg<Anotacion & { entrada: string }>[];
  ideas: Reg<Idea>[];
}

/** Las colecciones del módulo en un área, por clave. Sin ellas, el área no es de Proyectos (o falta convertirla). */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'proyectos' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Proyectos: si es un área de Proyectos de la plantilla, quien la administra puede activarlo con «convertir_proyectos»", { convertir: true });
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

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
  const datos: Datos = { area, colecciones, proyectos: [], tareas: [], hitos: [], bitacora: [], ideas: [] };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    const creado = (r.created_at as Date).toISOString().slice(0, 10);
    switch (clave.get(r.collection_id)) {
      case "proyectos":
        datos.proyectos.push(reg({ id: r.id, nombre: String(d.nombre ?? ""), etapa: String(d.etapa ?? "Idea"), avance: n(d.avance), inicio: t(d.inicio), objetivo: t(d.objetivo), etapa_desde: t(d.etapa_desde), siguiente: t(d.siguiente), descripcion: t(d.descripcion), enlace: t(d.enlace), portada: t(d.portada), favorito: d.favorito === true, creado }));
        break;
      case "tareas":
        datos.tareas.push(reg({ id: r.id, tarea: String(d.tarea ?? ""), proyecto: t(d.proyecto), hecha: d.hecha === true, hecha_el: t(d.hecha_el), vence: t(d.vence), prioridad: t(d.prioridad), estado: t(d.estado), depende_de: t(d.depende_de), horas: n(d.horas), repite: t(d.repite), repite_dia: n(d.repite_dia) }));
        break;
      case "hitos":
        datos.hitos.push(reg({ id: r.id, hito: String(d.hito ?? ""), proyecto: t(d.proyecto), fecha: String(d.fecha ?? ""), cumplido: d.cumplido === true, cumplido_el: t(d.cumplido_el) }));
        break;
      case "bitacora":
        datos.bitacora.push(reg({ id: r.id, fecha: String(d.fecha ?? ""), proyecto: t(d.proyecto), horas: n(d.horas), entrada: String(d.entrada ?? "") }));
        break;
      case "ideas":
        datos.ideas.push(reg({ idea: String(d.idea ?? ""), detalle: t(d.detalle), interes: t(d.interes) }));
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. Un área de proyectos personales tiene unos cientos de registros: sumar en cada lectura no cuesta. */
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

export const nombreDeProyecto = (datos: Pick<Datos, "proyectos">, id: string | null): string => datos.proyectos.find((p) => p.id === id)?.d.nombre ?? "Sin proyecto";
