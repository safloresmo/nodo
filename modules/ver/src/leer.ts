import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { CLAVES } from "./esquema.ts";

// Leer lo vivo de un área de Ver y jugar. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export interface TituloD {
  id: string;
  nombre: string;
  tipo: string;
  plataforma: string | null;
  estado: string;
  temporada: number | null;
  capitulo: number | null;
  minutos_capitulo: number | null;
  tocado: string | null;
  portada: string | null;
  total_capitulos: number | null;
  proximo: string | null;
  deseado: string | null;
  nota: string | null;
  minutos_steam: number | null;
}
export interface RatoD {
  id: string;
  titulo: string;
  fecha: string;
  minutos: number;
  temporada: number | null;
  capitulo: number | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  titulos: Reg<TituloD>[];
  ratos: Reg<RatoD>[];
  /** La lista de plataformas tal como está en el esquema, si la persona puede cambiarla y la versión de la colección de títulos. */
  plataformas: string[];
  plataformasPropias: boolean;
  versionTitulos: number;
}

export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'ver' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Ver y jugar");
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
  const datos: Datos = { area, colecciones, titulos: [], ratos: [], plataformas: [], plataformasPropias: false, versionTitulos: 0 };
  for (const r of rows) {
    const d = r.data;
    switch (clave.get(r.collection_id)) {
      case "titulos":
        datos.titulos.push({ id: r.id, version: r.version, d: { id: r.id, nombre: String(d.nombre ?? ""), tipo: String(d.tipo ?? "Serie"), plataforma: t(d.plataforma), estado: String(d.estado ?? "Quiero ver"), temporada: n(d.temporada), capitulo: n(d.capitulo), minutos_capitulo: n(d.minutos_capitulo), tocado: t(d.tocado), portada: t(d.portada), total_capitulos: n(d.total_capitulos), proximo: t(d.proximo), deseado: t(d.deseado), nota: t(d.nota), minutos_steam: n(d.minutos_steam) } });
        break;
      case "ratos":
        datos.ratos.push({ id: r.id, version: r.version, d: { id: r.id, titulo: String(d.titulo ?? ""), fecha: String(d.fecha ?? ""), minutos: n(d.minutos) ?? 0, temporada: n(d.temporada), capitulo: n(d.capitulo) } });
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  const datos = desdeFilas(area, colecciones, rows as Fila[]);
  const c = (await tx.query("select schema->'campos'->'plataforma'->'opciones' as lista, coalesce((schema->'campos'->'plataforma'->>'opciones_propias')::boolean, false) as propias, version from collections where id = $1", [colecciones.titulos])).rows[0];
  datos.plataformas = Array.isArray(c?.lista) ? c.lista.filter((x: unknown): x is string => typeof x === "string") : [];
  datos.plataformasPropias = c?.propias === true;
  datos.versionTitulos = c?.version ?? 0;
  return datos;
}

export { hoyDe } from "@nodo/db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Un título por su id o por su nombre (sin importar mayúsculas ni acentos); dos con el mismo nombre no se adivinan. */
export function tituloDe(lista: Reg<TituloD>[], texto: string): Reg<TituloD> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = lista.filter((r) => normalizeConcept(r.d.nombre) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} títulos que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay un título «${texto}» en esta área; los que hay: ${lista.slice(0, 20).map((r) => r.d.nombre).join(", ") || "ninguno"}`);
}
