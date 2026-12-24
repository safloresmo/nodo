import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Tx, cargarTableros, ponerAlDiaUnTablero, updateCollection } from "@nodo/db";
import { colecciones as definicion } from "./esquema.ts";
import { MARCAS, tablerosVer } from "./tableros.ts";

const canonico = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

// lo guardado puede no traer los valores por omisión que sí trae la plantilla ya validada: se comparan los dos validados
const igual = (guardado: unknown, nuevo: unknown): boolean => {
  try {
    return canonico(validateDashboard(guardado)) === canonico(nuevo);
  } catch {
    return false;
  }
};

/**
 * Pone al día los tableros de un área de Ver y jugar: el que nadie editó se reemplaza, el editado se deja y el nuevo se añade
 * aparte como «(nuevo)» (salvo con `automatico`, que lo respeta sin copia y no vuelve a crear lo que se archivó), y el que falta se crea. No toca datos.
 */
export async function ponerAlDia(tx: Tx, areaId: string, motivo: string, automatico = false): Promise<{ reemplazados: string[]; anadidos: string[]; conservados: string[] }> {
  const { rows: cols } = await tx.query("select id, key from collections where area_id = $1 and owner_module = 'ver' and not archived", [areaId]);
  if (!cols.length) throw new DomainError("invalido", "esa área no es de Ver y jugar");
  const ids = Object.fromEntries(cols.map((c) => [c.key as string, c.id as string]));
  await sumarCampos(tx, ids, motivo);
  const tableros = await cargarTableros(tx, areaId, automatico);
  const salida = { reemplazados: [] as string[], anadidos: [] as string[], conservados: [] as string[] };
  for (const t of tablerosVer(ids)) {
    const definition = validateDashboard(t.definicion);
    const r = await ponerAlDiaUnTablero(tx, tableros, { areaId, nombre: t.nombre, definicion: definition, motivo, automatico, marca: MARCAS[t.nombre], igual: (g) => igual(g, definition) });
    if (r === "creado") salida.anadidos.push(t.nombre);
    else if (r === "reemplazado") salida.reemplazados.push(t.nombre);
    else if (r === "conservado" || r === "ya_aparte") salida.conservados.push(t.nombre);
    else if (r === "aparte") {
      salida.conservados.push(t.nombre);
      salida.anadidos.push(`${t.nombre} (nuevo)`);
    }
  }
  return salida;
}

/** Una colección de un área anterior a un campo nuevo del módulo lo recibe aquí (solo suma: no cambia ni quita nada). */
async function sumarCampos(tx: Tx, ids: Record<string, string>, motivo: string): Promise<void> {
  for (const [clave, def] of Object.entries(definicion)) {
    const { rows } = await tx.query("select schema, version from collections where id = $1", [ids[clave]]);
    const c = rows[0] as { schema: { campos: Record<string, unknown>; orden?: string[] }; version: number } | undefined;
    if (!c) continue;
    const faltan = Object.keys(def.campos).filter((k) => !(k in c.schema.campos));
    if (!faltan.length) continue;
    const campos = { ...c.schema.campos, ...Object.fromEntries(faltan.map((k) => [k, def.campos[k]])) };
    await updateCollection(tx, { collectionId: ids[clave]!, version: c.version, reason: motivo, schema: { ...c.schema, campos, orden: [...(c.schema.orden ?? Object.keys(c.schema.campos)), ...faltan] } });
  }
}
