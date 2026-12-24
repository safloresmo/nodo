import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Tx, cargarTableros, ponerAlDiaUnTablero } from "@nodo/db";
import { MARCAS, tablerosEstudio } from "./tableros.ts";

const canonico = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

// lo guardado puede no traer los valores por omisión que sí trae la definición ya validada: se comparan las dos validadas
const igual = (guardado: unknown, nuevo: unknown): boolean => {
  try {
    return canonico(validateDashboard(guardado)) === canonico(nuevo);
  } catch {
    return false;
  }
};

/**
 * Pone al día los tableros de un área de Estudio: el que nadie editó se reemplaza, el editado se deja y el nuevo se añade aparte como
 * «(nuevo)» (salvo con `automatico`, que lo respeta sin copia y no vuelve a crear lo que se archivó), y el que falta se crea. No toca datos.
 */
export async function ponerAlDia(tx: Tx, areaId: string, motivo: string, automatico = false): Promise<{ reemplazados: string[]; anadidos: string[]; conservados: string[] }> {
  const { rows: cols } = await tx.query("select id, key from collections where area_id = $1 and owner_module = 'estudio' and not archived", [areaId]);
  if (!cols.length) throw new DomainError("invalido", "esa área no es de Estudio: conviértela con «convertir_estudio»");
  const ids = Object.fromEntries(cols.map((c) => [c.key as string, c.id as string]));
  const tableros = await cargarTableros(tx, areaId, automatico);
  const salida = { reemplazados: [] as string[], anadidos: [] as string[], conservados: [] as string[] };
  for (const t of tablerosEstudio(ids)) {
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
