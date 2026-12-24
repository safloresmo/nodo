import { DomainError } from "@nodo/core";
import { fromInvariant } from "./errors.ts";
import type { Tx } from "./index.ts";

// Escribir áreas, colecciones y tableros: el mismo trato que applyChange. Motivo obligatorio,
// versión optimista y un renglón del libro en la misma transacción.

export type DefinitionTarget = "area" | "collection" | "dashboard";

export interface Defined<T> {
  id: string;
  /** La foto completa tal como quedó, la misma que va en `after` del libro. */
  snapshot: T;
  ledgerId: string;
}

export interface AreaSnapshot {
  workspace_id: string;
  module: string;
  name: string;
  position: number;
  version: number;
  archived: boolean;
}
export interface CollectionSnapshot {
  area_id: string;
  key: string;
  name: string;
  schema: unknown;
  version: number;
  archived: boolean;
  owner_module: string | null;
}
export interface DashboardSnapshot {
  area_id: string;
  name: string;
  definition: unknown;
  version: number;
  visible: boolean;
}

const TABLES = {
  area: { table: "areas", cols: "workspace_id, module, name, position, version, archived" },
  collection: { table: "collections", cols: "area_id, key, name, schema, version, archived, owner_module" },
  dashboard: { table: "dashboards", cols: "area_id, name, definition, version, visible" },
} as const;

async function translating<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42501") throw new DomainError("sin_permiso", "no tienes permiso para definir en esta área");
    if (code === "23505") throw new DomainError("repetido", "ya hay una colección con esa clave en el área (quizá archivada: «listar_colecciones» con archivadas la muestra y «restaurar_coleccion» la devuelve)");
    throw fromInvariant(error);
  }
}

function requireReason(reason: unknown): string {
  if (typeof reason !== "string" || reason.trim() === "") throw new DomainError("invalido", "falta el motivo: toda escritura dice por qué se hace");
  return reason.trim();
}

async function requireDefine(tx: Tx, areaId: string): Promise<void> {
  const { rows } = await tx.query("select app.can($1, 'define') as ok", [areaId]);
  if (!rows[0].ok) throw new DomainError("sin_permiso", "no tienes permiso de definir en esta área");
}

/** Lo que une un renglón a otros: el lote de una operación que escribió varias cosas y el renglón que este deshace. */
export interface LedgerLinks {
  batch?: string | undefined;
  undoes?: string | undefined;
}

async function ledger(tx: Tx, target: DefinitionTarget, id: string, where: { workspace_id: string; area_id: string }, action: string, before: unknown, after: unknown, reason: string, links: LedgerLinks = {}): Promise<string> {
  const { rows } = await tx.query(
    `insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason, batch, undoes)
     values ($1, $2, app.user_id(), $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [where.workspace_id, where.area_id, action, target, id, JSON.stringify(before), JSON.stringify(after), reason, links.batch ?? null, links.undoes ?? null],
  );
  return rows[0].id;
}

/** Cambia las columnas dadas de una fila de definición, si sigue en la versión que se leyó. */
async function update<T>(tx: Tx, target: DefinitionTarget, id: string, version: number, reasonIn: string, set: Record<string, unknown>, label: string, links: LedgerLinks = {}, deFabrica = false): Promise<Defined<T>> {
  const reason = requireReason(reasonIn);
  const { table, cols } = TABLES[target];
  return translating(async () => {
    const found = await tx.query(`select workspace_id, ${target === "area" ? "id as area_id" : "area_id"}, ${cols} from ${table} where id = $1`, [id]);
    const before = found.rows[0];
    if (!before) throw new DomainError("no_existe", `${label} no existe o no la puedes ver`);
    await requireDefine(tx, before.area_id);
    // la base ya lo niega (0006); aquí, con palabras claras en vez de un «cambió mientras se guardaba»
    if (target === "collection" && before.key === "notas" && (await tx.query("select app.key_id() is not null as k")).rows[0].k) {
      throw new DomainError("sin_permiso", "la colección de notas no se cambia con una llave: es de las personas");
    }
    if (before.version !== version) throw new DomainError("conflicto", `${label} va en la versión ${before.version} y mandaste la ${version}: vuelve a leerla`, { version: before.version });

    const keys = Object.keys(set);
    const saved = await tx.query(
      `update ${table} set ${keys.map((k, i) => `${k} = $${i + 3}`).join(", ")}, version = version + 1${deFabrica ? ", factory_version = version + 1" : ""} where id = $1 and version = $2 returning workspace_id, ${cols}`,
      [id, version, ...keys.map((k) => (set[k] !== null && typeof set[k] === "object" ? JSON.stringify(set[k]) : set[k]))],
    );
    if (saved.rowCount !== 1) throw new DomainError("conflicto", `${label} cambió mientras se guardaba: vuelve a leerla`);
    const after = saved.rows[0];
    const pick = (row: Record<string, unknown>) => Object.fromEntries(cols.split(", ").map((c) => [c, row[c]]));
    // un tablero se archiva ocultándolo (`visible`): no hay otra columna para eso
    const offAfter = target === "dashboard" ? !after.visible : after.archived;
    const archive = ("archived" in set && before.archived !== after.archived) || ("visible" in set && before.visible !== after.visible);
    const action = archive ? (offAfter ? "archive" : "restore") : "update";
    const ledgerId = await ledger(tx, target, id, { workspace_id: before.workspace_id, area_id: before.area_id }, action, pick(before), pick(after), reason, links);
    return { id, snapshot: pick(after) as T, ledgerId };
  });
}

export function createArea(tx: Tx, input: { workspaceId: string; name: string; module: string; reason: string; batch?: string }): Promise<Defined<AreaSnapshot>> {
  const reason = requireReason(input.reason);
  return translating(async () => {
    // una llave no inserta en `areas`: lo hace app.create_area_as_key, que exige el permiso «crear áreas en este espacio» y da a la llave `define` en la nueva
    const conLlave = (await tx.query("select app.key_id() is not null as k")).rows[0].k as boolean;
    const nueva = conLlave ? (await tx.query("select app.create_area_as_key($1, $2, $3) as id", [input.workspaceId, input.module, input.name])).rows[0].id : null;
    const { rows } = conLlave
      ? await tx.query(`select id, ${TABLES.area.cols} from areas where id = $1`, [nueva])
      : await tx.query(`insert into areas (workspace_id, module, name) values ($1, $2, $3) returning id, ${TABLES.area.cols}`, [input.workspaceId, input.module, input.name]);
    const { id, ...snapshot } = rows[0];
    const ledgerId = await ledger(tx, "area", id, { workspace_id: input.workspaceId, area_id: id }, "create", null, snapshot, reason, { batch: input.batch });
    return { id, snapshot, ledgerId };
  });
}

export const updateArea = (tx: Tx, input: { areaId: string; version: number; reason: string; name?: string; archived?: boolean }) =>
  update<AreaSnapshot>(tx, "area", input.areaId, input.version, input.reason, { ...(input.name !== undefined && { name: input.name }), ...(input.archived !== undefined && { archived: input.archived }) }, "el área");

export function createCollection(tx: Tx, input: { areaId: string; key: string; name: string; schema: unknown; reason: string; ownerModule?: string; moduleWritesOnly?: boolean; ownRules?: object; batch?: string }): Promise<Defined<CollectionSnapshot>> {
  const reason = requireReason(input.reason);
  return translating(async () => {
    const area = (await tx.query("select workspace_id from areas where id = $1 and not archived", [input.areaId])).rows[0];
    if (!area) throw new DomainError("no_existe", "el área no existe o no la puedes ver");
    await requireDefine(tx, input.areaId);
    const { rows } = await tx.query(
      `insert into collections (workspace_id, area_id, key, name, schema, owner_module, module_writes_only, own_rules) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id, ${TABLES.collection.cols}`,
      [area.workspace_id, input.areaId, input.key, input.name, JSON.stringify(input.schema), input.ownerModule ?? null, input.moduleWritesOnly ?? false, JSON.stringify(input.ownRules ?? {})],
    );
    const { id, ...snapshot } = rows[0];
    const ledgerId = await ledger(tx, "collection", id, { workspace_id: area.workspace_id, area_id: input.areaId }, "create", null, snapshot, reason, { batch: input.batch });
    return { id, snapshot, ledgerId };
  });
}

export const updateCollection = (tx: Tx, input: { collectionId: string; version: number; reason: string; name?: string; schema?: unknown; archived?: boolean; batch?: string }) =>
  update<CollectionSnapshot>(tx, "collection", input.collectionId, input.version, input.reason, { ...(input.name !== undefined && { name: input.name }), ...(input.schema !== undefined && { schema: input.schema }), ...(input.archived !== undefined && { archived: input.archived }) }, "la colección", { batch: input.batch });

export function createDashboard(tx: Tx, input: { areaId: string; name: string; definition: unknown; reason: string; batch?: string }): Promise<Defined<DashboardSnapshot>> {
  const reason = requireReason(input.reason);
  return translating(async () => {
    const area = (await tx.query("select workspace_id from areas where id = $1 and not archived", [input.areaId])).rows[0];
    if (!area) throw new DomainError("no_existe", "el área no existe o no la puedes ver");
    await requireDefine(tx, input.areaId);
    const { rows } = await tx.query(
      `insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, $3, $4) returning id, ${TABLES.dashboard.cols}`,
      [area.workspace_id, input.areaId, input.name, JSON.stringify(input.definition)],
    );
    const { id, ...snapshot } = rows[0];
    const ledgerId = await ledger(tx, "dashboard", id, { workspace_id: area.workspace_id, area_id: input.areaId }, "create", null, snapshot, reason, { batch: input.batch });
    return { id, snapshot, ledgerId };
  });
}

/** `visible: false` archiva el tablero (nada se borra); `true` lo restaura. */
export const updateDashboard = async (tx: Tx, input: { dashboardId: string; version: number; reason: string; name?: string; definition?: unknown; visible?: boolean; batch?: string; /** El cambio es de la puesta al día del módulo: el tablero sigue contando como sin editar. */ deFabrica?: boolean }) => {
  // la puesta al día del módulo conserva la forma que la persona eligió para cada gráfica que sigue en el tablero
  const definition = input.deFabrica && input.definition !== undefined ? conFormasElegidas((await tx.query("select definition from dashboards where id = $1", [input.dashboardId])).rows[0]?.definition, input.definition) : input.definition;
  return update<DashboardSnapshot>(tx, "dashboard", input.dashboardId, input.version, input.reason, { ...(input.name !== undefined && { name: input.name }), ...(definition !== undefined && { definition }), ...(input.visible !== undefined && { visible: input.visible }) }, "el tablero", { batch: input.batch }, input.deFabrica === true);
};

/** La definición nueva con la «forma» que tenía cada bloque del mismo id y tipo en la de antes. */
export function conFormasElegidas(antes: any, nueva: any): unknown {
  if (!Array.isArray(antes?.bloques) || !Array.isArray(nueva?.bloques)) return nueva;
  const formas = new Map<string, { tipo: string; forma: unknown }>();
  for (const b of antes.bloques) if (b?.opciones?.forma !== undefined) formas.set(b.id, { tipo: b.tipo, forma: b.opciones.forma });
  return { ...nueva, bloques: nueva.bloques.map((b: any) => { const f = formas.get(b.id); return f && f.tipo === b.tipo ? { ...b, opciones: { ...b.opciones, forma: f.forma } } : b; }) };
}

const NOMBRES: Record<DefinitionTarget, string> = { area: "el área", collection: "la colección", dashboard: "el tablero" };

/** El esquema de antes, con los campos que se añadieron después retirados (`oculto`): ningún campo desaparece, sus datos siguen en los registros. */
function schemaDeshecho(antes: { campos: Record<string, any>; orden?: string[] }, ahora: { campos: Record<string, any> }) {
  const campos = { ...antes.campos };
  const orden = [...(antes.orden ?? Object.keys(antes.campos))];
  for (const [k, def] of Object.entries(ahora.campos)) {
    if (Object.hasOwn(antes.campos, k)) continue;
    campos[k] = { ...def, oculto: true };
    orden.push(k);
  }
  return { campos, orden };
}

/**
 * Deshace un renglón del libro que cambió una definición: crear (archiva lo creado), cambiar (vuelve a lo de antes),
 * archivar y restaurar (lo contrario). Solo procede si la definición sigue en la versión que dejó ese renglón: con otro
 * cambio en medio, `conflicto`. Escribe por la misma puerta que cualquier cambio, con su renglón, que enlaza al deshecho.
 * Quien deshace necesita `define` en el área, también un agente: la puerta lo comprueba.
 */
export async function undoDefinition(tx: Tx, ledgerId: string, reasonIn: string): Promise<Defined<unknown> & { target: DefinitionTarget }> {
  const reason = requireReason(reasonIn);
  const { rows } = await tx.query("select target_type, target_id, action, before, after from ledger where id = $1", [ledgerId]);
  const entry = rows[0] as { target_type: string; target_id: string; action: string; before: Record<string, any> | null; after: Record<string, any> } | undefined;
  if (!entry || !Object.hasOwn(TABLES, entry.target_type)) throw new DomainError("no_existe", "ese renglón del libro no existe o no lo puedes ver");
  const target = entry.target_type as DefinitionTarget;
  const { table, cols } = TABLES[target];
  const current = (await tx.query(`select ${cols} from ${table} where id = $1`, [entry.target_id])).rows[0] as Record<string, any> | undefined;
  if (!current) throw new DomainError("no_existe", `${NOMBRES[target]} ya no existe o no la puedes ver`);
  // quien no puede definir aquí no se entera de en qué versión va
  await requireDefine(tx, target === "area" ? entry.target_id : current.area_id);
  if (current.version !== entry.after.version) {
    throw new DomainError("conflicto", `${NOMBRES[target]} ya va en la versión ${current.version} y ese renglón la dejó en la ${entry.after.version}: deshaz primero los cambios más nuevos`, { version: current.version });
  }
  const set: Record<string, unknown> = {};
  const off = target === "dashboard" ? { visible: false } : { archived: true };
  const on = target === "dashboard" ? { visible: true } : { archived: false };
  if (entry.action === "create") Object.assign(set, off);
  else if (entry.action === "archive") Object.assign(set, on);
  else if (entry.action === "restore") Object.assign(set, off);
  else {
    const before = entry.before!;
    for (const col of cols.split(", ")) {
      if (["workspace_id", "area_id", "version", "position", "module", "key", "owner_module", "archived", "visible"].includes(col)) continue;
      if (JSON.stringify(before[col]) === JSON.stringify(entry.after[col])) continue;
      set[col] = col === "schema" ? schemaDeshecho(before.schema, entry.after.schema) : before[col];
    }
    if (Object.keys(set).length === 0) throw new DomainError("invalido", "ese renglón no cambió nada que se pueda deshacer");
  }
  const hecho = await update<unknown>(tx, target, entry.target_id, current.version, reason, set, NOMBRES[target], { undoes: ledgerId });
  return { ...hecho, target };
}

