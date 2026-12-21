import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, createPool, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

let base: Base;
let pool: pg.Pool;
let admin: pg.Client;
const ana: Actor = { userId: randomUUID() }; // administra la instalación
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() }; // se registró y no volvió
const uso = (a: Actor | null, dias = 30) => withActor(pool, a, async (tx) => (await tx.query("select app.uso_de_la_instalacion($1) as r", [dias])).rows[0].r);
const negado = (e: unknown) => (e as { code?: string }).code === "42501";

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  admin = await base.admin();
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await admin.query("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await admin.query("update profiles set created_at = now() - interval '90 days' where user_id = $1", [caro.userId]);
  await admin.query("delete from ledger");
});
after(async () => {
  await admin.end();
  await pool.end();
  await base.stop();
});

test("solo quien administra la instalación, y nunca con una llave", async () => {
  await assert.rejects(uso(beto), negado);
  await assert.rejects(uso(null), negado);
  await assert.rejects(uso({ ...ana, keyId: randomUUID() }), negado);
});

test("cuenta lo hecho a mano, aparta lo de las llaves y deja fuera lo viejo; no dice nada del contenido", async () => {
  const ws = (await admin.query("select id from workspaces where owner_id = $1", [beto.userId])).rows[0].id;
  const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Diario secreto') returning id", [ws])).rows[0].id;
  const llave = (await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'Llave secreta', 'llave', 'x', 'nd') returning id", [beto.userId])).rows[0].id;
  const cambio = (hace: string, key: string | null) =>
    admin.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason, at, key_id) values ($1, $2, $3, 'create', 'record', $2, 'motivo secreto', now() - $4::interval, $5)", [ws, area, beto.userId, hace, key]);
  await cambio("0", null);
  await cambio("0", null);
  await cambio("3 days", null);
  await cambio("40 days", null);
  await cambio("1 day", llave);
  const r = await uso(ana);
  assert.deepEqual(r.totales, { cuentas: 3, nuevas: 2, nuevas_antes: 0, activas_hoy: 1, activas_7: 1, activas: 1, vuelven: 1, sin_estrenar: 2, cambios: 3, cambios_antes: 1, con_llaves: 1 });
  assert.equal(r.dias.length, 30);
  assert.equal(r.dias.at(-1).fecha, r.hoy);
  assert.deepEqual([r.dias.at(-1).personas, r.dias.at(-1).cambios, r.dias.at(-1).altas], [1, 2, 2]);
  const { creada, ...b } = r.personas[0];
  assert.deepEqual(b, { nombre: "beto", usuario: "beto", ultimo_uso: r.hoy, dias_activos: 2, cambios: 3, cambios_antes: 1, con_llaves: 1, areas: 1, se_borra: false });
  assert.equal(creada, r.hoy);
  assert.equal(r.personas.find((p: { usuario: string }) => p.usuario === "caro").ultimo_uso, null);
  assert.equal(r.dias.at(-1).cuentas, 3);
  assert.equal(r.dias[0].cuentas, 1);
  assert.equal(r.contenido.areas, 1);
  assert.ok(r.servidor.base_bytes > 0);
  const semana = await uso(ana, 7);
  assert.equal(semana.dias.length, 7);
  assert.deepEqual([semana.totales.cambios, semana.totales.cambios_antes], [3, 0]);
  await assert.rejects(uso(ana, 91), (e: unknown) => (e as { code?: string }).code === "22023");
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.ok(!JSON.stringify(r).includes("eliminada"));
});

test("un tipo de área con menos de 3 cuentas no dice cuántas", async () => {
  assert.deepEqual((await uso(ana)).modulos, [{ modulo: "libre", cuentas: null }]);
  for (const a of [ana, caro]) await admin.query("insert into areas (workspace_id, module, name) select id, 'libre', 'Otra' from workspaces where owner_id = $1", [a.userId]);
  assert.deepEqual((await uso(ana)).modulos, [{ modulo: "libre", cuentas: 3 }]);
});

test("entrar sin cambiar nada también cuenta como uso", async () => {
  await admin.query("create schema if not exists auth");
  await admin.query("create table if not exists auth.session (id text, \"userId\" text, \"updatedAt\" timestamptz)");
  await admin.query("insert into auth.session (id, \"userId\", \"updatedAt\") values ('s', $1, now())", [caro.userId]);
  const r = await uso(ana);
  assert.equal(r.totales.activas_hoy, 2);
  assert.equal(r.personas.find((p: { usuario: string }) => p.usuario === "caro").ultimo_uso, r.hoy);
});
