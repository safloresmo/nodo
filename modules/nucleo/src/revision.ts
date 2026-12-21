import { type Revisado, revisarTableroConEsquemas } from "@nodo/blocks";
import type { Problema, Schema } from "@nodo/core";
import type { Tx } from "@nodo/db";

// Revisar definiciones contra el área donde van a vivir, juntando todos los problemas.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NULO = "00000000-0000-7000-8000-000000000000";
const esObjeto = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Las relaciones nuevas de un esquema apuntan a una colección que existe (viva) en la misma área, o a la propia.
 * La base lo comprueba al escribir registros (migración 0007); aquí se dice al guardar el esquema, con el arreglo.
 */
export async function problemasDeRelaciones(tx: Tx, areaId: string, claveActual: string | null, schema: Schema, yaTenia: Schema | null = null): Promise<Problema[]> {
  const nuevas = Object.entries(schema.campos).filter(([k, d]) => d.tipo === "relacion" && !yaTenia?.campos[k]);
  if (nuevas.length === 0) return [];
  const { rows } = await tx.query("select key from collections where area_id = $1 and not archived order by key", [areaId]);
  const claves = new Set<string>([...rows.map((r) => r.key as string), ...(claveActual ? [claveActual] : [])]);
  return nuevas
    .filter(([, d]) => !claves.has(d.coleccion ?? ""))
    .map(([k, d]) => ({
      donde: `campos.${k}.coleccion`,
      mensaje: `el campo «${k}» apunta a la colección «${d.coleccion}», que no existe en esta área`,
      arreglo: `usa la clave de una colección del área (${[...claves].join(", ") || "todavía no hay ninguna"}) o crea «${d.coleccion}» antes con «crear_coleccion»`,
    }));
}

/** Los bloques escriben `coleccion` con su clave o con su id: las claves se cambian por el id de la colección del área; la que no existe es un problema. */
export function resolverClaves(crudo: unknown, claves: Map<string, { id: string }>, soloClaves = false): { def: unknown; problemas: Problema[] } {
  if (!esObjeto(crudo) || !Array.isArray(crudo.bloques)) return { def: crudo, problemas: [] };
  const def = structuredClone(crudo) as Record<string, any>;
  const problemas: Problema[] = [];
  const cambiar = (o: unknown, donde: string, bloque: unknown) => {
    if (!esObjeto(o) || typeof o.coleccion !== "string" || (!soloClaves && UUID.test(o.coleccion))) return;
    const hallada = claves.get(o.coleccion);
    if (hallada) {
      o.coleccion = hallada.id;
      return;
    }
    const id = esObjeto(bloque) && typeof bloque.id === "string" ? bloque.id : "?";
    const esId = UUID.test(o.coleccion);
    problemas.push({
      donde: `${donde}.coleccion`,
      mensaje: esId ? `bloque «${id}»: una definición nombra las colecciones por su clave, no por su id` : `bloque «${id}»: no hay una colección con la clave «${o.coleccion}» ${soloClaves ? "en la definición ni" : ""} en esta área`.replace("  ", " "),
      arreglo: `usa una de: ${[...claves.keys()].join(", ") || "(no hay colecciones: crea una antes)"}`,
    });
    o.coleccion = NULO;
  };
  def.bloques.forEach((b: unknown, i: number) => {
    if (!esObjeto(b) || !esObjeto(b.opciones)) return;
    cambiar(b.opciones, `bloques[${i}].opciones`, b);
    if (Array.isArray(b.opciones.cifras)) b.opciones.cifras.forEach((c: unknown, j: number) => cambiar(c, `bloques[${i}].opciones.cifras[${j}]`, b));
  });
  return { def, problemas };
}

/** Los ids de colección que el tablero nombra y no son de esta área (los que la persona o su llave pueden leer valen igual). */
function idsAjenos(def: unknown, propios: Set<string>): string[] {
  if (!esObjeto(def) || !Array.isArray(def.bloques)) return [];
  const ids = new Set<string>();
  const ver = (o: unknown) => {
    if (esObjeto(o) && typeof o.coleccion === "string" && UUID.test(o.coleccion) && o.coleccion !== NULO && !propios.has(o.coleccion)) ids.add(o.coleccion);
  };
  for (const b of def.bloques) {
    if (!esObjeto(b) || !esObjeto(b.opciones)) continue;
    ver(b.opciones);
    if (Array.isArray(b.opciones.cifras)) b.opciones.cifras.forEach(ver);
  }
  return [...ids];
}

/**
 * Un tablero sin guardar, revisado contra las colecciones que la persona (o su llave) puede leer: la forma, las opciones de
 * cada bloque y los campos que nombra, todo a la vez. `coleccion` puede ser la clave de una colección del área.
 */
export async function revisarTableroEnArea(tx: Tx, areaId: string, crudo: unknown): Promise<Revisado> {
  const { rows } = await tx.query("select id, key, schema from collections where area_id = $1 and not archived", [areaId]);
  const esquemas = new Map<string, Schema>(rows.map((r) => [r.id as string, r.schema as Schema]));
  const { def, problemas: deClaves } = resolverClaves(crudo, new Map(rows.map((r) => [r.key as string, { id: r.id as string }])));
  const ajenos = idsAjenos(def, new Set(esquemas.keys()));
  if (ajenos.length) for (const r of (await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived", [ajenos])).rows) esquemas.set(r.id, r.schema);
  const r = revisarTableroConEsquemas(def, (c) => esquemas.get(c));
  // la colección que no se resolvió ya está dicha: no se repite como «no existe»
  const dichos = new Set(deClaves.map((p) => p.donde));
  const problemas = [...deClaves, ...r.problemas.filter((p) => !dichos.has(p.donde))];
  return { ...r, problemas, tablero: problemas.length ? null : r.tablero };
}
