import { type Tx, undoDefinition } from "@nodo/db";

const TIPOS = { collection: "coleccion", dashboard: "tablero", area: "area" } as const;

/**
 * Deshace un renglón del libro que cambió una colección, un tablero o un área, con la forma de respuesta de `deshacer`:
 * `registro` es el id de lo deshecho, `archivado` su estado y `datos` lo que quedó (nombre y campos o bloques).
 */
export async function deshacerDefinicion(tx: Tx, renglon: string, motivo: string) {
  const hecho = await undoDefinition(tx, renglon, motivo);
  const s = hecho.snapshot as Record<string, any>;
  const fuera = hecho.target === "dashboard" ? !s.visible : Boolean(s.archived);
  return {
    registro: hecho.id,
    version: s.version as number,
    archivado: fuera,
    datos: { nombre: s.name, ...(hecho.target === "collection" ? { campos: s.schema?.campos } : {}), ...(hecho.target === "dashboard" ? { definicion: s.definition } : {}) } as Record<string, unknown>,
    renglon: hecho.ledgerId,
    repetido: false,
    tipo: TIPOS[hecho.target],
  };
}
