import { createDashboard, updateDashboard } from "./definitions.ts";
import type { Tx } from "./index.ts";

// La regla compartida para poner al día los tableros de un área con los del módulo: la usan todas las acciones «actualizar_*».

export interface TableroExistente {
  id: string;
  name: string;
  version: number;
  factory_version: number | null;
  definition: unknown;
  visible: boolean;
}

/** Los tableros del área (también los archivados) y, para la puesta al día automática, los nombres que cada uno ha llevado. */
export interface TablerosDelArea {
  filas: TableroExistente[];
  /** nombre -> ids de los tableros que alguna vez lo llevaron (según el libro). Vacío si no es automática. */
  historia: Map<string, Set<string>>;
}

/** Sin editar = su versión es la que le dejó la puesta al día del módulo (o la 1, si nunca se le hizo). Renombrar, editar, archivar y deshacer suben la versión y lo dejan como editado. */
export const sinEditar = (t: Pick<TableroExistente, "version" | "factory_version">): boolean => t.version === (t.factory_version ?? 1);

/** Lo dejó el módulo y nadie lo ha tocado desde entonces (más estricto que `sinEditar`: no cuenta la versión 1 sin más). */
export const puestoPorElModulo = (t: Pick<TableroExistente, "version" | "factory_version">): boolean => t.factory_version !== null && t.version === t.factory_version;

export async function cargarTableros(tx: Tx, areaId: string, automatico = false): Promise<TablerosDelArea> {
  // al salir una versión, dos aparatos abiertos se ponen al día a la vez: el segundo espera y ya ve los tableros del primero
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`tableros:${areaId}`]);
  const { rows } = await tx.query("select id, name, version, factory_version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const historia = new Map<string, Set<string>>();
  if (automatico) {
    // límite: el libro dice qué nombre llevó cada tablero, no si lo puso el módulo o la persona
    const nombres = await tx.query("select distinct target_id, name from (select target_id, after ->> 'name' as name from ledger where area_id = $1 and target_type = 'dashboard' union all select target_id, before ->> 'name' from ledger where area_id = $1 and target_type = 'dashboard') x where name is not null", [areaId]);
    for (const r of nombres.rows) historia.set(r.name, (historia.get(r.name) ?? new Set()).add(r.target_id));
  }
  return { filas: rows, historia };
}

export type ResultadoTablero = "creado" | "reemplazado" | "igual" | "conservado" | "aparte" | "ya_aparte" | "respetado";

const tiene = (def: unknown, marca: string) => (((def as { bloques?: { id: string }[] } | null)?.bloques ?? []) as { id: string }[]).some((b) => b.id === marca);

/**
 * Pone un tablero del módulo en el área.
 * - No está: se crea. Con `automatico`, si la persona lo archivó o lo renombró (por su bloque `marca`, por el nombre o por el libro) no se vuelve a crear.
 * - Ya es igual: nada. Sin editar: se reemplaza (sigue contando como sin editar). Editado: se conserva y, salvo con `automatico`, el nuevo se añade aparte con `sufijo`.
 * Actualiza `t.filas` para que el siguiente tablero del mismo recorrido vea lo ya hecho.
 */
export async function ponerAlDiaUnTablero(
  tx: Tx,
  t: TablerosDelArea,
  o: { areaId: string; nombre: string; definicion: unknown; motivo: string; igual: (guardado: unknown) => boolean; automatico?: boolean; marca?: string; sufijo?: string; renombrar?: boolean },
): Promise<ResultadoTablero> {
  const { filas, historia } = t;
  const coincide = (x: TableroExistente) => x.name === o.nombre || (o.marca !== undefined && tiene(x.definition, o.marca));
  const actual = filas.find((x) => x.visible && x.name === o.nombre) ?? (o.marca ? filas.find((x) => x.visible && tiene(x.definition, o.marca!)) : undefined);
  if (!actual) {
    if (o.automatico) {
      const idsDelNombre = historia.get(o.nombre);
      if (filas.some((x) => (!x.visible && coincide(x)) || idsDelNombre?.has(x.id))) return "respetado";
    }
    const nuevo = await createDashboard(tx, { areaId: o.areaId, name: o.nombre, definition: o.definicion, reason: o.motivo });
    filas.push({ id: nuevo.id, name: o.nombre, version: 1, factory_version: null, definition: o.definicion, visible: true });
    return "creado";
  }
  if (o.igual(actual.definition)) return "igual";
  if (sinEditar(actual)) {
    const hecho = await updateDashboard(tx, { dashboardId: actual.id, version: actual.version, reason: o.motivo, definition: o.definicion, deFabrica: true, ...(o.renombrar && actual.name !== o.nombre ? { name: o.nombre } : {}) });
    Object.assign(actual, { name: hecho.snapshot.name, version: hecho.snapshot.version, factory_version: hecho.snapshot.version, definition: o.definicion });
    return "reemplazado";
  }
  if (o.automatico) return "conservado";
  const aparte = `${o.nombre} ${o.sufijo ?? "(nuevo)"}`;
  if (filas.some((x) => x.visible && x.name === aparte)) return "ya_aparte";
  const nuevo = await createDashboard(tx, { areaId: o.areaId, name: aparte, definition: o.definicion, reason: o.motivo });
  filas.push({ id: nuevo.id, name: aparte, version: 1, factory_version: null, definition: o.definicion, visible: true });
  return "aparte";
}
