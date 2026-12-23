import { randomUUID } from "node:crypto";
import { type Change, DomainError, type Schema, type Snapshot, planChange, planUndo } from "@nodo/core";
import { comoModulo, despuesDeCambiar, esDinero, renglonesHermanos, tocaElOtroLado } from "./dinero.ts";
import { undoDefinition } from "./definitions.ts";
import { fromInvariant } from "./errors.ts";
import type { Tx } from "./index.ts";

export interface ApplyInput {
  collectionId: string;
  /** Obligatorio salvo al crear. */
  recordId?: string;
  change: Change;
  reason: string;
  unit?: "pesos" | "centavos";
  /** Huella de idempotencia: un alta con la huella de un registro vivo no crea nada. */
  fingerprint?: string;
  /**
   * Con `true`, la huella de un registro archivado también cuenta como ya vista (importadores y sincronización: lo que
   * una persona archivó no se resucita). Por omisión, archivar o deshacer libera la huella y rehacerla escribe de nuevo.
   */
  archivedCounts?: boolean;
  /** Agrupa lo que escribe una carga u operación (altas y cambios) para poder deshacerlo entero. */
  batch?: string;
  /** Lo escribe la propia conexión de dinero (dinero.ts): el otro lado ya se está atendiendo. */
  soloEste?: true;
}

export interface Applied {
  recordId: string;
  record: Snapshot;
  /** null cuando el alta ya existía (`repeated`) y no se escribió nada. */
  ledgerId: string | null;
  repeated: boolean;
}

const PG_DENIED = "42501";
const PG_UNIQUE = "23505";

/** Traduce lo que la base rechaza al vocabulario del dominio. Lo demás sigue siendo un fallo. */
async function translating<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === PG_DENIED) throw new DomainError("sin_permiso", "no tienes permiso para hacer eso en esta área");
    if (code === PG_UNIQUE) throw new DomainError("repetido", "ya existe un registro con esa huella");
    throw fromInvariant(error);
  }
}

async function requireWrite(tx: Tx, areaId: string): Promise<void> {
  const { rows } = await tx.query("select app.can($1, 'write') as ok", [areaId]);
  if (!rows[0].ok) throw new DomainError("sin_permiso", "no tienes permiso para escribir en esta área");
}

async function readRecord(tx: Tx, recordId: string, collectionId?: string): Promise<(Snapshot & { area_id: string; workspace_id: string; collection_id: string }) | null> {
  const { rows } = await tx.query(
    "select data, version, archived, area_id, workspace_id, collection_id from records where id = $1 and ($2::uuid is null or collection_id = $2)",
    [recordId, collectionId ?? null],
  );
  return rows[0] ?? null;
}

/** Con llave, una nota que no es observación, pendiente ni propuesta es de las personas: lo dice la base; aquí, con palabras claras. */
async function requireHuman(tx: Tx, collectionId: string, ...data: unknown[]): Promise<void> {
  for (const d of data) {
    const { rows } = await tx.query("select app.key_id() is not null and app.is_rule($1, $2::jsonb) as blocked", [collectionId, JSON.stringify(d)]);
    if (rows[0].blocked) throw new DomainError("sin_permiso", "las reglas las escriben solo las personas: con una llave deja una «propuesta» (clase «propuesta») y su dueño la aprueba");
  }
}

/** Con llave, una colección que declara «solo el módulo» no se escribe por la vía genérica: lo impone la base (0016); aquí, con palabras claras. */
const moduleGate = (module: string) => new DomainError("sin_permiso", `esta colección la escribe solo el módulo «${module}» con sus acciones (piden confirmación y dejan su libro): con una llave no se escribe por la vía genérica`);
async function requireModuleGate(tx: Tx, collectionId: string): Promise<void> {
  const { rows } = await tx.query("select app.module_blocks($1) as module", [collectionId]);
  if (rows[0].module) throw moduleGate(rows[0].module);
}

const SEEN = "select id, data, version, archived from records where collection_id = $1 and fingerprint = $2 and ($3 or not archived) order by archived limit 1";

const snapshot = (row: Snapshot): Snapshot => ({ data: row.data, version: row.version, archived: row.archived });

async function writeLedger(
  tx: Tx,
  where: { workspace_id: string; area_id: string },
  recordId: string,
  plan: { action: string; before: Snapshot | null; after: Snapshot },
  reason: string,
  extra: { batch?: string; undoes?: string } = {},
): Promise<string> {
  const { rows } = await tx.query(
    `insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason, batch, undoes)
     values ($1, $2, app.user_id(), $3, 'record', $4, $5, $6, $7, $8, $9) returning id`,
    [where.workspace_id, where.area_id, plan.action, recordId, JSON.stringify(plan.before), JSON.stringify(plan.after), reason.trim(), extra.batch ?? null, extra.undoes ?? null],
  );
  return rows[0].id;
}

/** Guarda el nuevo estado solo si nadie lo cambió desde que se leyó. */
async function saveNext(tx: Tx, recordId: string, before: Snapshot, after: Snapshot): Promise<void> {
  const saved = await tx.query("update records set data = $1, archived = $2, version = $3, updated_at = now() where id = $4 and version = $5", [
    JSON.stringify(after.data),
    after.archived,
    after.version,
    recordId,
    before.version,
  ]);
  if (saved.rowCount !== 1) throw new DomainError("conflicto", "el registro cambió mientras se guardaba: vuelve a leerlo");
}

/**
 * La única puerta para escribir registros: valida, comprueba permiso y versión, y guarda
 * el registro y su renglón del libro en la transacción que recibe. Si lanza, quien abrió
 * la transacción la deshace y no queda nada a medias.
 */
export function applyChange(tx: Tx, input: ApplyInput): Promise<Applied> {
  return translating(async () => {
    const found = await tx.query("select workspace_id, area_id, schema, key, owner_module, app.module_blocks(id) as gated from collections where id = $1 and not archived", [input.collectionId]);
    const collection = found.rows[0] as { workspace_id: string; area_id: string; schema: Schema; key: string; owner_module: string | null; gated: string | null } | undefined;
    if (!collection) throw new DomainError("no_existe", "la colección no existe o no la puedes ver");
    await requireWrite(tx, collection.area_id);
    if (collection.gated) throw moduleGate(collection.gated);

    // un gasto que también está (o se va a anotar) en el otro lado se escribe con lote: los dos se deshacen juntos
    const money = !input.soloEste && esDinero(collection.owner_module, collection.key);
    const where = { area: collection.area_id, modulo: collection.owner_module, clave: collection.key };
    if (money && !input.batch && (await tocaElOtroLado(tx, { ...where, registro: input.recordId ?? null }))) input = { ...input, batch: randomUUID() };
    const theOther = (recordId: string, before: Snapshot | null, after: Snapshot): Promise<void> | undefined =>
      money && input.batch && !(input.change.kind === "create" && after.archived) ? despuesDeCambiar(tx, { ...where, registro: recordId, antes: before?.data ?? null, despues: after.data, tipo: input.change.kind, lote: input.batch }) : undefined;

    if (input.change.kind === "create") {
      const plan = planChange(collection.schema, null, input.change, input.reason, input.unit);
      if (collection.key === "notas") await requireHuman(tx, input.collectionId, plan.after.data);
      if (input.fingerprint) {
        const seen = await tx.query(SEEN, [input.collectionId, input.fingerprint, input.archivedCounts ?? false]);
        if (seen.rows[0]) {
          await theOther(seen.rows[0].id, null, snapshot(seen.rows[0]));
          return { recordId: seen.rows[0].id, record: snapshot(seen.rows[0]), ledgerId: null, repeated: true };
        }
      }
      // dos altas con la misma huella a la vez: la segunda espera a la primera y se vuelve un «repetido», no un fallo
      const created = await tx.query(
        `insert into records (workspace_id, area_id, collection_id, data, fingerprint, batch, created_by)
         values ($1, $2, $3, $4, $5, $6, app.user_id())
         on conflict (collection_id, fingerprint) where fingerprint is not null and not archived do nothing returning id`,
        [collection.workspace_id, collection.area_id, input.collectionId, JSON.stringify(plan.after.data), input.fingerprint ?? null, input.batch ?? null],
      );
      if (created.rowCount === 0) {
        const seen = await tx.query(SEEN, [input.collectionId, input.fingerprint, input.archivedCounts ?? false]);
        if (!seen.rows[0]) throw new DomainError("conflicto", "otro cambio usó esa huella al mismo tiempo: vuelve a intentarlo");
        await theOther(seen.rows[0].id, null, snapshot(seen.rows[0]));
        return { recordId: seen.rows[0].id, record: snapshot(seen.rows[0]), ledgerId: null, repeated: true };
      }
      const recordId: string = created.rows[0].id;
      const ledgerId = await writeLedger(tx, collection, recordId, plan, input.reason, { batch: input.batch });
      await theOther(recordId, null, plan.after);
      return { recordId, record: plan.after, ledgerId, repeated: false };
    }

    if (!input.recordId) throw new DomainError("invalido", "falta el id del registro");
    const current = await readRecord(tx, input.recordId, input.collectionId);
    const plan = planChange(collection.schema, current && snapshot(current), input.change, input.reason, input.unit);
    if (collection.key === "notas") await requireHuman(tx, input.collectionId, plan.before!.data, plan.after.data);
    await saveNext(tx, input.recordId, plan.before!, plan.after);
    const ledgerId = await writeLedger(tx, collection, input.recordId, plan, input.reason, { batch: input.batch });
    await theOther(input.recordId, plan.before, plan.after);
    return { recordId: input.recordId, record: plan.after, ledgerId, repeated: false };
  });
}

/**
 * Deshace un renglón del libro con un cambio inverso, que también queda en el libro. Si es un gasto conectado, deshace también lo que
 * ese renglón escribió en el otro lado: los dos o ninguno. `hermanos: false`, para quien ya los recorre (un lote).
 */
export function undo(tx: Tx, ledgerId: string, reason: string, hermanos = true): Promise<Applied> {
  return translating(async () => {
    const found = await tx.query("select target_type, target_id, before, after, batch from ledger where id = $1", [ledgerId]);
    const entry = found.rows[0] as { target_type: string; target_id: string; before: Snapshot | null; after: Snapshot; batch: string | null } | undefined;
    if (!entry || entry.target_type !== "record") throw new DomainError("no_existe", "ese renglón del libro no existe o no lo puedes ver");
    if (hermanos) for (const h of await renglonesHermanos(tx, { id: ledgerId, registro: entry.target_id, lote: entry.batch })) await comoModulo(tx, h.modulo, () => undo(tx, h.id, reason, false));
    const current = await readRecord(tx, entry.target_id);
    if (current) {
      await requireWrite(tx, current.area_id);
      await requireModuleGate(tx, current.collection_id);
    }
    const plan = planUndo(entry, current && snapshot(current), reason);
    // la base deja que quien deshace un renglón suyo vuelva el registro a como estaba (reglas de persona, 0026)
    await tx.query("select set_config('nodo.undo_of', $1, true)", [ledgerId]);
    await saveNext(tx, entry.target_id, plan.before!, plan.after);
    await tx.query("select set_config('nodo.undo_of', '', true)");
    const newId = await writeLedger(tx, current!, entry.target_id, plan, reason, { undoes: ledgerId });
    return { recordId: entry.target_id, record: plan.after, ledgerId: newId, repeated: false };
  });
}

/**
 * Deshace lo que escribió un lote (altas y cambios), del renglón más nuevo al más viejo. Todo o nada:
 * si algo cambió después, o un renglón ya se deshizo, lanza `conflicto` y, al deshacerse la transacción,
 * no se toca nada. Un lote no debe tocar dos veces el mismo registro: el segundo deshacer ya no vería su versión.
 */
export async function undoBatch(tx: Tx, batch: string, reason: string): Promise<number> {
  const { rows } = await tx.query("select id, target_type from ledger where batch = $1 and undoes is null order by id desc", [batch]);
  if (rows.length === 0) throw new DomainError("no_existe", "no hay ninguna carga con ese lote, o no la puedes ver");
  // un lote puede traer también definiciones (colecciones, tableros, el área): se deshacen por su puerta, de la más nueva a la más vieja
  const done = new Set<string>();
  for (const row of rows) {
    if (row.target_type !== "record") await undoDefinition(tx, row.id, reason);
    else if (!done.has(row.id)) {
      // lo del otro lado de un gasto conectado se deshace como su módulo; con llave, por la vía genérica la base no lo dejaría
      const { rows: own } = await tx.query("select target_id from ledger where id = $1", [row.id]);
      for (const h of await renglonesHermanos(tx, { id: row.id, registro: own[0].target_id, lote: batch })) {
        if (done.has(h.id)) continue;
        done.add(h.id);
        await comoModulo(tx, h.modulo, () => undo(tx, h.id, reason, false));
      }
      await undo(tx, row.id, reason, false);
    }
  }
  return rows.length;
}
