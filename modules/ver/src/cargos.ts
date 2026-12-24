import type { Tx } from "@nodo/db";
import { avisosRegistrados } from "@nodo/plugin-sdk";
import type { Cargo } from "./calculos.ts";

/**
 * Los cargos fijos de la persona en pesos y al mes, leídos de los módulos que los declaran (`cargosMensuales`): los módulos no se importan
 * entre sí y aquí no se copia nada. Sin Finanzas, o con un área que falla, sale vacío y no se dice nada del costo por hora.
 */
export async function cargosDeLaPersona(tx: Tx, hoy: string): Promise<Cargo[]> {
  const porModulo = new Map(avisosRegistrados().filter(([, a]) => a.cargosMensuales));
  if (!porModulo.size) return [];
  const { rows: areas } = await tx.query("select id, module from areas where not archived and module = any($1::text[]) order by workspace_id, position, name limit 20", [[...porModulo.keys()]]);
  const salida: Cargo[] = [];
  for (const a of areas) {
    await tx.query("savepoint ver_cargos");
    try {
      salida.push(...(await porModulo.get(a.module)!.cargosMensuales!({ tx, area: a.id, hoy })));
      await tx.query("release savepoint ver_cargos");
    } catch {
      await tx.query("rollback to savepoint ver_cargos");
    }
  }
  return salida;
}
