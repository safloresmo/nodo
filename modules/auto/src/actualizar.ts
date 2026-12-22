import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Tx, createDashboard, updateDashboard } from "@nodo/db";
import { MARCAS, tablerosAuto } from "./tableros.ts";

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
 * Pone al día los tableros de un área de Auto: el que nadie editó (versión 1) se reemplaza, el editado se deja y el nuevo se añade
 * aparte como «(nuevo)», y el que falta se crea. No toca datos.
 */
export async function ponerAlDia(tx: Tx, areaId: string, motivo: string): Promise<{ reemplazados: string[]; anadidos: string[]; conservados: string[] }> {
  const { rows: cols } = await tx.query("select id, key from collections where area_id = $1 and owner_module = 'auto' and not archived", [areaId]);
  if (!cols.length) throw new DomainError("invalido", "esa área no es de Auto");
  const ids = Object.fromEntries(cols.map((c) => [c.key as string, c.id as string]));
  const { rows: existentes } = await tx.query("select id, name, version, definition from dashboards where area_id = $1 and visible order by id", [areaId]);
  const salida = { reemplazados: [] as string[], anadidos: [] as string[], conservados: [] as string[] };
  for (const t of tablerosAuto(ids)) {
    const definition = validateDashboard(t.definicion);
    const actual = existentes.find((x) => x.name === t.nombre) ?? existentes.find((x) => ((x.definition.bloques ?? []) as { id: string }[]).some((b) => b.id === MARCAS[t.nombre]));
    if (!actual) {
      await createDashboard(tx, { areaId, name: t.nombre, definition, reason: motivo });
      salida.anadidos.push(t.nombre);
    } else if (igual(actual.definition, definition)) continue;
    else if (actual.version === 1) {
      await updateDashboard(tx, { dashboardId: actual.id, version: actual.version, reason: motivo, definition });
      salida.reemplazados.push(t.nombre);
    } else {
      salida.conservados.push(t.nombre);
      const aparte = `${t.nombre} (nuevo)`;
      if (existentes.some((x) => x.name === aparte)) continue;
      await createDashboard(tx, { areaId, name: aparte, definition, reason: motivo });
      salida.anadidos.push(aparte);
    }
  }
  return salida;
}
