import { validateDashboard } from "@nodo/blocks";
import { applyChange, createCollection, createDashboard } from "@nodo/db";
import type { ActionContext } from "@nodo/plugin-sdk";
import { CATALOGO_DE_CONCEPTOS } from "./catalogo.ts";
import { PARTES, type Parte, colecciones } from "./esquema.ts";
import { tablerosTrabajo } from "./tableros.ts";

export const base = { id: "trabajo", version: 2, colecciones, tableros: (ids: Record<string, string>) => tablerosTrabajo(ids, { turnos: true, tareas: false }) };

/** Los tipos de concepto de los catálogos del SAT, como datos editables del área (una sola vez: repetir no los duplica). */
export async function sembrarCatalogo(tx: ActionContext["tx"], coleccion: string, razon: string, lote?: string): Promise<number> {
  const { rows } = await tx.query("select data ->> 'clase' as clase, data ->> 'clave' as clave from records where collection_id = $1 and not archived", [coleccion]);
  const hay = new Set(rows.map((r) => `${r.clase}|${r.clave}`));
  let n = 0;
  for (const [clase, clave, nombre, oficial, grupo] of CATALOGO_DE_CONCEPTOS) {
    if (hay.has(`${clase}|${clave}`)) continue;
    await applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: { clase, clave, nombre, oficial, ...(grupo ? { grupo } : {}) } }, reason: razon, batch: lote });
    n++;
  }
  return n;
}

/** Siembra las colecciones de las partes pedidas (del módulo, con sus reglas en la base) y sus tableros en un área. */
export async function sembrar(tx: ActionContext["tx"], areaId: string, partes: Parte[], razon: string, lote?: string) {
  const creadas: Record<string, string> = {};
  for (const parte of partes) {
    for (const [clave, def] of Object.entries(PARTES[parte])) {
      const schema = { campos: def.campos, orden: Object.keys(def.campos) };
      creadas[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: razon, ownerModule: base.id, moduleWritesOnly: def.soloModulo === true, batch: lote })).id;
    }
  }
  if (creadas.tipos_de_concepto) await sembrarCatalogo(tx, creadas.tipos_de_concepto, razon, lote);
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and not archived", [areaId]);
  const ids = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  const tableros: string[] = [];
  for (const t of tablerosTrabajo(ids, { turnos: partes.includes("turnos"), tareas: partes.includes("tareas"), nomina: partes.includes("nomina") })) {
    tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: validateDashboard(t.definicion), reason: razon, batch: lote })).id);
  }
  return { colecciones: creadas, tableros };
}
