import { checkBlockAgainstSchemas, mismoTablero, validateDashboard } from "@nodo/blocks";
import { DomainError, type Schema } from "@nodo/core";
import { createDashboard, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { listarPlantillas } from "@nodo/plugin-sdk";
import { resolverTablero } from "./aplicar.ts";

export interface Actualizada {
  reemplazados: string[];
  anadidos: string[];
  conservados: string[];
  omitidos: { tablero: string; razon: string }[];
}

/**
 * Pone al día los tableros de un área con los de su plantilla. «Sin editar» = versión 1 del tablero: toda edición
 * (bloques, nombre) sube la versión, así que no hace falta leer el libro. Límite: uno ya reemplazado por esta acción
 * cuenta como editado la próxima vez y se añade aparte.
 */
export async function actualizarTablerosDePlantilla(tx: Tx, areaId: string, motivo: string): Promise<Actualizada> {
  const area = (await tx.query("select module from areas where id = $1 and not archived", [areaId])).rows[0];
  if (!area) throw new DomainError("no_existe", "el área no existe o no la puedes ver");
  const propias = listarPlantillas().filter((p) => p.modulo === area.module && !p.via && p.tableros?.length);
  const plantilla = propias.find((p) => p.id === area.module) ?? (propias.length === 1 ? propias[0] : undefined);
  if (!plantilla) throw new DomainError("invalido", `no hay una plantilla con tableros para el módulo «${area.module}»`);

  const colecciones = (await tx.query("select id, key, schema, owner_module from collections where area_id = $1 and not archived", [areaId])).rows;
  const ids = Object.fromEntries(colecciones.map((c) => [c.key as string, c.id as string]));
  const esquemas = new Map<string, Schema>(colecciones.map((c) => [c.id, c.schema]));
  const existentes = (await tx.query("select id, name, version, definition from dashboards where area_id = $1 and visible order by id", [areaId])).rows;

  const salida: Actualizada = { reemplazados: [], anadidos: [], conservados: [], omitidos: [] };
  // un área que ya es del módulo tiene los tableros del módulo: los de la plantilla genérica saldrían repetidos a su lado
  if (colecciones.some((c) => c.owner_module === area.module)) return salida;
  for (const t of plantilla.tableros!) {
    let def;
    try {
      def = validateDashboard(resolverTablero(t, ids));
      for (const b of def.bloques) checkBlockAgainstSchemas(b, (c) => esquemas.get(c));
    } catch (e) {
      if (!(e instanceof DomainError) || e.code !== "invalido") throw e;
      salida.omitidos.push({ tablero: t.nombre, razon: e.message });
      continue;
    }
    const igual = (x: { definition: unknown }) => mismoTablero(x.definition, def);
    const actual = existentes.find((x) => x.name === t.nombre);
    if (!actual) {
      await createDashboard(tx, { areaId, name: t.nombre, definition: def, reason: motivo });
      salida.anadidos.push(t.nombre);
    } else if (igual(actual)) {
      continue;
    } else if (actual.version === 1) {
      await updateDashboard(tx, { dashboardId: actual.id, version: actual.version, reason: motivo, definition: def });
      salida.reemplazados.push(t.nombre);
    } else {
      salida.conservados.push(t.nombre);
      const aparte = `${t.nombre} (nuevo)`;
      if (existentes.some((x) => x.name === aparte)) {
        salida.omitidos.push({ tablero: aparte, razon: "ya estaba" });
        continue;
      }
      await createDashboard(tx, { areaId, name: aparte, definition: def, reason: motivo });
      salida.anadidos.push(aparte);
    }
  }
  return salida;
}
