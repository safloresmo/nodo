import type { Schema } from "@nodo/core";
import type { Tx } from "@nodo/db";

/** Para los campos «relacion» de una colección: el texto (el primer campo) del registro que apunta cada uno, por id. */
export async function etiquetasDeRelaciones(tx: Tx, esquema: Schema, filas: { data: Record<string, unknown> }[]): Promise<Record<string, string>> {
  const ids = new Set<string>();
  for (const [k, def] of Object.entries(esquema.campos)) if (def.tipo === "relacion") for (const r of filas) if (typeof r.data[k] === "string") ids.add(r.data[k]);
  const etiquetas: Record<string, string> = {};
  if (ids.size === 0) return etiquetas;
  const { rows } = await tx.query("select r.id, r.data, c.schema from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[])", [[...ids]]);
  for (const p of rows) {
    const primero = ((p.schema as Schema).orden ?? Object.keys((p.schema as Schema).campos))[0]!;
    etiquetas[p.id] = String(p.data[primero] ?? "");
  }
  return etiquetas;
}
