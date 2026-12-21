import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { z } from "zod";

// Parámetros que se pueden mandar por su id o por su nombre exacto. La entrada llega ya resuelta a la acción.

export type TipoRef = "area" | "coleccion" | "tablero";
const REFS = new WeakMap<z.ZodType, TipoRef>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ETIQUETA = { area: "el área", coleccion: "la colección", tablero: "el tablero" } as const;

/** El esquema de un parámetro que acepta id o nombre. Va en la entrada de la acción en lugar de `z.uuid()`. */
export function referencia(tipo: TipoRef, descripcion: string): z.ZodString {
  const esquema = z.string().trim().min(1).describe(`${descripcion} (id o nombre)`);
  REFS.set(esquema, tipo);
  return esquema;
}

const normalizar = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

export interface Candidato { id: string; nombre: string; clave?: string; donde?: string }

/** El id del único candidato que se llama así (o tiene esa clave); con varios, `invalido` con las opciones; sin ninguno, `no_existe`. */
export function elegir(tipo: TipoRef, texto: string, candidatos: Candidato[]): string {
  if (UUID.test(texto)) return texto;
  const buscado = normalizar(texto);
  const iguales = candidatos.filter((c) => normalizar(c.nombre) === buscado);
  const lista = iguales.length ? iguales : candidatos.filter((c) => c.clave !== undefined && normalizar(c.clave) === buscado);
  if (lista.length === 1) return lista[0]!.id;
  if (!lista.length) throw new DomainError("no_existe", `no hay ${ETIQUETA[tipo]} «${texto}» que puedas ver: manda su id o un nombre exacto`);
  throw new DomainError("invalido", `hay varios con el nombre «${texto}»: manda el id de uno`, { opciones: lista.map((c) => ({ id: c.id, nombre: c.nombre, ...(c.donde ? { en: c.donde } : {}) })) });
}

const CONSULTAS: Record<TipoRef, (tx: Tx, area?: string) => Promise<Candidato[]>> = {
  area: async (tx) => (await tx.query("select id, name as nombre from areas where not archived")).rows,
  coleccion: async (tx, area) => (await tx.query("select c.id, c.name as nombre, c.key as clave, a.name as donde from collections c join areas a on a.id = c.area_id where not c.archived and ($1::uuid is null or c.area_id = $1)", [area ?? null])).rows,
  tablero: async (tx, area) => (await tx.query("select d.id, d.name as nombre, a.name as donde from dashboards d join areas a on a.id = d.area_id where d.visible and ($1::uuid is null or d.area_id = $1)", [area ?? null])).rows,
};

const unwrap = (s: z.ZodType): z.ZodType => (s instanceof z.ZodOptional ? (s.unwrap() as z.ZodType) : s);

const pedidasDe = (entrada: z.ZodType, input: unknown): [string, z.ZodType][] => {
  const forma = (entrada as { shape?: Record<string, z.ZodType> }).shape;
  if (!forma || !input || typeof input !== "object" || Array.isArray(input)) return [];
  return Object.entries(forma).filter(([k, s]) => REFS.has(unwrap(s)) && typeof (input as Record<string, unknown>)[k] === "string" && !UUID.test((input as Record<string, string>)[k]!.trim()));
};

/** Si la entrada trae algún parámetro con nombre en lugar de id (así no se abre una transacción de más). */
export const traeNombres = (entrada: z.ZodType, input: unknown): boolean => pedidasDe(entrada, input).length > 0;

/** Cambia por su id los parámetros de la entrada que vienen con un nombre. Lo que ve la persona o la llave lo decide la base. */
export async function resolverReferencias(tx: Tx, entrada: z.ZodType, input: unknown): Promise<unknown> {
  const pedidas = pedidasDe(entrada, input);
  if (!pedidas.length) return input;
  const salida: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  // el área va primero: acota las colecciones y tableros que se buscan por nombre
  for (const [k, s] of pedidas.sort(([, a], [, b]) => (REFS.get(unwrap(a)) === "area" ? -1 : 0) - (REFS.get(unwrap(b)) === "area" ? -1 : 0))) {
    const tipo = REFS.get(unwrap(s))!;
    const texto = (salida[k] as string).trim();
    const areaDada = typeof salida.area === "string" && UUID.test(salida.area) ? salida.area : undefined;
    salida[k] = elegir(tipo, texto, await CONSULTAS[tipo](tx, tipo === "area" ? undefined : areaDada));
  }
  return salida;
}
