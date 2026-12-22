import { type CostoDeReceta, type PrecioCosto, aBase, claveDeIngrediente, costearReceta, fraseDePrecio, origenDePrecio, unidadConocida } from "@nodo/core";
import type { ActionContext } from "@nodo/plugin-sdk";
import { type Ingrediente, escalarIngredientes } from "./escalar.ts";

// El costo de cocinar sale de los precios de quien mira: los que anotó aquí (recetas_precios, privados por seguridad por filas) y, si no
// hay uno que sirva, lo que ya anotó en el súper de sus áreas de Casa. Nada se copia: el precio de Casa se lee en el momento.

type Tx = ActionContext["tx"];

export interface PreciosDeLaPersona {
  /** Por clave de ingrediente: primero los de una receta, luego los de todas. */
  propios: Map<string, (PrecioCosto & { receta: string | null })[]>;
  /** Lo comprado en Casa con precio y cantidad que se entiende, lo más reciente primero. */
  casa: Map<string, PrecioCosto[]>;
}

const NUM = String.raw`\d+(?:[.,]\d+)?|\d+\s+\d\/\d|\d\/\d`;
const CANTIDAD = new RegExp(`^\\s*(${NUM})\\s*([^\\d\\s]*)\\s*$`);
function numero(t: string): number {
  const m = /^(\d+)\s+(\d)\/(\d)$/.exec(t) ?? /^()(\d)\/(\d)$/.exec(t);
  return m ? Number(m[1] || 0) + Number(m[2]) / Number(m[3]) : Number(t.replace(",", "."));
}

/** «2 litros» → 2000 ml, «500 g» → 500 g, «3» → 3 piezas; con una unidad que no se conoce, null: no se sabe qué se compró. */
export function cantidadComprada(texto: string | null): { valor: number; base: string } | null {
  const m = texto ? CANTIDAD.exec(texto) : null;
  if (!m) return null;
  const n = numero(m[1]!);
  const unidad = m[2]!.replace(/\.$/, "");
  if (!(n > 0)) return null;
  if (unidad && !unidadConocida(unidad)) return null;
  return aBase(n, unidad || null);
}

export async function cargarPrecios(tx: Tx): Promise<PreciosDeLaPersona> {
  const propios: PreciosDeLaPersona["propios"] = new Map();
  const filas = (await tx.query("select clave, receta_id, centavos, cantidad::float8 as cantidad, base, anotado::text as anotado from recetas_precios where user_id = app.user_id() order by actualizado desc")).rows;
  for (const r of filas) {
    const lista = propios.get(r.clave) ?? [];
    lista.push({ centavos: r.centavos, cantidad: r.cantidad, base: r.base, fuente: "propio", de: r.anotado, receta: r.receta_id });
    propios.set(r.clave, lista);
  }
  const casa: PreciosDeLaPersona["casa"] = new Map();
  const compras = (
    await tx.query(
      `select r.data from records r join collections c on c.id = r.collection_id join areas a on a.id = r.area_id
       where c.key = 'super' and c.owner_module = 'casa' and not c.archived and a.module = 'casa' and not a.archived and app.can(a.id, 'read')
         and r.data ->> 'comprado' = 'true' and jsonb_typeof(r.data -> 'precio') = 'number'
       order by r.data ->> 'comprado_el' desc nulls last limit 600`,
    )
  ).rows;
  for (const { data: d } of compras) {
    const c = cantidadComprada(typeof d.cantidad === "string" ? d.cantidad : null);
    if (!c || !(d.precio > 0) || typeof d.cosa !== "string") continue;
    const clave = claveDeIngrediente(d.cosa);
    const lista = casa.get(clave) ?? [];
    lista.push({ centavos: Math.round(d.precio), cantidad: c.valor, base: c.base, fuente: "casa", de: typeof d.comprado_el === "string" ? d.comprado_el : null, lugar: typeof d.lugar === "string" ? d.lugar : null });
    casa.set(clave, lista);
  }
  return { propios, casa };
}

/** Los precios de la persona para una receta, por clave y en orden de preferencia: los de esa receta, los de todas y los de Casa. */
export function preciosParaReceta(p: PreciosDeLaPersona, receta: string): Map<string, PrecioCosto[]> {
  const mapa = new Map<string, PrecioCosto[]>();
  for (const clave of new Set([...p.propios.keys(), ...p.casa.keys()])) {
    const propios = p.propios.get(clave) ?? [];
    mapa.set(clave, [...propios.filter((x) => x.receta === receta), ...propios.filter((x) => x.receta === null), ...(p.casa.get(clave) ?? [])]);
  }
  return mapa;
}

export const sinContar = async (tx: Tx, receta: string): Promise<Set<string>> =>
  new Set((await tx.query("select clave from recetas_sin_contar where user_id = app.user_id() and receta_id = $1", [receta])).rows.map((r) => r.clave as string));

/** Lo que la persona no cuenta, de todas sus recetas en una sola consulta: receta → claves. */
export async function todoLoSinContar(tx: Tx): Promise<Map<string, Set<string>>> {
  const mapa = new Map<string, Set<string>>();
  for (const r of (await tx.query("select receta_id, clave from recetas_sin_contar where user_id = app.user_id()")).rows) mapa.set(r.receta_id, (mapa.get(r.receta_id) ?? new Set()).add(r.clave));
  return mapa;
}

/** El costo de una receta de la base, a `porciones` (por omisión, las suyas). */
export async function costoDe(tx: Tx, r: { id: string; porciones: number; ingredientes: Ingrediente[] }, porciones: number | undefined, precios: PreciosDeLaPersona, omitidos?: Set<string>): Promise<{ costo: CostoDeReceta; ingredientes: Ingrediente[]; porciones: number }> {
  const hasta = porciones ?? r.porciones;
  const ingredientes = escalarIngredientes(r.ingredientes, r.porciones, hasta);
  return { costo: costearReceta(ingredientes, preciosParaReceta(precios, r.id), omitidos ?? (await sinContar(tx, r.id)), hasta), ingredientes, porciones: hasta };
}

/** Cada línea como la responde la acción. */
export const lineaDeCosto = (l: CostoDeReceta["lineas"][number], i: Ingrediente, texto: string) => ({
  indice: l.indice,
  ingrediente: i.nombre,
  cantidad: i.cantidad ?? null,
  unidad: i.unidad ?? null,
  texto,
  estado: l.estado,
  costo_centavos: l.centavos,
  precio: l.precio ? { centavos: l.precio.centavos, frase: fraseDePrecio(l.precio), origen: origenDePrecio(l.precio), fuente: l.precio.fuente, fecha: l.precio.de } : null,
});
