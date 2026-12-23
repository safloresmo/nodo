import { checkBlockAgainstSchemas, mismoTablero, validateDashboard } from "@nodo/blocks";
import { DomainError, type Schema } from "@nodo/core";
import { cargarTableros, ponerAlDiaUnTablero } from "@nodo/db";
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
 * Pone al día los tableros de un área con los de su plantilla. «Sin editar» = sigue como lo dejó la plantilla o esta acción
 * (`factory_version`): reemplazarlo no lo vuelve «editado». Con `automatico` lo editado se respeta sin copia «(nuevo)» y lo que la
 * persona archivó o renombró no se vuelve a crear.
 */
export async function actualizarTablerosDePlantilla(tx: Tx, areaId: string, motivo: string, automatico = false): Promise<Actualizada> {
  const area = (await tx.query("select module from areas where id = $1 and not archived", [areaId])).rows[0];
  if (!area) throw new DomainError("no_existe", "el área no existe o no la puedes ver");
  const propias = listarPlantillas().filter((p) => p.modulo === area.module && !p.via && p.tableros?.length);
  const plantilla = propias.find((p) => p.id === area.module) ?? (propias.length === 1 ? propias[0] : undefined);
  if (!plantilla) throw new DomainError("invalido", `no hay una plantilla con tableros para el módulo «${area.module}»`);

  const colecciones = (await tx.query("select id, key, schema, owner_module from collections where area_id = $1 and not archived", [areaId])).rows;
  const ids = Object.fromEntries(colecciones.map((c) => [c.key as string, c.id as string]));
  const esquemas = new Map<string, Schema>(colecciones.map((c) => [c.id, c.schema]));
  const tableros = await cargarTableros(tx, areaId, automatico);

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
    const r = await ponerAlDiaUnTablero(tx, tableros, { areaId, nombre: t.nombre, definicion: def, motivo, automatico, igual: (g) => mismoTablero(g, def) });
    if (r === "creado") salida.anadidos.push(t.nombre);
    else if (r === "reemplazado") salida.reemplazados.push(t.nombre);
    else if (r === "conservado") salida.conservados.push(t.nombre);
    else if (r === "aparte") {
      salida.conservados.push(t.nombre);
      salida.anadidos.push(`${t.nombre} (nuevo)`);
    } else if (r === "ya_aparte") {
      salida.conservados.push(t.nombre);
      salida.omitidos.push({ tablero: `${t.nombre} (nuevo)`, razon: "ya estaba" });
    }
  }
  return salida;
}
