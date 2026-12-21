import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, createPool, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() }; // operadora
const beto: Actor = { userId: randomUUID() };
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const insertar = (hash: string, creador: string, dias = 7, max = 1) =>
  `insert into instance_invites (code_hash, created_by, expires_at, max_uses) values ('${hash}', '${creador}', now() + interval '${dias} days', ${max})`;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const admin = await base.admin();
  await admin.query("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await admin.end();
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("nodo_app no puede nombrarse operador ni ver quién lo es", async () => {
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("update profiles set is_operator = true where user_id = app.user_id()")), code("42501"));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select is_operator from profiles")), code("42501"));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into profiles (user_id, username, name, is_operator) values (gen_random_uuid(), 'cuco', 'Cuco', true)")), code("42501"));
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select app.is_operator() as ok"))).rows[0].ok, false);
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select app.is_operator() as ok"))).rows[0].ok, true);
  assert.equal((await withActor(pool, null, (tx) => tx.query("select app.is_operator() as ok"))).rows[0].ok, false);
});

test("solo el operador lee y crea códigos, y nadie los actualiza a mano", async () => {
  const hash = "a".repeat(64);
  await withActor(pool, ana, (tx) => tx.query(insertar(hash, ana.userId)));
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select * from instance_invites"))).rowCount, 1);
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select * from instance_invites"))).rowCount, 0);
  await assert.rejects(withActor(pool, beto, (tx) => tx.query(insertar("b".repeat(64), beto.userId))), code("42501"));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query(insertar("c".repeat(64), beto.userId))), code("42501"));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update instance_invites set uses = 0")), code("42501"));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from instance_invites")), code("42501"));
});

test("un código se consume una vez por uso, y vencido, agotado o revocado dan el mismo error", async () => {
  const hash = (c: string) => `(select app.instance_code_hash('${c}'))`;
  const alta = (c: string, dias: number, max: number) =>
    withActor(pool, ana, (tx) => tx.query(`insert into instance_invites (code_hash, created_by, expires_at, max_uses) values (${hash(c)}, $1, now() + make_interval(days => $2), $3) returning id`, [ana.userId, dias, max]));
  const abierto = async (c: string) => (await withActor(pool, null, (tx) => tx.query("select app.instance_invite_open($1) as ok", [c]))).rows[0].ok;
  const consumir = (c: string) => withActor(pool, null, (tx) => tx.query("select app.consume_instance_invite($1)", [c]));

  await alta("ABCD-EFGH-JKMN-PQRS", 7, 2);
  assert.equal(await abierto("abcd efgh jkmn pqrs"), true, "no distingue mayúsculas ni separadores");
  assert.equal(await abierto("ABCD-EFGH-JKMN-PQRT"), false);
  await consumir("ABCDEFGHJKMNPQRS");
  await consumir("ABCD-EFGH-JKMN-PQRS");
  assert.equal(await abierto("ABCD-EFGH-JKMN-PQRS"), false);
  await assert.rejects(consumir("ABCD-EFGH-JKMN-PQRS"), code("P0002"));

  const { rows } = await alta("VENCIDO", 7, 1);
  const admin = await base.admin();
  await admin.query("update instance_invites set expires_at = now() - interval '1 minute' where id = $1", [rows[0].id]);
  await admin.end();
  await assert.rejects(consumir("VENCIDO"), code("P0002"));

  const revocado = (await alta("REVOCADO", 7, 1)).rows[0].id;
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.revoke_instance_invite($1)", [revocado])), code("42501"));
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select app.revoke_instance_invite($1) as ok", [revocado]))).rows[0].ok, true);
  await assert.rejects(consumir("REVOCADO"), code("P0002"));
  await assert.rejects(consumir("NO-EXISTE"), code("P0002"));
});

test("dos registros que compiten por el último uso: gana uno", async () => {
  await withActor(pool, ana, (tx) => tx.query("insert into instance_invites (code_hash, created_by, expires_at) values (app.instance_code_hash('CARRERA'), $1, now() + interval '1 day')", [ana.userId]));
  const intentos = await Promise.allSettled(Array.from({ length: 4 }, () => withActor(pool, null, (tx) => tx.query("select app.consume_instance_invite('CARRERA')"))));
  assert.equal(intentos.filter((i) => i.status === "fulfilled").length, 1);
});
