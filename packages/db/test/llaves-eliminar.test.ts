import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, type Tx, createPool, findKeyByToken, newKeyToken, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Editar, rotar y eliminar llaves y conexiones (0028): eliminar borra de verdad lo que es secreto o permiso y deja,
// como mucho, una ficha sin secreto que el libro sigue nombrando; y la base no deja filas que apunten a lo eliminado.

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ids = {} as Record<"anaWs" | "casaWs" | "casa" | "viajes", string>;

const one = async (tx: Tx, texto: string, params: unknown[] = []) => (await tx.query(texto, params)).rows[0];
async function sql(texto: string, params: unknown[] = []) {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
}
const n = async (texto: string, params: unknown[] = []) => Number((await sql(`select count(*) as n from ${texto}`, params))[0].n);
const conLlave = (persona: Actor, keyId: string): Actor => ({ userId: persona.userId, keyId });

async function nuevaLlave(persona: Actor, nombre: string, topes: [string, string, string][]): Promise<{ id: string; token: string }> {
  const llave = newKeyToken();
  const id = await withActor(pool, persona, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, $4) returning id", [persona.userId, nombre, llave.hash, llave.prefix]);
    for (const [area, ws, level] of topes) await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k.id, area, ws, level]);
    return k.id as string;
  });
  return { id, token: llave.token };
}
const conexion = async (persona: Actor, nombre: string, area: string | null, llave: string | null) =>
  (await sql("insert into connections (user_id, connector_id, name, area_id, key_id, settings, sync_every, secret_enc, secret_version, last_four) values ($1, 'hevy', $2, $3, $4, '{}', 30, '\\x0102', 'v1', '1234') returning id", [persona.userId, nombre, area, llave]))[0].id as string;
before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    ids.anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    await one(tx, "select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId]);
  });
  await withActor(pool, ana, async (tx) => {
    ids.casaWs = (await one(tx, "select app.create_workspace('Casa') as ws")).ws;
    ids.casa = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Casa') returning id", [ids.casaWs])).id;
    ids.viajes = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Viajes') returning id", [ids.casaWs])).id;
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda llave foránea hacia llaves o conexiones cae con ellas o está en la lista de excepciones, y ninguna columna suelta las nombra sin estar contada", async () => {
  const fks = await sql(`
    select con.conrelid::regclass::text || ' -> ' || con.confrelid::regclass::text as fk, con.confdeltype as borrado
    from pg_constraint con
    where con.contype = 'f' and con.connamespace = 'public'::regnamespace and con.confrelid in ('public.agent_keys'::regclass, 'public.connections'::regclass)
    order by 1`);
  // el orden que da la base depende de su configuración regional: se ordena aquí
  const cascada = fks.filter((r) => r.borrado === "c").map((r) => r.fk).sort();
  const sinCascada = fks.filter((r) => r.borrado !== "c").map((r) => r.fk).sort();
  assert.deepEqual(cascada, ["approval_requests -> agent_keys", "connection_uses -> connections", "key_connections -> agent_keys", "key_connections -> connections", "key_grants -> agent_keys", "key_space_grants -> agent_keys", "oauth_requests -> connections", "public_links -> agent_keys", "webhook_endpoints -> agent_keys"],
    "una tabla nueva que apunte a una llave o conexión debe caer en cascada o limpiarse en app.purge_key / app.delete_connection");
  assert.deepEqual(sinCascada, [
    "connection_uses -> agent_keys", // excepción: el historial de usos nombra la llave; eso la deja como ficha mínima (app.purge_key)
    "connections -> agent_keys", // app.delete_connection borra la fila y luego la llave
    "ledger -> agent_keys", // excepción: el libro conserva «llave · persona»; la ficha queda sin secreto
    "widgets -> agent_keys", // app.delete_widget borra el widget y luego la llave
  ]);
  // columnas que nombran una llave o una conexión; jobs la nombra en el texto de su clave («sync:<conexión>:…»), no en una columna
  const columnas = (await sql(`select table_name || '.' || column_name as c from information_schema.columns
    where table_schema = 'public' and column_name in ('key_id', 'connection_id') order by 1`)).map((r) => r.c);
  assert.deepEqual(columnas, ["approval_requests.key_id", "connection_uses.connection_id", "connection_uses.key_id", "connections.key_id", "key_connections.connection_id", "key_connections.key_id", "key_grants.key_id", "key_space_grants.key_id", "ledger.key_id", "oauth_requests.connection_id", "public_links.key_id", "webhook_endpoints.key_id", "widgets.key_id"]);
});

test("eliminar una llave que actuó borra secreto, topes y permisos y deja una ficha mínima que el libro sigue nombrando", async () => {
  const k = await nuevaLlave(ana, "mandados", [[ids.casa, ids.casaWs, "write"], [ids.viajes, ids.casaWs, "read"]]);
  const c = await conexion(ana, "Hevy de Ana", null, null);
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into key_space_grants (key_id, workspace_id) values ($1, $2)", [k.id, ids.casaWs]);
    await tx.query("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [k.id, c, ana.userId]);
  });
  const renglon = await withActor(pool, conLlave(ana, k.id), async (tx) =>
    (await one(tx, "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'create', 'record', $4, 'alta') returning id", [ids.casaWs, ids.casa, ana.userId, randomUUID()])).id as string,
  );
  assert.ok(await findKeyByToken(pool, k.token));
  await sql("insert into connection_uses (connection_id, user_id, key_id, operation, effect, ok) values ($1, $2, $3, 'leer', 'lee', true)", [c, ana.userId, k.id]);

  assert.equal((await withActor(pool, ana, (tx) => tx.query("select * from app.delete_key($1)", [k.id]))).rowCount, 1);

  assert.equal(await findKeyByToken(pool, k.token), null, "responde como una llave inexistente");
  assert.equal(await n("key_grants where key_id = $1", [k.id]), 0);
  assert.equal(await n("key_space_grants where key_id = $1", [k.id]), 0);
  assert.equal(await n("key_connections where key_id = $1", [k.id]), 0);
  const ficha = (await sql("select name, kind, token_hash, prefix, client_id, expires_at, revoked_at, deleted_at from agent_keys where id = $1", [k.id]))[0];
  assert.deepEqual([ficha.name, ficha.kind, ficha.token_hash, ficha.prefix, ficha.client_id, ficha.expires_at], ["mandados", "llave", null, null, null, null]);
  assert.ok(ficha.revoked_at && ficha.deleted_at);
  // el libro sigue diciendo quién lo hizo, y una persona lo ve
  assert.deepEqual(await withActor(pool, ana, async (tx) => (await one(tx, "select app.key_label(key_id) as nombre, key_id from ledger where id = $1", [renglon]))), { nombre: "mandados", key_id: k.id });
  // y ya no sale en la lista de la persona ni se puede volver a eliminar ni revivir
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select * from app.delete_key($1)", [k.id]))).rowCount, 0);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.rotate_key($1, 'x', 'y') as ok", [k.id]))).ok, false);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.update_key($1, 'otra', false, null) as ok", [k.id]))).ok, false);
  await assert.rejects(sql("update agent_keys set revoked_at = null, deleted_at = null where id = $1", [k.id]), "una ficha no puede volver a ser llave sin secreto");
});

test("una llave que nunca actuó se borra entera, y la de otra cuenta no se toca", async () => {
  const k = await nuevaLlave(ana, "sin uso", [[ids.casa, ids.casaWs, "read"]]);
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select * from app.delete_key($1)", [k.id]))).rowCount, 0);
  assert.equal(await n("agent_keys where id = $1", [k.id]), 1);
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query("select * from app.delete_key($1)", [k.id])), (e: unknown) => (e as { code?: string }).code === "42501", "una llave no elimina llaves");
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select * from app.delete_key($1)", [k.id]))).rowCount, 1);
  assert.equal(await n("agent_keys where id = $1", [k.id]), 0);
  assert.equal(await n("key_grants where key_id = $1", [k.id]), 0);
});

test("editar topes: bajar, quitar y subir con el tope de la persona; rotar invalida el secreto anterior", async () => {
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.casaWs, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write'), ($4, $2, $3, 'read')", [ids.casa, ids.casaWs, beto.userId, ids.viajes]);
  const k = await nuevaLlave(beto, "de beto", [[ids.casa, ids.casaWs, "write"], [ids.viajes, ids.casaWs, "read"]]);
  const nivel = async (area: string) => (await sql("select level from key_grants where key_id = $1 and area_id = $2", [k.id, area]))[0]?.level;
  await withActor(pool, beto, async (tx) => {
    assert.equal((await tx.query("update key_grants set level = 'read' where key_id = $1 and area_id = $2", [k.id, ids.casa])).rowCount, 1);
    assert.equal((await tx.query("update key_grants set level = 'write' where key_id = $1 and area_id = $2", [k.id, ids.casa])).rowCount, 1);
  });
  // subir más allá de lo que Beto tiene: la base lo niega
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("update key_grants set level = 'define' where key_id = $1 and area_id = $2", [k.id, ids.casa])), (e: unknown) => (e as { code?: string }).code === "42501");
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("update key_grants set level = 'write' where key_id = $1 and area_id = $2", [k.id, ids.viajes])), (e: unknown) => (e as { code?: string }).code === "42501");
  assert.deepEqual([await nivel(ids.casa), await nivel(ids.viajes)], ["write", "read"]);
  // otra cuenta no ve ni toca esos topes; una llave tampoco
  assert.equal((await withActor(pool, ana, (tx) => tx.query("update key_grants set level = 'read' where key_id = $1", [k.id]))).rowCount, 0);
  assert.equal((await withActor(pool, ana, (tx) => tx.query("delete from key_grants where key_id = $1", [k.id]))).rowCount, 0);
  assert.equal((await withActor(pool, conLlave(beto, k.id), (tx) => tx.query("delete from key_grants where key_id = $1", [k.id]))).rowCount, 0);
  assert.equal((await withActor(pool, beto, (tx) => tx.query("delete from key_grants where key_id = $1 and area_id = $2", [k.id, ids.viajes]))).rowCount, 1);
  assert.equal(await nivel(ids.viajes), undefined);

  const nueva = newKeyToken();
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.rotate_key($1, $2, $3) as ok", [k.id, nueva.hash, nueva.prefix]))).ok, false, "solo su dueña rota");
  assert.equal((await withActor(pool, beto, (tx) => one(tx, "select app.rotate_key($1, $2, $3) as ok", [k.id, nueva.hash, nueva.prefix]))).ok, true);
  assert.equal(await findKeyByToken(pool, k.token), null, "el secreto anterior deja de valer al instante");
  assert.deepEqual(await findKeyByToken(pool, nueva.token), { keyId: k.id, userId: beto.userId });
  assert.deepEqual([await nivel(ids.casa), (await sql("select name from agent_keys where id = $1", [k.id]))[0].name], ["write", "de beto"]);
});

test("eliminar una conexión borra secreto, permisos, usos y trabajos pendientes; deja datos y ficha de su llave de conector", async () => {
  const llave = (await withActor(pool, ana, (tx) => one(tx, "insert into agent_keys (user_id, name, kind) values ($1, 'Hevy de Ana', 'conector') returning id", [ana.userId]))).id as string;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [llave, ids.casa, ids.casaWs]);
  const c = await conexion(ana, "Hevy sincronizado", ids.casa, llave);
  const agente = await nuevaLlave(ana, "agente", [[ids.casa, ids.casaWs, "write"]]);
  await sql("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [agente.id, c, ana.userId]);
  await sql("insert into connection_uses (connection_id, user_id, key_id, operation, effect, ok) values ($1, $2, $3, 'leer', 'lee', true)", [c, ana.userId, agente.id]);
  await sql("insert into jobs (kind, user_id, key) values ('sincronizar', $1, $2), ('sincronizar', $1, $3), ('sincronizar', $1, $4)", [ana.userId, `sync:${c}:1`, `sync:${randomUUID()}:1`, `sync:${c}:0`]);
  await sql("update jobs set state = 'done', finished_at = now() where key = $1", [`sync:${c}:0`]);
  // un dato que la sincronización ya trajo
  const dato = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'entrenos', 'Entrenos', '{}') returning id", [ids.casaWs, ids.casa]))[0].id;
  await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4)", [ids.casaWs, ids.casa, dato, ana.userId]);
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason, key_id) values ($1, $2, $3, 'create', 'record', $4, 'sincronizado', $5)", [ids.casaWs, ids.casa, ana.userId, randomUUID(), llave]);

  assert.equal((await withActor(pool, beto, (tx) => one(tx, "select app.delete_connection($1) as ok", [c]))).ok, false, "la de otra cuenta no se toca");
  assert.equal(await n("connections where id = $1", [c]), 1);
  await assert.rejects(withActor(pool, conLlave(ana, agente.id), (tx) => one(tx, "select app.delete_connection($1) as ok", [c])), (e: unknown) => (e as { code?: string }).code === "42501", "una llave no elimina conexiones");
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.delete_connection($1) as ok", [c]))).ok, true);

  assert.equal(await n("connections where id = $1", [c]), 0, "el secreto cifrado se va con la fila");
  assert.equal(await n("key_connections where connection_id = $1", [c]), 0);
  assert.equal(await n("connection_uses where connection_id = $1", [c]), 0);
  assert.equal(await n("jobs where key like $1 and state in ('pending', 'running')", [`sync:${c}:%`]), 0, "sus sincronizaciones pendientes se cancelan");
  assert.equal(await n("jobs where key like 'sync:%'"), 2, "los de otra conexión y los ya terminados no se tocan");
  assert.equal(await n("records where collection_id = $1", [dato]), 1, "los datos ya traídos se conservan");
  assert.equal(await n("key_grants where key_id = $1", [llave]), 0);
  assert.deepEqual((await sql("select name, revoked_at is not null as revocada, deleted_at is not null as eliminada, token_hash from agent_keys where id = $1", [llave]))[0], { name: "Hevy de Ana", revocada: true, eliminada: true, token_hash: null });
  assert.equal(await n("agent_keys where id = $1", [agente.id]), 1, "la llave del agente sigue, sin permiso sobre la conexión");
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.delete_connection($1) as ok", [c]))).ok, false);
});

test("una conexión sin llave de conector y una ya desconectada también se eliminan", async () => {
  const sola = await conexion(ana, "Solo llamadas", null, null);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.delete_connection($1) as ok", [sola]))).ok, true);
  const vieja = await conexion(ana, "Vieja", null, null);
  await withActor(pool, ana, (tx) => tx.query("select app.connection_wipe($1)", [vieja]));
  assert.equal(await n("connections where id = $1 and status = 'desconectada'", [vieja]), 1);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.delete_connection($1) as ok", [vieja]))).ok, true);
  assert.equal(await n("connections where id in ($1, $2)", [sola, vieja]), 0);
});

test("eliminar un widget borra el enlace y su llave; el cliente OAuth se declara huérfano solo cuando no queda ninguna conexión", async () => {
  const tablero = (await sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'T', '{\"bloques\":[]}') returning id", [ids.casaWs, ids.casa]))[0].id;
  const w = newKeyToken();
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'widget x', 'widget', $2, $3) returning id", [ana.userId, w.hash, w.prefix]))[0].id;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [llave, ids.casa, ids.casaWs]);
  const widget = (await sql("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'Mío', $5) returning id", [ids.casaWs, ids.casa, ana.userId, tablero, llave]))[0].id;
  assert.equal((await withActor(pool, beto, (tx) => one(tx, "select app.delete_widget($1) as ok", [widget]))).ok, false);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select app.delete_widget($1) as ok", [widget]))).ok, true);
  assert.deepEqual([await n("widgets where id = $1", [widget]), await n("agent_keys where id = $1", [llave]), await n("key_grants where key_id = $1", [llave])], [0, 0, 0]);

  const oauth = async (persona: Actor, nombre: string) => (await sql("insert into agent_keys (user_id, name, kind, client_id) values ($1, $2, 'oauth', 'cliente-x') returning id", [persona.userId, nombre]))[0].id as string;
  const a = await oauth(ana, "Cliente de Ana");
  const b = await oauth(beto, "Cliente de Beto");
  const primera = (await withActor(pool, ana, (tx) => tx.query("select * from app.delete_key($1)", [a]))).rows[0];
  assert.deepEqual([primera.out_client, primera.out_last_client], ["cliente-x", false], "a Beto aún le queda una conexión con ese cliente");
  const segunda = (await withActor(pool, beto, (tx) => tx.query("select * from app.delete_key($1)", [b]))).rows[0];
  assert.deepEqual([segunda.out_client, segunda.out_last_client], ["cliente-x", true]);
  assert.equal(await n("agent_keys where client_id = 'cliente-x'"), 0);
});
