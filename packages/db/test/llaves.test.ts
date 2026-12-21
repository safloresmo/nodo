import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, type Tx, createPool, findKeyByToken, newKeyToken, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

const DENIED = "42501";
let base: Base;
let pool: pg.Pool;

const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ids = {} as Record<"anaWs" | "casaWs" | "casa" | "viajes" | "finanzas" | "compras" | "notas" | "compra", string>;

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const count = async (tx: Tx, table: string) => Number((await one(tx, `select count(*) as n from ${table}`)).n);
const denied = (error: unknown) => (error as { code?: string }).code === DENIED;
const conLlave = (persona: Actor, keyId: string): Actor => ({ userId: persona.userId, keyId });

/** Crea una llave de `persona` con esos topes, como lo haría la acción: las políticas deciden si se puede. */
async function crearLlave(persona: Actor, nombre: string, topes: [string, string, string][], extra = ""): Promise<{ id: string; token: string }> {
  const llave = newKeyToken();
  const id = await withActor(pool, persona, async (tx) => {
    const k = await one(tx, `insert into agent_keys (user_id, name, kind, token_hash, prefix${extra ? ", expires_at" : ""}) values ($1, $2, 'llave', $3, $4${extra ? `, ${extra}` : ""}) returning id`, [persona.userId, nombre, llave.hash, llave.prefix]);
    for (const [area, ws, level] of topes) await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k.id, area, ws, level]);
    return k.id as string;
  });
  return { id, token: llave.token };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    ids.anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    await one(tx, "select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId]);
  });
  await withActor(pool, ana, async (tx) => {
    ids.finanzas = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Finanzas') returning id", [ids.anaWs])).id;
    ids.casaWs = (await one(tx, "select app.create_workspace('Casa') as ws")).ws;
    ids.casa = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Casa') returning id", [ids.casaWs])).id;
    ids.viajes = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Viajes') returning id", [ids.casaWs])).id;
    ids.compras = (await one(tx, "insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'compras', 'Compras', '{}') returning id", [ids.casaWs, ids.casa])).id;
    ids.notas = (await one(tx, "select id from collections where area_id = $1 and key = 'notas'", [ids.casa])).id;
    ids.compra = (await one(tx, "insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"huevo\"}', $4) returning id", [ids.casaWs, ids.casa, ids.compras, ana.userId])).id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.casaWs, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [ids.casa, ids.casaWs, beto.userId]);
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

const insertRecord = (tx: Tx, by: Actor, data: object, coleccion = ids.compras) =>
  tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ids.casaWs, ids.casa, coleccion, JSON.stringify(data), by.userId]);

test("la llave es un tope por nivel: leer no escribe, datos no define, definicion sí", async () => {
  const lee = await crearLlave(ana, "lee", [[ids.casa, ids.casaWs, "read"]]);
  const datos = await crearLlave(ana, "datos", [[ids.casa, ids.casaWs, "write"]]);
  const define = await crearLlave(ana, "define", [[ids.casa, ids.casaWs, "define"]]);

  await withActor(pool, conLlave(ana, lee.id), async (tx) => {
    assert.equal(await count(tx, "records"), 1);
    assert.equal((await one(tx, "select app.can($1, 'write') as ok", [ids.casa])).ok, false);
  });
  await assert.rejects(withActor(pool, conLlave(ana, lee.id), (tx) => insertRecord(tx, ana, { cosa: "pan" })), denied);
  assert.equal(await withActor(pool, conLlave(ana, lee.id), async (tx) => (await tx.query("update records set data = '{}' where id = $1", [ids.compra])).rowCount), 0);

  await withActor(pool, conLlave(ana, datos.id), (tx) => insertRecord(tx, ana, { cosa: "pan" }));
  await assert.rejects(withActor(pool, conLlave(ana, datos.id), (tx) => tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'otra', 'Otra', '{}')", [ids.casaWs, ids.casa])), denied);
  await assert.rejects(withActor(pool, conLlave(ana, datos.id), (tx) => tx.query("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'x', '{}')", [ids.casaWs, ids.casa])), denied);

  await withActor(pool, conLlave(ana, define.id), (tx) => tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'otra', 'Otra', '{}')", [ids.casaWs, ids.casa]));
});

test("una llave no ve ni toca lo que no tiene, aunque la persona sí", async () => {
  const k = await crearLlave(ana, "solo-casa", [[ids.casa, ids.casaWs, "define"]]);
  await withActor(pool, conLlave(ana, k.id), async (tx) => {
    assert.deepEqual((await tx.query("select name from areas order by name")).rows.map((r) => r.name), ["Casa"], "ni Viajes ni Finanzas");
    assert.equal(await count(tx, "workspaces"), 1, "solo Casa; su espacio personal no existe para la llave");
    assert.equal((await one(tx, "select count(*) as n from collections where area_id <> $1", [ids.casa])).n, "0");
    assert.equal((await one(tx, "select app.can($1, 'read') as ok", [ids.viajes])).ok, false);
    assert.equal((await one(tx, "select app.can($1, 'read') as ok", [ids.finanzas])).ok, false);
  });
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'x', 'X', '{}')", [ids.casaWs, ids.viajes])), denied);
});

test("con llave nadie administra ni opera; agent_keys y key_grants quedan invisibles", async () => {
  const k = await crearLlave(ana, "todo", [[ids.casa, ids.casaWs, "define"]]);
  await withActor(pool, conLlave(ana, k.id), async (tx) => {
    const r = await one(tx, "select app.is_admin($1) as admin, app.is_operator() as op, app.role_in($1) as rol", [ids.casaWs]);
    assert.deepEqual(r, { admin: false, op: false, rol: "member" });
    assert.equal(await count(tx, "agent_keys"), 0);
    assert.equal(await count(tx, "key_grants"), 0);
    assert.equal((await tx.query("update areas set name = 'mía' where id = $1", [ids.casa])).rowCount, 0, "ni renombrar áreas");
    assert.equal((await tx.query("update workspaces set name = 'mío' where id = $1", [ids.casaWs])).rowCount, 0);
    assert.equal(await count(tx, "invitations"), 0);
  });
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'otra', 'llave', 'h', 'p')", [ana.userId])), denied);
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query("select app.create_workspace('Mío')")), denied);
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Nueva')", [ids.casaWs])), denied);
});

test("una llave revocada o caducada no ve nada, y su texto deja de resolverse", async () => {
  const vigente = await crearLlave(ana, "vigente", [[ids.casa, ids.casaWs, "read"]]);
  const revocada = await crearLlave(ana, "revocada", [[ids.casa, ids.casaWs, "read"]]);
  const caducada = await crearLlave(ana, "caducada", [[ids.casa, ids.casaWs, "read"]], "now() + interval '1 second'");
  assert.deepEqual(await findKeyByToken(pool, vigente.token), { keyId: vigente.id, userId: ana.userId });
  assert.deepEqual(await findKeyByToken(pool, revocada.token), { keyId: revocada.id, userId: ana.userId });

  await withActor(pool, ana, (tx) => tx.query("update agent_keys set revoked_at = now() where id = $1", [revocada.id]));
  const admin = await base.admin();
  try {
    await admin.query("update agent_keys set expires_at = now() - interval '1 minute' where id = $1", [caducada.id]);
  } finally {
    await admin.end();
  }
  for (const k of [revocada, caducada]) {
    await withActor(pool, conLlave(ana, k.id), async (tx) => {
      for (const t of ["areas", "records", "workspaces", "collections", "ledger"]) assert.equal(await count(tx, t), 0, `${t} con la llave ${k.id}`);
    });
    assert.equal(await findKeyByToken(pool, k.token), null);
  }
  assert.equal(await findKeyByToken(pool, "nodo_" + "x".repeat(40)), null);
  assert.equal(await findKeyByToken(pool, "no-es-una-llave"), null);
});

test("la llave se guarda solo como hash y su uso se anota una vez por minuto", async () => {
  const { token, id } = await crearLlave(ana, "hash", [[ids.casa, ids.casaWs, "read"]]);
  const fila = await withActor(pool, ana, async (tx) => one(tx, "select token_hash, prefix, last_used_at from agent_keys where id = $1", [id]));
  assert.notEqual(fila.token_hash, token);
  assert.match(fila.token_hash, /^[0-9a-f]{64}$/);
  assert.equal(fila.prefix, token.slice(0, 10));
  assert.equal(fila.last_used_at, null);
  await findKeyByToken(pool, token);
  const uso = (await withActor(pool, ana, (tx) => one(tx, "select last_used_at from agent_keys where id = $1", [id]))).last_used_at as Date;
  assert.ok(uso);
  await findKeyByToken(pool, token);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, "select last_used_at from agent_keys where id = $1", [id]))).last_used_at.getTime(), uso.getTime());
});

test("el libro anota la llave sola y no deja falsearla", async () => {
  const k = await crearLlave(ana, "mandados", [[ids.casa, ids.casaWs, "write"]]);
  const otra = await crearLlave(ana, "otra-llave", [[ids.casa, ids.casaWs, "write"]]);
  const sql = "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'create', 'record', $4, 'prueba') returning key_id";
  const args = [ids.casaWs, ids.casa, ana.userId, ids.compra];
  assert.equal((await withActor(pool, conLlave(ana, k.id), (tx) => one(tx, sql, args))).key_id, k.id);
  assert.equal((await withActor(pool, ana, (tx) => one(tx, sql, args))).key_id, null);
  await assert.rejects(withActor(pool, conLlave(ana, k.id), (tx) => tx.query(sql.replace("returning key_id", "").replace("(workspace_id", "(key_id, workspace_id").replace("values ($1", "values ($5, $1"), [...args, otra.id])), denied);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query(sql.replace("returning key_id", "").replace("(workspace_id", "(key_id, workspace_id").replace("values ($1", "values ($5, $1"), [...args, k.id])), denied);
  await withActor(pool, ana, async (tx) => assert.equal((await one(tx, "select app.key_label($1) as nombre", [k.id])).nombre, "mandados"));
  await withActor(pool, beto, async (tx) => assert.equal((await one(tx, "select app.key_label($1) as nombre", [k.id])).nombre, "mandados", "los demás miembros ven el nombre en el libro"));
});

test("toda área nace con su colección «notas»", async () => {
  await withActor(pool, ana, async (tx) => {
    assert.equal(await count(tx, "collections where key = 'notas'"), 3, "finanzas, casa y viajes");
    const { schema } = await one(tx, "select schema from collections where id = $1", [ids.notas]);
    assert.deepEqual(Object.keys(schema.campos), ["clase", "texto", "vence"]);
  });
});

test("una llave no escribe ni cambia una regla; una observación, un pendiente o una propuesta sí", async () => {
  const k = await crearLlave(ana, "notas", [[ids.casa, ids.casaWs, "define"]]);
  const agente = conLlave(ana, k.id);
  await assert.rejects(withActor(pool, agente, (tx) => insertRecord(tx, ana, { clase: "regla", texto: "x" }, ids.notas)), denied);
  // ni disfrazada: una clase que no es de las tres, o sin clase, es de las personas
  await assert.rejects(withActor(pool, agente, (tx) => insertRecord(tx, ana, { clase: "Regla", texto: "x" }, ids.notas)), denied);
  await assert.rejects(withActor(pool, agente, (tx) => insertRecord(tx, ana, { texto: "x" }, ids.notas)), denied);
  for (const clase of ["observacion", "pendiente", "propuesta"]) await withActor(pool, agente, (tx) => insertRecord(tx, ana, { clase, texto: "x" }, ids.notas));
  await withActor(pool, ana, (tx) => insertRecord(tx, ana, { clase: "regla", texto: "de Ana" }, ids.notas));
  await withActor(pool, agente, async (tx) => {
    // la regla de Ana no se cambia ni se archiva
    assert.equal((await tx.query("update records set data = '{\"texto\":\"cambiada\"}' where collection_id = $1 and data->>'clase' = 'regla'", [ids.notas])).rowCount, 0);
    assert.equal((await tx.query("update records set archived = true where collection_id = $1 and data->>'clase' = 'regla'", [ids.notas])).rowCount, 0);
    // una propuesta no se vuelve regla, ni por el valor ni por la clase
    await assert.rejects(tx.query("update records set data = '{\"clase\":\"regla\"}' where collection_id = $1 and data->>'clase' = 'propuesta'", [ids.notas]), denied);
  });
  // la colección «notas» no se toca con llave aunque tenga «definicion»; las demás sí
  await withActor(pool, agente, async (tx) => {
    assert.equal((await tx.query("update collections set name = 'Mis notas' where id = $1", [ids.notas])).rowCount, 0);
    assert.equal((await tx.query("update collections set schema = '{}' where id = $1", [ids.notas])).rowCount, 0);
    assert.equal((await tx.query("update collections set name = 'Otras compras' where id = $1", [ids.compras])).rowCount, 1);
  });
  await withActor(pool, ana, async (tx) => assert.equal((await tx.query("update collections set name = 'Notas del área' where id = $1", [ids.notas])).rowCount, 1));
});

test("una persona no da a su llave más de lo que tiene, y si pierde el área la llave la pierde", async () => {
  await assert.rejects(crearLlave(beto, "de-mas", [[ids.casa, ids.casaWs, "write"]]), denied);
  await assert.rejects(crearLlave(beto, "ajena", [[ids.finanzas, ids.anaWs, "read"]]), denied);
  const k = await crearLlave(beto, "de-beto", [[ids.casa, ids.casaWs, "read"]]);
  await withActor(pool, conLlave(beto, k.id), async (tx) => assert.equal(await count(tx, "areas"), 1));
  const del = await withActor(pool, ana, (tx) => tx.query("delete from area_grants where area_id = $1 and user_id = $2", [ids.casa, beto.userId]));
  assert.equal(del.rowCount, 1);
  await withActor(pool, conLlave(beto, k.id), async (tx) => {
    assert.equal(await count(tx, "areas"), 0);
    assert.equal(await count(tx, "records"), 0);
  });
  // una llave ajena no se puede usar con otra persona
  await withActor(pool, conLlave(ana, k.id), async (tx) => assert.equal(await count(tx, "areas"), 0, "la llave de Beto no sirve con Ana"));
});

test("una llave no se sale de un espacio ni cambia el perfil de la persona", async () => {
  const k = await crearLlave(ana, "no-sale", [[ids.casa, ids.casaWs, "define"]]);
  await withActor(pool, conLlave(ana, k.id), async (tx) => {
    assert.equal((await tx.query("update profiles set name = 'otro' where user_id = $1", [ana.userId])).rowCount, 0);
    assert.equal((await tx.query("delete from memberships where user_id = $1 and role <> 'owner'", [ana.userId])).rowCount, 0);
  });
});
